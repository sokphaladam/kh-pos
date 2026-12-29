// Shared by the public feedback page, the receipt and the API.
// Labels live in the "feedback" translation namespace under tags.<code>.

export const FEEDBACK_TAGS = [
  "service",
  "price",
  "quality",
  "cleanliness",
  "waiting_time",
] as const;
export type FeedbackTag = (typeof FEEDBACK_TAGS)[number];

/** How long after payment (or ordering, while unpaid) a customer can still leave feedback. */
export const FEEDBACK_DAYS = 7;

export const FEEDBACK_COMMENT_MAX = 1000;

export const FEEDBACK_NOTE_MAX = 1000;

/** Photos a customer can attach as proof. */
export const FEEDBACK_PHOTOS_MAX = 3;
/** Per photo, after the browser has shrunk it. */
export const FEEDBACK_PHOTO_MAX_BYTES = 2 * 1024 * 1024;

/** Largest request the form can send: all photos as base64, plus the text. */
export const FEEDBACK_REQUEST_MAX_BYTES =
  FEEDBACK_PHOTOS_MAX * Math.ceil(FEEDBACK_PHOTO_MAX_BYTES / 3) * 4 + 20_000;

/** Each device rates an order once; this stops someone faking many devices. */
export const FEEDBACK_MAX_PER_ORDER = 20;

/** Follow-up by a manager; labels under status.<code>. */
export const FEEDBACK_STATUSES = ["new", "in_progress", "resolved"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

/** Ratings up to this one count as low. */
export const FEEDBACK_LOW_RATING = 2;

/** Per-warehouse setting, "1" when receipts print the feedback QR code. */
export const FEEDBACK_QR_OPTION = "FEEDBACK_QR";

/** Per-warehouse setting: Telegram chat id told about low ratings. */
export const FEEDBACK_TELEGRAM_OPTION = "FEEDBACK_TELEGRAM_CHAT";

/** Why feedback can't be left; also translation keys under errors.<code>. */
export type FeedbackError =
  | "not_found"
  | "expired"
  | "already_sent"
  | "order_full"
  | "invalid_photo"
  | "photo_failed"
  | "invalid_phone"
  | "invalid"
  | "too_many";
