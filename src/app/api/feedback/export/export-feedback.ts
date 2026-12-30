import {
  CustomerFeedbackService,
  hasFeedbackPermission,
} from "@/classes/customer-feedback";
import { buildFeedbackExcel } from "@/classes/feedback-excel";
import { table_setting } from "@/generated/tables";
import { FEEDBACK_EXPORT_MAX, FEEDBACK_STATUSES } from "@/lib/feedback";
import withAuthApi from "@/lib/server-functions/with-auth-api";
import { ResponseType } from "@/lib/types";
import { NextResponse } from "next/server";
import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const exportInput = z.object({
  from: date,
  to: date,
  rating: z.coerce.number().int().min(1).max(5).optional(),
  status: z.enum(FEEDBACK_STATUSES).optional(),
  locale: z.enum(["en", "km"]).default("km"),
});

export type FeedbackExportInput = z.input<typeof exportInput>;

/** Sends the Excel file, or JSON when there is an error. */
export const exportFeedback = withAuthApi<
  unknown,
  unknown,
  ResponseType<null>,
  FeedbackExportInput
>(async ({ db, userAuth, searchParams }) => {
  const user = userAuth.admin!;
  if (!hasFeedbackPermission(user, "read")) {
    return NextResponse.json(
      { success: false, error: "Forbidden" },
      { status: 403 },
    );
  }

  const { locale, ...filter } = exportInput.parse(searchParams ?? {});
  const warehouseId = user.currentWarehouseId!;
  const rows = await new CustomerFeedbackService(db).listForExport(
    warehouseId,
    filter,
  );
  if (rows.length > FEEDBACK_EXPORT_MAX) {
    return NextResponse.json(
      { success: false, error: "too_many_rows" },
      { status: 400 },
    );
  }

  const currency = await db
    .table<table_setting>("setting")
    .where({ option: "CURRENCY", warehouse: warehouseId })
    .first("value");
  const file = await buildFeedbackExcel(rows, locale, currency?.value || "USD");
  return new NextResponse<ResponseType<null>>(new Uint8Array(file), {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    },
  });
});
