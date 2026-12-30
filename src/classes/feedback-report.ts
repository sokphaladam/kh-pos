import { table_warehouse } from "@/generated/tables";
import { FEEDBACK_LOW_RATING } from "@/lib/feedback";
import { UserInfo } from "@/lib/server-functions/get-auth-from-token";
import knex, { Knex } from "knex";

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
  /** Null when the period holds too much feedback to look up every cashier. */
  byCashier: FeedbackReportRow[] | null;
  /** Null for users who may only see their own branch. */
  byBranch: FeedbackReportRow[] | null;
}

/** Totals of one cashier or branch, counted by the database. */
interface Totals {
  id: string | null;
  count: number;
  average: string | null;
  low: string | null;
  open: string | null;
}

/** Owners and main-branch users compare all branches. */
export function canCompareBranches(user: UserInfo): boolean {
  return user.role?.role === "OWNER" || !!user.warehouse?.isMain;
}

function toRow(
  id: string | null,
  name: string | null,
  totals?: Totals,
): FeedbackReportRow {
  return {
    id,
    name,
    count: Number(totals?.count ?? 0),
    average: totals?.average == null ? null : Number(totals.average),
    lowCount: Number(totals?.low ?? 0),
    openCount: Number(totals?.open ?? 0),
  };
}

/**
 * Stops a report that takes too long, in the database as well, so it can't slow
 * down sales.
 */
const REPORT_TIMEOUT = 10_000;

/** Most responses first. */
const byCount = (a: FeedbackReportRow, b: FeedbackReportRow) =>
  b.count - a.count;

export class FeedbackReportService {
  constructor(
    protected db: Knex,
    protected user: UserInfo,
  ) {}

  async report(from: string, to: string): Promise<FeedbackReport> {
    // One after the other: each report then holds a single database connection,
    // so several managers can't use up the ones that sales need.
    const byBranch = canCompareBranches(this.user)
      ? await this.byBranch(from, to)
      : null;
    const byCashier = await this.byCashier(from, to).catch((error) => {
      if (error instanceof knex.KnexTimeoutError) return null;
      throw error;
    });
    return { byCashier, byBranch };
  }

  private inPeriod(warehouseIds: string[], from: string, to: string) {
    return this.db
      .table("customer_feedback as f")
      .whereIn("f.warehouse_id", warehouseIds)
      .whereNull("f.deleted_at")
      .where("f.created_at", ">=", `${from} 00:00:00`)
      .where("f.created_at", "<=", `${to} 23:59:59`);
  }

  private totals() {
    return [
      this.db.raw("COUNT(*) as count"),
      // rating * 1.0000 keeps enough decimals in the average.
      this.db.raw("AVG(rating * 1.0000) as average"),
      this.db.raw("SUM(rating <= ?) as low", [FEEDBACK_LOW_RATING]),
      this.db.raw("SUM(rating <= ? AND status <> 'resolved') as open", [
        FEEDBACK_LOW_RATING,
      ]),
    ];
  }

  /** The cashier is whoever took the order's first payment. */
  private async byCashier(
    from: string,
    to: string,
  ): Promise<FeedbackReportRow[]> {
    const cashier = this.db
      .table("order_payment as p")
      .whereRaw("p.order_id = f.order_id")
      .whereNull("p.deleted_at")
      .where("p.created_by", "<>", "")
      .orderBy("p.created_at")
      .limit(1)
      .select("p.created_by");
    const answers = this.inPeriod([this.user.currentWarehouseId!], from, to)
      .select("f.rating", "f.status", cashier.as("cashier"))
      .as("answers");
    // Unknown users share the "no cashier" row.
    const rows: (Totals & { name: string | null })[] = await this.db
      .from(answers)
      .leftJoin("user as u", "u.id", "answers.cashier")
      .groupBy("u.id", "u.fullname")
      .select("u.id", "u.fullname as name", ...this.totals())
      .timeout(REPORT_TIMEOUT, { cancel: true });
    return rows.map((row) => toRow(row.id, row.name, row)).sort(byCount);
  }

  private async byBranch(
    from: string,
    to: string,
  ): Promise<FeedbackReportRow[]> {
    const warehouses: Pick<table_warehouse, "id" | "name">[] = await this.db
      .table("warehouse")
      .where((qb) => qb.whereNull("is_deleted").orWhere("is_deleted", 0))
      .select("id", "name");
    // Listing the branches lets the query use the index that starts with them.
    const rows: Totals[] = await this.inPeriod(
      warehouses.map((w) => w.id!),
      from,
      to,
    )
      .groupBy("f.warehouse_id")
      .select("f.warehouse_id as id", ...this.totals())
      .timeout(REPORT_TIMEOUT, { cancel: true });
    const totals = new Map(rows.map((row) => [row.id, row]));
    return warehouses
      .map((w) => toRow(w.id!, w.name, totals.get(w.id!)))
      .sort(byCount);
  }
}
