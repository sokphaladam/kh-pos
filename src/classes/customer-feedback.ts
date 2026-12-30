import {
  table_customer_feedback,
  table_customer_order,
  table_setting,
} from "@/generated/tables";
import {
  FEEDBACK_COMMENT_MAX,
  FEEDBACK_DAYS,
  FEEDBACK_EXPORT_MAX,
  FEEDBACK_LOW_RATING,
  FEEDBACK_MAX_PER_ORDER,
  FEEDBACK_NOTE_MAX,
  FEEDBACK_PHOTO_MAX_BYTES,
  FEEDBACK_PHOTOS_MAX,
  FEEDBACK_STATUSES,
  FEEDBACK_TAG_ID_MAX,
  FEEDBACK_TAGS_MAX,
  FEEDBACK_TAGS_OPTION,
  FeedbackError,
  FeedbackStatus,
  FeedbackTag,
  parseFeedbackTags,
} from "@/lib/feedback";
import { Formatter } from "@/lib/formatter";
import { generateId } from "@/lib/generate-id";
import { UserInfo } from "@/lib/server-functions/get-auth-from-token";
import { Knex } from "knex";
import moment from "moment-timezone";
import { z } from "zod";
import { decodePhoto, storePhotos } from "./feedback-photos";

export const submitFeedbackSchema = z.object({
  orderId: z.string().min(1).max(50),
  /** Random id kept in the customer's browser. */
  deviceId: z.string().uuid(),
  rating: z.number().int().min(1).max(5),
  tags: z
    .array(z.string().max(FEEDBACK_TAG_ID_MAX))
    .max(FEEDBACK_TAGS_MAX)
    .default([]),
  comment: z.string().trim().max(FEEDBACK_COMMENT_MAX).optional(),
  phone: z.string().trim().max(30).optional(),
  /** JPEG pictures, base64 without the data URL prefix. */
  photos: z
    .array(z.string().max(Math.ceil(FEEDBACK_PHOTO_MAX_BYTES / 3) * 4))
    .max(FEEDBACK_PHOTOS_MAX)
    .default([]),
});

export type SubmitFeedbackInput = z.infer<typeof submitFeedbackSchema>;

export const followUpSchema = z.object({
  status: z.enum(FEEDBACK_STATUSES),
  note: z.string().trim().max(FEEDBACK_NOTE_MAX).nullable(),
});

export type FollowUpInput = z.infer<typeof followUpSchema>;

export interface FeedbackFilter {
  from?: string;
  to?: string;
  rating?: number;
  status?: FeedbackStatus;
  limit: number;
  offset: number;
}

export interface FeedbackEntry {
  id: string;
  orderId: string;
  rating: number;
  tags: FeedbackTag[];
  comment: string | null;
  phone: string | null;
  /** Links to the photos the customer attached. */
  photos: string[];
  createdAt: string;
  status: FeedbackStatus;
  managerNote: string | null;
  handledBy: string | null;
  handledAt: string | null;
  order: FeedbackOrder | null;
}

export interface FeedbackOrder {
  invoiceNo: number | null;
  totalAmount: number;
  servedType: NonNullable<table_customer_order["served_type"]> | null;
  tableName: string | null;
  paidAt: string | null;
  /** Who opened the order; null when the customer ordered on /menu. */
  staff: string | null;
  /** Who took the payment. */
  cashier: string | null;
  items: { title: string; qty: number }[];
}

export interface FeedbackSummary {
  average: number;
  /** Null when the period before this one had no feedback. */
  previousAverage: number | null;
  count: number;
  lowCount: number;
  /** Low ratings not marked as resolved. */
  openCount: number;
  /** Paid orders in the same period, to put the number of answers in context. */
  orderCount: number;
  byRating: { rating: number; count: number }[];
  byTag: { tag: FeedbackTag; count: number; lowCount: number }[];
}

type OrderCheck =
  | { ok: true; warehouseId: string }
  | { ok: false; error: FeedbackError; warehouseId?: string };

/** Feedback holds customer phone numbers, so the API checks too. */
export function hasFeedbackPermission(
  user: UserInfo,
  action: "read" | "update" | "delete",
  resource: "feedback" | "setting" = "feedback",
): boolean {
  if (user.role?.role === "OWNER") return true;
  const allowed = user.role?.permissions?.[resource];
  const list = Array.isArray(allowed)
    ? allowed
    : typeof allowed === "string"
      ? allowed.split(",").map((a) => a.trim())
      : [];
  return list.includes(action);
}

/** All the branch's tags, including removed ones. */
export async function loadFeedbackTags(
  db: Knex,
  warehouseId: string,
): Promise<FeedbackTag[]> {
  const setting = await db
    .table<table_setting>("setting")
    .where({ option: FEEDBACK_TAGS_OPTION, warehouse: warehouseId })
    .first("value");
  return parseFeedbackTags(setting?.value);
}

/** The branch's tags that a response mentions. */
export function parseTags(
  tags: table_customer_feedback["tags"],
  branchTags: FeedbackTag[],
): FeedbackTag[] {
  // MySQL returns JSON columns parsed, MariaDB as text.
  const list: unknown = typeof tags === "string" ? JSON.parse(tags) : tags;
  return Array.isArray(list)
    ? branchTags.filter((tag) => list.includes(tag.id))
    : [];
}

export function parsePhotos(
  photos: table_customer_feedback["photos"],
): string[] {
  const list: unknown =
    typeof photos === "string" ? JSON.parse(photos) : photos;
  return Array.isArray(list) ? list : [];
}

/** Responses with the same rating, tags and state, counted by the database. */
interface AnswerGroup {
  rating: number;
  resolved: number;
  tag_list: string | null;
  count: number;
}

function summarize(
  groups: AnswerGroup[],
  branchTags: FeedbackTag[],
): Omit<FeedbackSummary, "orderCount" | "previousAverage"> {
  const total = (list: AnswerGroup[]) =>
    list.reduce((sum, group) => sum + group.count, 0);
  const isLow = (a: { rating: number }) => a.rating <= FEEDBACK_LOW_RATING;
  const count = total(groups);
  const tagged = groups.map((g) => ({
    ...g,
    tags: parseTags(g.tag_list, branchTags),
  }));
  return {
    average: count
      ? groups.reduce((sum, g) => sum + g.rating * g.count, 0) / count
      : 0,
    count,
    lowCount: total(groups.filter(isLow)),
    openCount: total(groups.filter((g) => isLow(g) && !g.resolved)),
    byRating: [5, 4, 3, 2, 1].map((rating) => ({
      rating,
      count: total(groups.filter((g) => g.rating === rating)),
    })),
    byTag: branchTags.map((tag) => {
      const about = tagged.filter((g) => g.tags.includes(tag));
      return { tag, count: total(about), lowCount: total(about.filter(isLow)) };
    })
      .filter((t) => t.count > 0)
      .sort((a, b) => b.lowCount - a.lowCount || b.count - a.count),
  };
}

export class CustomerFeedbackService {
  constructor(protected db: Knex) {}

  /**
   * Whether this device can still rate the order: from the bill printed before payment
   * until some days after it is paid. The order id is a random UUID printed only
   * on the customer's own bill, so knowing it is the proof.
   */
  async checkOrder(orderId: string, deviceId: string): Promise<OrderCheck> {
    const order = await this.db
      .table<table_customer_order>("customer_order")
      .where({ order_id: orderId })
      .whereNotIn("order_status", ["CANCELLED", "REFUND"])
      .first("warehouse_id", "paid_at", "created_at");
    if (!order) return { ok: false, error: "not_found" };

    const warehouseId = order.warehouse_id;
    // Deleted feedback counts too: that device has already rated the order.
    const sent = await this.db
      .table<table_customer_feedback>("customer_feedback")
      .where({ order_id: orderId })
      .select("device_id");
    if (sent.some((row) => row.device_id === deviceId)) {
      return { ok: false, error: "already_sent", warehouseId };
    }
    if (sent.length >= FEEDBACK_MAX_PER_ORDER) {
      return { ok: false, error: "order_full", warehouseId };
    }

    const since =
      Formatter.toDbDateTime(order.paid_at ?? order.created_at) ?? "";
    if (since < Formatter.addDateToNow(-FEEDBACK_DAYS, "day")) {
      return { ok: false, error: "expired", warehouseId };
    }
    return { ok: true, warehouseId };
  }

  /** Saves the feedback and returns its id, or why it was refused. */
  async submit(
    input: SubmitFeedbackInput,
  ): Promise<{ id: string } | { error: FeedbackError }> {
    if (input.phone && !Formatter.isValidPhone(input.phone)) {
      return { error: "invalid_phone" };
    }
    const photos = input.photos
      .map(decodePhoto)
      .filter((photo) => photo !== null);
    if (photos.length < input.photos.length) return { error: "invalid_photo" };

    const check = await this.checkOrder(input.orderId, input.deviceId);
    if (!check.ok) return { error: check.error };

    const branchTags = await loadFeedbackTags(this.db, check.warehouseId);
    const id = generateId();
    let photoUrls: string[];
    try {
      photoUrls = await storePhotos(photos);
    } catch (error) {
      console.error("Feedback photos not stored:", error);
      return { error: "photo_failed" };
    }
    try {
      await this.db.table("customer_feedback").insert({
        id,
        warehouse_id: check.warehouseId,
        order_id: input.orderId,
        device_id: input.deviceId,
        rating: input.rating,
        tags: JSON.stringify(
          branchTags
            .filter((tag) => input.tags.includes(tag.id))
            .map((tag) => tag.id),
        ),
        comment: input.comment || null,
        phone: input.phone ? Formatter.normalizePhone(input.phone) : null,
        photos: photoUrls.length > 0 ? JSON.stringify(photoUrls) : null,
        created_at: Formatter.getNowDateTime(),
      });
    } catch (error) {
      // Sent twice at the same moment: the unique order and device keep the first.
      if ((error as { code?: string }).code === "ER_DUP_ENTRY") {
        return { error: "already_sent" };
      }
      throw error;
    }
    return { id };
  }

  /** Returns false when the branch has no such feedback. */
  async followUp(
    id: string,
    input: FollowUpInput,
    user: UserInfo,
  ): Promise<boolean> {
    const updated = await this.db
      .table("customer_feedback")
      .where({ id, warehouse_id: user.currentWarehouseId })
      .whereNull("deleted_at")
      .update({
        status: input.status,
        manager_note: input.note || null,
        handled_by: user.id,
        handled_at: Formatter.getNowDateTime(),
      });
    return updated > 0;
  }

  /** Returns false when the branch has no such feedback. */
  async delete(id: string, user: UserInfo): Promise<boolean> {
    const deleted = await this.db
      .table("customer_feedback")
      .where({ id, warehouse_id: user.currentWarehouseId })
      .whereNull("deleted_at")
      .update({
        deleted_at: Formatter.getNowDateTime(),
        deleted_by: user.id,
      });
    return deleted > 0;
  }

  /** The branch's feedback in a period, without what was deleted. */
  private inPeriod(warehouseId: string, from?: string, to?: string) {
    const query = this.db
      .table("customer_feedback")
      .where("warehouse_id", warehouseId)
      .whereNull("deleted_at");
    if (from) query.where("created_at", ">=", `${from} 00:00:00`);
    if (to) query.where("created_at", "<=", `${to} 23:59:59`);
    return query;
  }

  private narrow(
    query: Knex.QueryBuilder,
    { rating, status }: Pick<FeedbackFilter, "rating" | "status">,
  ) {
    if (rating) query.where("rating", rating);
    if (status) query.where("status", status);
    return query;
  }

  /** One more than FEEDBACK_EXPORT_MAX when there are too many. */
  async listForExport(
    warehouseId: string,
    filter: Omit<FeedbackFilter, "limit" | "offset">,
  ): Promise<FeedbackEntry[]> {
    const listed = this.narrow(
      this.inPeriod(warehouseId, filter.from, filter.to),
      filter,
    );
    const rows = await this.loadPage(listed, {
      limit: FEEDBACK_EXPORT_MAX + 1,
      offset: 0,
    });
    return this.toEntries(rows, await loadFeedbackTags(this.db, warehouseId));
  }

  async list(warehouseId: string, filter: FeedbackFilter) {
    const inPeriod = (from?: string, to?: string) =>
      this.inPeriod(warehouseId, from, to);

    // The summary covers the whole period; the filters only narrow the list.
    const base = inPeriod(filter.from, filter.to);
    const listed = this.narrow(base.clone(), filter);

    const paidOrders = this.db
      .table("customer_order")
      .where({ warehouse_id: warehouseId, order_status: "COMPLETED" })
      .whereNotNull("paid_at");
    if (filter.from) paidOrders.where("paid_at", ">=", `${filter.from} 00:00:00`);
    if (filter.to) paidOrders.where("paid_at", "<=", `${filter.to} 23:59:59`);

    const [rows, totalRow, groups, orderRow, previousAverage, branchTags] =
      await Promise.all([
        this.loadPage(listed.clone(), filter),
        listed.clone().count({ total: "*" }).first<{ total: number }>(),
        // Counted in the database: a long period can hold too many rows to load.
        base
          .clone()
          .groupBy("rating", "resolved", "tag_list")
          .select<AnswerGroup[]>(
            "rating",
            "tag_list",
            this.db.raw("status = 'resolved' as resolved"),
            this.db.raw("COUNT(*) as count"),
          ),
        paidOrders.count({ total: "*" }).first<{ total: number }>(),
        this.previousAverage(inPeriod, filter),
        loadFeedbackTags(this.db, warehouseId),
      ]);

    return {
      data: await this.toEntries(rows, branchTags),
      total: Number(totalRow?.total ?? 0),
      summary: {
        ...summarize(groups, branchTags),
        orderCount: Number(orderRow?.total ?? 0),
        previousAverage,
      } satisfies FeedbackSummary,
    };
  }

  /** Adds the order and staff names to the stored rows. */
  private async toEntries(
    rows: table_customer_feedback[],
    branchTags: FeedbackTag[],
  ): Promise<FeedbackEntry[]> {
    const [orders, handlers] = await Promise.all([
      this.loadOrders(rows.map((row) => row.order_id)),
      this.loadUserNames(rows.map((row) => row.handled_by)),
    ]);
    return rows.map((row) => ({
      id: row.id,
      orderId: row.order_id,
      rating: row.rating,
      tags: parseTags(row.tags, branchTags),
      comment: row.comment,
      phone: row.phone,
      photos: parsePhotos(row.photos),
      createdAt: Formatter.toDbDateTime(row.created_at) ?? "",
      status: row.status,
      managerNote: row.manager_note,
      handledBy: handlers.get(row.handled_by ?? "") ?? null,
      handledAt: Formatter.toDbDateTime(row.handled_at),
      order: orders.get(row.order_id) ?? null,
    }));
  }

  /** Finds the page in the index first, so late pages don't read every row. */
  private async loadPage(
    listed: Knex.QueryBuilder,
    { limit, offset }: Pick<FeedbackFilter, "limit" | "offset">,
  ): Promise<table_customer_feedback[]> {
    const page: { id: string }[] = await listed
      .orderBy("created_at", "desc")
      .limit(limit)
      .offset(offset)
      .select("id");
    const ids = page.map((row) => row.id);
    const rows: table_customer_feedback[] = await this.db
      .table("customer_feedback")
      .whereIn("id", ids)
      .select("*");
    return rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  }

  /** Average of the equally long period just before the filtered one. */
  private async previousAverage(
    inPeriod: (from: string, to: string) => Knex.QueryBuilder,
    { from, to }: FeedbackFilter,
  ): Promise<number | null> {
    if (!from || !to) return null;
    const days = moment(to).diff(moment(from), "days") + 1;
    const day = (date: string, back: number) =>
      moment(date).subtract(back, "days").format("YYYY-MM-DD");
    const row: { average: string | null } | undefined = await inPeriod(
      day(from, days),
      day(from, 1),
    )
      .avg({ average: "rating" })
      .first();
    return row?.average == null ? null : Number(row.average);
  }

  private async loadUserNames(ids: (string | null)[]) {
    const users = await this.db
      .table("user")
      .whereIn("id", Array.from(new Set(ids.filter((id) => id !== null))))
      .select<{ id: string; fullname: string | null }[]>("id", "fullname");
    return new Map(users.map((u) => [u.id, u.fullname]));
  }

  /** What was sold and who handled it, for the given orders. */
  private async loadOrders(
    orderIds: string[],
  ): Promise<Map<string, FeedbackOrder>> {
    if (orderIds.length === 0) return new Map();

    const [orders, payments, items] = await Promise.all([
      this.db
        .table("customer_order")
        .whereIn("order_id", orderIds)
        .select<
          Pick<
            table_customer_order,
            | "order_id"
            | "invoice_no"
            | "total_amount"
            | "served_type"
            | "created_by"
            | "paid_at"
            | "table_number"
          >[]
        >(
          "order_id",
          "invoice_no",
          "total_amount",
          "served_type",
          "created_by",
          "paid_at",
          "table_number",
        ),
      this.db
        .table("order_payment")
        .whereIn("order_id", orderIds)
        .whereNull("deleted_at")
        .orderBy("created_at")
        .select<{ order_id: string; created_by: string | null }[]>(
          "order_id",
          "created_by",
        ),
      this.db
        .table("customer_order_detail as d")
        .innerJoin("product_variant as v", "v.id", "d.variant_id")
        .innerJoin("product as p", "p.id", "v.product_id")
        .whereIn("d.order_id", orderIds)
        .groupBy("d.order_id", "p.id", "p.title")
        .orderBy("qty", "desc")
        .select<{ order_id: string; title: string; qty: string }[]>(
          "d.order_id",
          "p.title",
          this.db.raw("SUM(d.qty) as qty"),
        ),
    ]);

    const cashiers = new Map<string, string>();
    payments.forEach((p) => {
      if (p.created_by && !cashiers.has(p.order_id)) {
        cashiers.set(p.order_id, p.created_by);
      }
    });

    // Orders placed by the customer on /menu have no staff member behind them.
    const openedBy = (order: (typeof orders)[number]) =>
      order.served_type === "customer" ? null : order.created_by;
    const userIds = [...orders.map(openedBy), ...Array.from(cashiers.values())];
    const [names, tables] = await Promise.all([
      this.loadUserNames(userIds),
      this.db
        .table("restaurant_tables")
        .whereIn(
          "id",
          orders.map((o) => o.table_number).filter((id) => id !== null),
        )
        .select<{ id: string; table_name: string }[]>("id", "table_name"),
    ]);
    const tableNames = new Map(tables.map((t) => [t.id, t.table_name]));
    const nameOf = (id?: string | null) => (id ? names.get(id) || null : null);

    return new Map(
      orders.map((order) => [
        order.order_id,
        {
          invoiceNo: order.invoice_no,
          totalAmount: Number(order.total_amount ?? 0),
          servedType: order.served_type ?? null,
          tableName: tableNames.get(order.table_number ?? "") ?? null,
          paidAt: Formatter.toDbDateTime(order.paid_at),
          staff: nameOf(openedBy(order)),
          cashier: nameOf(cashiers.get(order.order_id)),
          items: items
            .filter((item) => item.order_id === order.order_id)
            .map((item) => ({ title: item.title, qty: Number(item.qty) })),
        },
      ]),
    );
  }
}
