// Shared by the public feedback page, the receipt and the API.

/** A topic customers can pick. Feedback stores the id, so names can change. */
export interface FeedbackTag {
  id: string;
  en: string;
  km: string;
  /** Hidden from customers; kept so older feedback still shows its name. */
  removed?: boolean;
}

/** Used until a branch saves its own list. */
export const DEFAULT_FEEDBACK_TAGS: FeedbackTag[] = [
  { id: "service", en: "Service", km: "សេវាកម្ម" },
  { id: "price", en: "Price", km: "តម្លៃ" },
  { id: "quality", en: "Quality", km: "គុណភាព" },
  { id: "cleanliness", en: "Cleanliness", km: "អនាម័យ" },
  { id: "waiting_time", en: "Waiting time", km: "រយៈពេលរង់ចាំ" },
];

/** Per-warehouse setting: JSON list of FeedbackTag, empty for the defaults. */
export const FEEDBACK_TAGS_OPTION = "FEEDBACK_TAGS";

// Together these keep a response's tags within `tag_list`, varchar(255).
export const FEEDBACK_TAGS_MAX = 15;
export const FEEDBACK_TAG_ID_MAX = 12;

export const FEEDBACK_TAG_NAME_MAX = 40;

/** Every tag in the setting, removed ones too; the defaults if it is unusable. */
export function parseFeedbackTags(value?: string | null): FeedbackTag[] {
  try {
    const list: unknown = JSON.parse(value || "null");
    if (!Array.isArray(list)) return DEFAULT_FEEDBACK_TAGS;
    return list.filter(
      (tag) =>
        typeof tag?.id === "string" &&
        tag.id.length <= FEEDBACK_TAG_ID_MAX &&
        typeof tag.en === "string" &&
        typeof tag.km === "string",
    );
  } catch {
    return DEFAULT_FEEDBACK_TAGS;
  }
}

/** The tags customers can pick; one without any name is not ready yet. */
export function activeFeedbackTags(tags: FeedbackTag[]): FeedbackTag[] {
  return tags
    .filter((tag) => !tag.removed && (tag.en.trim() || tag.km.trim()))
    .slice(0, FEEDBACK_TAGS_MAX);
}

export function feedbackTagName(tag: FeedbackTag, locale: string): string {
  const [first, second] = locale === "km" ? [tag.km, tag.en] : [tag.en, tag.km];
  return first.trim() || second.trim() || tag.id;
}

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

/** Most responses in one Excel file. */
export const FEEDBACK_EXPORT_MAX = 2000;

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
