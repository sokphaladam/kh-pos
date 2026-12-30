import { hasFeedbackPermission } from "@/classes/customer-feedback";
import withAuthApi from "@/lib/server-functions/with-auth-api";
import { isTelegramConfigured, sendTelegramMessage } from "@/lib/telegram";
import { ResponseType } from "@/lib/types";
import { createTranslator } from "next-intl";
import { NextResponse } from "next/server";
import { z } from "zod";
import messages from "../../../../../messages/km/feedback.json";

const testAlertSchema = z.object({ chatId: z.string().trim().min(1).max(64) });

export type TestAlertInput = z.infer<typeof testAlertSchema>;

function refuse(error: string, status: number) {
  return NextResponse.json({ success: false, error }, { status });
}

/** Sends a test message to the chat being typed in, before it is saved. */
export const sendTestAlert = withAuthApi<
  unknown,
  TestAlertInput,
  ResponseType<null>
>(async ({ body, userAuth }) => {
  const user = userAuth.admin!;
  // A walk-in customer borrows the system admin, so refuse customers first.
  if (userAuth.customer || !hasFeedbackPermission(user, "update", "setting")) {
    return refuse("You don't have permission to change settings", 403);
  }
  const input = testAlertSchema.safeParse(body);
  if (!input.success) return refuse("Enter a valid chat ID", 400);
  if (!isTelegramConfigured()) {
    return refuse("TELEGRAM_BOT_TOKEN is not set on the server", 400);
  }

  const t = createTranslator({ locale: "km", messages });
  const lines = [`✅ ${t("alert.test")}`, user.warehouse?.name];
  try {
    await sendTelegramMessage(
      input.data.chatId,
      lines.filter(Boolean).join("\n"),
    );
  } catch (error) {
    // Telegram's own reason, such as "chat not found", tells what to fix.
    return refuse(
      error instanceof Error ? error.message : "Telegram could not be reached",
      // Not 502: Cloudflare replaces that reply with its own error page.
      422,
    );
  }
  return NextResponse.json({ success: true, result: null });
});
