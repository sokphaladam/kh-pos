import {
  CustomerFeedbackService,
  loadFeedbackTags,
} from "@/classes/customer-feedback";
import { table_warehouse } from "@/generated/tables";
import { activeFeedbackTags, FeedbackError, FeedbackTag } from "@/lib/feedback";
import withDatabaseApi from "@/lib/server-functions/with-database-api";
import { ResponseType } from "@/lib/types";
import { NextResponse } from "next/server";

export interface FeedbackFormResult {
  shopName: string | null;
  /** Why the form is closed, or null when feedback can be sent. */
  closed: FeedbackError | null;
  /** What the customer can say the rating is about. */
  tags: FeedbackTag[];
}

export const getFeedbackForm = withDatabaseApi<
  unknown,
  unknown,
  ResponseType<FeedbackFormResult>,
  { order?: string; device?: string }
>(async ({ db, searchParams }) => {
  const check = await new CustomerFeedbackService(db).checkOrder(
    searchParams?.order ?? "",
    searchParams?.device ?? "",
  );
  const warehouse = check.warehouseId
    ? await db<table_warehouse>("warehouse")
        .where("id", check.warehouseId)
        .first("name")
    : null;

  return NextResponse.json({
    success: true,
    result: {
      shopName: warehouse?.name ?? null,
      closed: check.ok ? null : check.error,
      tags: check.ok
        ? activeFeedbackTags(await loadFeedbackTags(db, check.warehouseId))
        : [],
    },
  });
});
