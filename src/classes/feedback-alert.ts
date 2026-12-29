import {
  table_customer_feedback,
  table_customer_order,
  table_setting,
  table_warehouse,
} from "@/generated/tables";
import { FEEDBACK_TELEGRAM_OPTION } from "@/lib/feedback";
import { Formatter } from "@/lib/formatter";
import { isTelegramConfigured, sendTelegramMessage } from "@/lib/telegram";
import { Knex } from "knex";
import { createTranslator } from "next-intl";
import messages from "../../messages/km/feedback.json";
import { parsePhotos, parseTags } from "./customer-feedback";

/**
 * Tells the branch's Telegram chat about a low rating. Runs after the feedback
 * is saved and never throws, so a Telegram problem can't lose feedback.
 */
export async function sendLowRatingAlert(db: Knex, feedbackId: string) {
  if (!isTelegramConfigured()) return;
  try {
    const feedback = await db
      .table<table_customer_feedback>("customer_feedback")
      .where({ id: feedbackId })
      .first();
    if (!feedback) return;

    const setting = await db
      .table<table_setting>("setting")
      .where({
        option: FEEDBACK_TELEGRAM_OPTION,
        warehouse: feedback.warehouse_id,
      })
      .first();
    const chatId = setting?.value?.trim();
    if (!chatId) return;

    const [warehouse, order] = await Promise.all([
      db
        .table<table_warehouse>("warehouse")
        .where({ id: feedback.warehouse_id })
        .first("name"),
      db
        .table<table_customer_order>("customer_order")
        .where({ order_id: feedback.order_id })
        .first("invoice_no"),
    ]);

    const t = createTranslator({ locale: "km", messages });
    const tags = parseTags(feedback.tags).map((tag) => t(`tags.${tag}`));
    const photoCount = parsePhotos(feedback.photos).length;
    const day = (Formatter.toDbDateTime(feedback.created_at) ?? "").slice(0, 10);
    const baseUrl = process.env.NEXT_PUBLIC_BASE_URL?.replace(/\/$/, "");

    const lines = [
      `⚠️ ${t("alert.title", { rating: feedback.rating })}`,
      warehouse?.name,
      order?.invoice_no && t("alert.invoice", { no: String(order.invoice_no) }),
      tags.length > 0 && tags.join(", "),
      feedback.comment && `\n${feedback.comment}\n`,
      // The number itself stays in the admin page.
      feedback.phone && t("alert.hasPhone"),
      photoCount > 0 && t("alert.hasPhotos", { count: photoCount }),
      baseUrl &&
        `${baseUrl}/admin/feedback?from=${day}&to=${day}&rating=${feedback.rating}`,
    ];
    await sendTelegramMessage(chatId, lines.filter(Boolean).join("\n"));
  } catch (error) {
    console.error(
      "Low rating alert failed:",
      error instanceof Error ? error.message : error,
    );
  }
}
