import {
  CustomerFeedbackService,
  hasFeedbackPermission,
} from "@/classes/customer-feedback";
import withAuthApi from "@/lib/server-functions/with-auth-api";
import { ResponseType } from "@/lib/types";
import { NextResponse } from "next/server";

export const deleteFeedback = withAuthApi<
  { id: string },
  unknown,
  ResponseType<null>
>(async ({ db, params, userAuth, logger }) => {
  const user = userAuth.admin!;
  if (!hasFeedbackPermission(user, "delete")) {
    return NextResponse.json(
      { success: false, error: "Forbidden" },
      { status: 403 },
    );
  }

  const id = params!.id;
  const found = await new CustomerFeedbackService(db).delete(id, user);
  if (!found) {
    return NextResponse.json(
      { success: false, error: "Feedback not found" },
      { status: 404 },
    );
  }

  logger.serverLog("feedback:delete", {
    action: "delete",
    table_name: "customer_feedback",
    key: id,
  });
  return NextResponse.json({ success: true, result: null }, { status: 200 });
});
