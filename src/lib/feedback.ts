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
  | "invalid_phone"
  | "invalid"
  | "too_many";
