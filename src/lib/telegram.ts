/** Whether this server has a Telegram bot to send with. */
export function isTelegramConfigured() {
  return !!process.env.TELEGRAM_BOT_TOKEN;
}

/**
 * The token lives in the environment, never in the `setting` table, which
 * public endpoints return.
 */
async function callTelegram(method: string, payload: object | FormData) {
  const res = await fetch(
    `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`,
    {
      method: "POST",
      // fetch sets the multipart header itself for a form.
      ...(payload instanceof FormData
        ? { body: payload, signal: AbortSignal.timeout(60_000) }
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(10_000),
          }),
    },
  ).catch((error) => {
    // fetch only says "fetch failed"; the network reason is in its cause.
    const cause = error?.cause;
    const reason = cause?.code || cause?.message || error?.message || error;
    throw new Error(`Could not reach Telegram: ${reason}`);
  });
  const reply = (await res.json().catch(() => null)) as {
    description?: string;
    result?: { message_id: number };
    parameters?: { migrate_to_chat_id?: number };
  } | null;
  if (!res.ok) {
    // A group that becomes a supergroup gets a new ID; the old one stops working.
    const newChatId = reply?.parameters?.migrate_to_chat_id;
    if (newChatId) {
      throw new Error(`This group has a new chat ID. Use ${newChatId} instead`);
    }
    throw new Error(`Telegram ${res.status}: ${reply?.description ?? ""}`);
  }
  return reply?.result?.message_id;
}

/**
 * Sends plain text (no parse mode, so customer text can't inject markup) and
 * returns the message id.
 */
export function sendTelegramMessage(chatId: string, text: string) {
  return callTelegram("sendMessage", {
    chat_id: chatId,
    text,
    link_preview_options: { is_disabled: true },
  });
}

/** Longest text Telegram accepts on a photo. */
export const TELEGRAM_CAPTION_MAX = 1024;

/**
 * Uploads up to 10 JPEG photos as one post. The files are sent rather than
 * their links, because one link Telegram can't load fails the whole post.
 */
export function sendTelegramPhotos(
  chatId: string,
  photos: Buffer[],
  { caption, replyTo }: { caption?: string; replyTo?: number },
) {
  const form = new FormData();
  form.set("chat_id", chatId);
  if (replyTo) {
    form.set("reply_parameters", JSON.stringify({ message_id: replyTo }));
    form.set("disable_notification", "true");
  }
  const file = (photo: Buffer) =>
    new Blob([new Uint8Array(photo)], { type: "image/jpeg" });

  // An album needs at least two photos.
  if (photos.length === 1) {
    form.set("photo", file(photos[0]), "photo.jpg");
    if (caption) form.set("caption", caption);
    return callTelegram("sendPhoto", form);
  }
  photos.forEach((photo, i) => form.set(`photo${i}`, file(photo), `photo${i}.jpg`));
  // Telegram shows the first photo's caption as the album's text.
  const media = photos.map((_, i) => ({
    type: "photo",
    media: `attach://photo${i}`,
    caption: i === 0 ? caption : undefined,
  }));
  form.set("media", JSON.stringify(media));
  return callTelegram("sendMediaGroup", form);
}
