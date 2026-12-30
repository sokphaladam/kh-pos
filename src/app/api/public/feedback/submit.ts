import {
  CustomerFeedbackService,
  SubmitFeedbackInput,
  submitFeedbackSchema,
} from "@/classes/customer-feedback";
import { sendLowRatingAlert } from "@/classes/feedback-alert";
import { decodePhoto } from "@/classes/feedback-photos";
import {
  FEEDBACK_LOW_RATING,
  FEEDBACK_REQUEST_MAX_BYTES,
  FeedbackError,
} from "@/lib/feedback";
import { getClientIp } from "@/lib/server-functions/parse-user-agent";
import { allowRequest } from "@/lib/server-functions/rate-limit";
import withDatabaseApi from "@/lib/server-functions/with-database-api";
import { ResponseType } from "@/lib/types";
import { after, NextRequest, NextResponse } from "next/server";

const MINUTE = 60_000;

function refuse(error: FeedbackError, status = 400) {
  return NextResponse.json({ success: false, error }, { status });
}

// Uses withDatabaseApi rather than withAuthApi on purpose: that wrapper writes
// the request body to the activity log, which would copy the customer's phone
// number to a place more staff can read.
const saveFeedback = withDatabaseApi<
  unknown,
  SubmitFeedbackInput,
  ResponseType<null>
>(async ({ db, body }) => {
  const input = submitFeedbackSchema.safeParse(body);
  if (!input.success) return refuse("invalid");
  if (!allowRequest(`feedback:order:${input.data.orderId}`, 10, MINUTE)) {
    return refuse("too_many", 429);
  }

  const saved = await new CustomerFeedbackService(db).submit(input.data);
  if ("error" in saved) return refuse(saved.error);

  if (input.data.rating <= FEEDBACK_LOW_RATING) {
    // After the reply, so the customer never waits for Telegram.
    const photos = input.data.photos
      .map(decodePhoto)
      .filter((photo) => photo !== null);
    after(() => sendLowRatingAlert(db, saved.id, photos));
  }
  return NextResponse.json({ success: true, result: null });
});

/** Refuses floods and huge bodies before anything is read into memory. */
export async function submitFeedback(
  req: NextRequest,
  context: { params: Promise<unknown> },
) {
  // Generous per IP, because everyone on the shop's Wi-Fi shares one.
  const ip = getClientIp(req.headers) ?? "unknown";
  if (!allowRequest(`feedback:ip:${ip}`, 60, MINUTE)) {
    return refuse("too_many", 429);
  }
  const size = Number(req.headers.get("content-length"));
  if (!size || size > FEEDBACK_REQUEST_MAX_BYTES) return refuse("invalid", 413);
  return saveFeedback(req, context);
}
