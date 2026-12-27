import {
  CustomerFeedbackService,
  FeedbackEntry,
  FeedbackSummary,
  hasFeedbackPermission,
} from "@/classes/customer-feedback";
import { FEEDBACK_STATUSES } from "@/lib/feedback";
import withAuthApi from "@/lib/server-functions/with-auth-api";
import { ResponseType } from "@/lib/types";
import { NextResponse } from "next/server";
import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const feedbackListInput = z.object({
  from: date.optional(),
  to: date.optional(),
  rating: z.coerce.number().int().min(1).max(5).optional(),
  status: z.enum(FEEDBACK_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0),
});

export type FeedbackListInput = z.input<typeof feedbackListInput>;

export interface FeedbackListResult {
  data: FeedbackEntry[];
  total: number;
  summary: FeedbackSummary;
}

export const getFeedbackList = withAuthApi<
  unknown,
  unknown,
  ResponseType<FeedbackListResult>,
  FeedbackListInput
>(async ({ db, userAuth, searchParams }) => {
  const user = userAuth.admin!;
  if (!hasFeedbackPermission(user, "read")) {
    return NextResponse.json(
      { success: false, error: "Forbidden" },
      { status: 403 },
    );
  }

  const filter = feedbackListInput.parse(searchParams ?? {});
  const result = await new CustomerFeedbackService(db).list(
    user.currentWarehouseId!,
    filter,
  );
  return NextResponse.json({ success: true, result }, { status: 200 });
});
