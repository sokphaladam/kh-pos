import { getCurrencySymbol } from "@/lib/currency";
import { feedbackTagName } from "@/lib/feedback";
import { Formatter } from "@/lib/formatter";
import ExcelJS from "exceljs";
import { createTranslator } from "next-intl";
import sharp from "sharp";
import en from "../../messages/en/feedback.json";
import km from "../../messages/km/feedback.json";
import type { FeedbackEntry } from "./customer-feedback";
import { loadPhoto } from "./feedback-photos";

/**
 * Pictures put in one file, newest feedback first. The file is built in memory,
 * so without a limit a long period could take down the app during sales. Photos
 * past the limit are links.
 */
const PHOTOS_MAX_BYTES = 40 * 1024 * 1024;
const PHOTOS_AT_ONCE = 6;
const PHOTO_MAX_SIDE = 800;

const PHOTO_HEIGHT = 120; // pixels
const PHOTO_WIDTH_MAX = 160;
const PHOTO_GAP = 4;

interface ExcelPhoto {
  bytes: Buffer;
  width: number;
  height: number;
}

/** Smaller copy: sharp enough to enlarge in Excel, and many more fit in a file. */
async function shrink(photo: Buffer): Promise<ExcelPhoto> {
  const { data, info } = await sharp(photo)
    .resize(PHOTO_MAX_SIDE, PHOTO_MAX_SIDE, {
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: 75 })
    .toBuffer({ resolveWithObject: true });
  return { bytes: data, width: info.width, height: info.height };
}

/** The photos that fit in the file, by link. One that fails stays a link. */
async function loadPhotos(
  urls: string[],
  load: (url: string) => Promise<Buffer>,
): Promise<Map<string, ExcelPhoto>> {
  const photos = new Map<string, ExcelPhoto>();
  let total = 0;
  for (let i = 0; i < urls.length; i += PHOTOS_AT_ONCE) {
    const batch = urls.slice(i, i + PHOTOS_AT_ONCE);
    const loaded = await Promise.allSettled(
      batch.map(async (url) => shrink(await load(url))),
    );
    for (const [index, result] of loaded.entries()) {
      if (result.status === "rejected") {
        console.error("Feedback photo not exported:", result.reason);
        continue;
      }
      total += result.value.bytes.length;
      if (total > PHOTOS_MAX_BYTES) return photos;
      photos.set(batch[index], result.value);
    }
  }
  return photos;
}

/** Excel has no time zone: keep the clock time that is in the database. */
const toExcelDate = (value: string | null) =>
  value ? new Date(`${value.replace(" ", "T")}Z`) : null;

export async function buildFeedbackExcel(
  rows: FeedbackEntry[],
  locale: "en" | "km",
  currencyCode: string,
  load: (url: string) => Promise<Buffer> = loadPhoto,
): Promise<ExcelJS.Buffer> {
  const t = createTranslator({ locale, messages: locale === "km" ? km : en });
  const photos = await loadPhotos(
    rows.flatMap((row) => row.photos),
    load,
  );

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Feedback", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  const dateFormat = "yyyy-mm-dd hh:mm";
  const moneyFormat =
    currencyCode === "KHR"
      ? `#,##0"${getCurrencySymbol(currencyCode)}"`
      : `"${getCurrencySymbol(currencyCode)}"#,##0.00`;
  const photoCount = Math.max(1, ...rows.map((row) => row.photos.length));
  sheet.columns = [
    { header: t("export.date"), key: "date", width: 17, style: { numFmt: dateFormat } },
    { header: t("table.rating"), key: "rating", width: 10 },
    { header: t("table.comment"), key: "comment", width: 45 },
    { header: t("export.topics"), key: "topics", width: 22 },
    { header: t("export.phone"), key: "phone", width: 15 },
    { header: t("export.invoice"), key: "invoice", width: 12 },
    { header: t("export.table"), key: "table", width: 12 },
    { header: t("export.service"), key: "service", width: 14 },
    { header: t("export.items"), key: "items", width: 40 },
    { header: t("table.staff"), key: "staff", width: 18 },
    { header: t("report.cashier"), key: "cashier", width: 18 },
    { header: t("table.total"), key: "total", width: 14, style: { numFmt: moneyFormat } },
    { header: t("followUp.status"), key: "status", width: 14 },
    { header: t("followUp.note"), key: "note", width: 30 },
    { header: t("export.handledBy"), key: "handledBy", width: 18 },
    { header: t("export.handledAt"), key: "handledAt", width: 17, style: { numFmt: dateFormat } },
    ...Array.from({ length: photoCount }, (_, index) => ({
      header: t("photo", { number: index + 1 }),
      key: `photo${index}`,
      // One width unit is about 7 pixels.
      width: (PHOTO_WIDTH_MAX + PHOTO_GAP * 2) / 7,
    })),
  ];
  const firstPhotoColumn = sheet.columns.length - photoCount;

  for (const entry of rows) {
    const { order } = entry;
    const row = sheet.addRow({
      date: toExcelDate(entry.createdAt),
      rating: entry.rating,
      comment: entry.comment,
      topics: entry.tags.map((tag) => feedbackTagName(tag, locale)).join(", "),
      phone: entry.phone ? Formatter.formatPhone(entry.phone) : null,
      invoice: order?.invoiceNo ?? null,
      table: order?.tableName ?? null,
      service: order?.servedType
        ? t(`order.served.${order.servedType}`)
        : null,
      items: order?.items.map((i) => `${i.qty}× ${i.title}`).join("\n"),
      staff: order?.staff ?? null,
      cashier: order?.cashier ?? null,
      total: order?.totalAmount ?? null,
      status: t(`status.${entry.status}`),
      note: entry.managerNote,
      handledBy: entry.handledBy,
      handledAt: toExcelDate(entry.handledAt),
    });

    entry.photos.forEach((url, index) => {
      const column = firstPhotoColumn + index;
      const photo = photos.get(url);
      if (!photo) {
        const cell = row.getCell(column + 1);
        cell.value = { text: t("export.openPhoto"), hyperlink: url };
        cell.font = { color: { argb: "FF0563C1" }, underline: true };
        return;
      }
      const scale = Math.min(
        PHOTO_HEIGHT / photo.height,
        PHOTO_WIDTH_MAX / photo.width,
      );
      const id = workbook.addImage({
        base64: photo.bytes.toString("base64"),
        extension: "jpeg",
      });
      sheet.addImage(id, {
        tl: { col: column + 0.03, row: row.number - 1 + 0.03 },
        ext: { width: photo.width * scale, height: photo.height * scale },
        editAs: "oneCell",
      } as ExcelJS.ImagePosition & { editAs: string });
      row.height = (PHOTO_HEIGHT + PHOTO_GAP * 2) * 0.75; // points
    });
  }

  sheet.eachRow((row, number) => {
    row.eachCell((cell) => {
      cell.alignment = { vertical: "top", wrapText: true };
      if (number === 1) cell.font = { bold: true };
    });
  });
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: firstPhotoColumn },
  };
  return workbook.xlsx.writeBuffer();
}
