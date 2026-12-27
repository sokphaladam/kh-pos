import {
  table_customer_feedback,
  table_order_payment,
  table_user,
  table_warehouse,
} from "@/generated/tables";
import { FEEDBACK_LOW_RATING } from "@/lib/feedback";
import { UserInfo } from "@/lib/server-functions/get-auth-from-token";
import { Knex } from "knex";

export interface FeedbackReportRow {
  id: string | null;
  /** Null when no cashier is known for the order. */
  name: string | null;
  count: number;
  /** Null without any feedback. */
  average: number | null;
  lowCount: number;
  /** Low ratings not marked as resolved. */
  openCount: number;
}

export interface FeedbackReport {
  byCashier: FeedbackReportRow[];
  /** Null for users who may only see their own branch. */
  byBranch: FeedbackReportRow[] | null;
}

type Answer = Pick<
  table_customer_feedback,
  "warehouse_id" | "order_id" | "rating" | "status"
>;

const CHUNK = 1000;

/** Owners and main-branch users compare all branches. */
export function canCompareBranches(user: UserInfo): boolean {
  return user.role?.role === "OWNER" || !!user.warehouse?.isMain;
}

function toRow(
  id: string | null,
  name: string | null,
  answers: Answer[],
): FeedbackReportRow {
  const low = answers.filter((a) => a.rating <= FEEDBACK_LOW_RATING);
  return {
    id,
    name,
    count: answers.length,
    average: answers.length
      ? answers.reduce((sum, a) => sum + a.rating, 0) / answers.length
      : null,
    lowCount: low.length,
    openCount: low.filter((a) => a.status !== "resolved").length,
  };
}

function groupBy(answers: Answer[], keyOf: (a: Answer) => string | null) {
  const groups = new Map<string | null, Answer[]>();
  answers.forEach((a) => {
    const key = keyOf(a);
    groups.set(key, [...(groups.get(key) ?? []), a]);
  });
  return groups;
}

/** Most responses first. */
const byCount = (a: FeedbackReportRow, b: FeedbackReportRow) =>
  b.count - a.count;

export class FeedbackReportService {
  constructor(
    protected db: Knex,
    protected user: UserInfo,
  ) {}

  async report(from: string, to: string): Promise<FeedbackReport> {
    const warehouseId = this.user.currentWarehouseId!;
    const allBranches = canCompareBranches(this.user);

    const query = this.db
      .table("customer_feedback")
      .where("created_at", ">=", `${from} 00:00:00`)
      .where("created_at", "<=", `${to} 23:59:59`);
    if (!allBranches) query.where("warehouse_id", warehouseId);
    const answers = await query.select<Answer[]>(
      "warehouse_id",
      "order_id",
      "rating",
      "status",
    );

    const [byCashier, byBranch] = await Promise.all([
      this.byCashier(answers.filter((a) => a.warehouse_id === warehouseId)),
      allBranches ? this.byBranch(answers) : null,
    ]);
    return { byCashier, byBranch };
  }

  /** The cashier is whoever took the order's first payment. */
  private async byCashier(answers: Answer[]): Promise<FeedbackReportRow[]> {
    const cashiers = new Map<string, string>();
    for (let i = 0; i < answers.length; i += CHUNK) {
      const payments: Pick<table_order_payment, "order_id" | "created_by">[] =
        await this.db
          .table("order_payment")
          .whereIn(
            "order_id",
            answers.slice(i, i + CHUNK).map((a) => a.order_id),
          )
          .whereNull("deleted_at")
          .orderBy("created_at")
          .select("order_id", "created_by");
      payments.forEach((p) => {
        if (p.order_id && p.created_by && !cashiers.has(p.order_id)) {
          cashiers.set(p.order_id, p.created_by);
        }
      });
    }

    const users: Pick<table_user, "id" | "fullname">[] = await this.db
      .table("user")
      .whereIn("id", Array.from(new Set(Array.from(cashiers.values()))))
      .select("id", "fullname");
    const names = new Map(users.map((u) => [u.id, u.fullname]));

    // Unknown users share the "no cashier" row.
    const groups = groupBy(answers, (a) => {
      const id = cashiers.get(a.order_id);
      return id && names.has(id) ? id : null;
    });
    return Array.from(groups.entries())
      .map(([id, group]) =>
        toRow(id, id ? (names.get(id) ?? null) : null, group),
      )
      .sort(byCount);
  }

  private async byBranch(answers: Answer[]): Promise<FeedbackReportRow[]> {
    const warehouses: Pick<table_warehouse, "id" | "name">[] = await this.db
      .table("warehouse")
      .where((qb) => qb.whereNull("is_deleted").orWhere("is_deleted", 0))
      .select("id", "name");
    const groups = groupBy(answers, (a) => a.warehouse_id);
    return warehouses
      .map((w) => toRow(w.id!, w.name, groups.get(w.id!) ?? []))
      .sort(byCount);
  }
}
