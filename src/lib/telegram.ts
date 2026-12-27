/** Whether this server has a Telegram bot to send with. */
export function isTelegramConfigured() {
  return !!process.env.TELEGRAM_BOT_TOKEN;
}

/**
 * Sends plain text (no parse mode, so customer text can't inject markup).
 * The token lives in the environment, never in the `setting` table, which
 * public endpoints return.
 */
export async function sendTelegramMessage(chatId: string, text: string) {
  const res = await fetch(
    `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        link_preview_options: { is_disabled: true },
      }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!res.ok) {
    const reply = (await res.json().catch(() => null)) as {
      description?: string;
    } | null;
    throw new Error(`Telegram ${res.status}: ${reply?.description ?? ""}`);
  }
}
