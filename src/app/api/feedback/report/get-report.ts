import { hasFeedbackPermission } from "@/classes/customer-feedback";
import { FeedbackReport, FeedbackReportService } from "@/classes/feedback-report";
import withAuthApi from "@/lib/server-functions/with-auth-api";
import { ResponseType } from "@/lib/types";
import { NextResponse } from "next/server";
import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const reportInput = z.object({ from: date, to: date });

export type FeedbackReportInput = z.infer<typeof reportInput>;

export const getFeedbackReport = withAuthApi<
  unknown,
  unknown,
  ResponseType<FeedbackReport>,
  FeedbackReportInput
>(async ({ db, userAuth, searchParams }) => {
  const user = userAuth.admin!;
  if (!hasFeedbackPermission(user, "read")) {
    return NextResponse.json(
      { success: false, error: "Forbidden" },
      { status: 403 },
    );
  }
  const { from, to } = reportInput.parse(searchParams ?? {});
  const result = await new FeedbackReportService(db, user).report(from, to);
  return NextResponse.json({ success: true, result }, { status: 200 });
});
