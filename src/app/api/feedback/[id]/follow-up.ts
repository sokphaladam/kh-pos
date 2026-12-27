import {
  CustomerFeedbackService,
  FollowUpInput,
  followUpSchema,
  hasFeedbackPermission,
} from "@/classes/customer-feedback";
import withAuthApi from "@/lib/server-functions/with-auth-api";
import { ResponseType } from "@/lib/types";
import { NextResponse } from "next/server";

export const followUpFeedback = withAuthApi<
  { id: string },
  FollowUpInput,
  ResponseType<null>
>(async ({ db, params, body, userAuth, logger }) => {
  const user = userAuth.admin!;
  if (!hasFeedbackPermission(user, "update")) {
    return NextResponse.json(
      { success: false, error: "Forbidden" },
      { status: 403 },
    );
  }

  const input = followUpSchema.parse(body);
  const id = params!.id;
  const found = await new CustomerFeedbackService(db).followUp(id, input, user);
  if (!found) {
    return NextResponse.json(
      { success: false, error: "Feedback not found" },
      { status: 404 },
    );
  }

  logger.serverLog("feedback:follow-up", {
    action: "update",
    table_name: "customer_feedback",
    key: id,
    content: input,
  });
  return NextResponse.json({ success: true, result: null }, { status: 200 });
});
