import { UserInfo } from "@/lib/server-functions/get-auth-from-token";
import { Knex } from "knex";
import { z } from "zod";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const zeroSaleSchema = z
  .object({
    from: day,
    to: day,
    categoryId: z.string().optional(),
  })
  .refine((v) => v.from <= v.to, { message: "from must be before to" });

export interface ZeroSaleItem {
  variantId: string;
  productTitle: string;
  variantName: string;
  categoryTitle: string | null;
  price: number;
  stockQty: number;
  /** Stock on hand × purchase cost: money tied up in an unsold item. */
  stockValue: number;
  /** Last completed sale in this branch before the period end, ever. */
  lastSoldAt: string | null;
  createdAt: string | null;
  /** Added during the period, so it had less time to sell. */
  isNew: boolean;
}

export interface ZeroSaleReport {
  items: ZeroSaleItem[];
  summary: {
    activeItems: number;
    zeroSaleItems: number;
    neverSoldItems: number;
    stockQty: number;
    stockValue: number;
  };
}

export class ZeroSaleService {
  constructor(
    protected db: Knex,
    protected user: UserInfo,
  ) {}

  async report(input: z.infer<typeof zeroSaleSchema>): Promise<ZeroSaleReport> {
    const db = this.db;
    const warehouseId = this.user.currentWarehouseId!;
    const start = `${input.from} 00:00:00`;
    const end = `${input.to} 23:59:59`;
    const branchVisibility =
      !this.user.warehouse?.isMain &&
      !!this.user.warehouse?.useMainBranchVisibility;

    const completed = () =>
      db
        .table("customer_order_detail as d")
        .innerJoin("customer_order as o", "o.order_id", "d.order_id")
        .where("o.warehouse_id", warehouseId)
        .where("o.order_status", "COMPLETED");

    // Variants on sale in this branch (same visibility rules as the product list).
    const query = db
      .table("product_variant as v")
      .innerJoin("product as p", "p.id", "v.product_id")
      .whereNull("v.deleted_at")
      .whereNull("p.deleted_at");
    if (branchVisibility) {
      query
        .innerJoin("product_warehouse_visibility as pwv", (j) =>
          j
            .on("pwv.product_variant_id", "v.id")
            .andOn("pwv.warehouse_id", db.raw("?", [warehouseId])),
        )
        .where("pwv.is_for_sale", 1)
        .where("pwv.is_visible", 1);
    } else {
      query.where("p.is_for_sale", 1).where("v.visible", 1);
    }
    if (input.categoryId) {
      query.whereExists(
        db
          .table("product_categories as pc")
          .select(db.raw("1"))
          .whereRaw("pc.product_id = p.id")
          .where("pc.category_id", input.categoryId),
      );
    }

    const rows: {
      variant_id: string;
      product_title: string;
      variant_name: string;
      category_title: string | null;
      price: string | null;
      purchased_cost: string | null;
      created_at: string | null;
      sold_in_period: number;
      last_sold_at: string | null;
      stock_qty: string | null;
    }[] = await query
      .leftJoin(
        completed()
          .where("o.paid_at", "<=", end)
          .groupBy("d.variant_id")
          .select(
            "d.variant_id",
            db.raw(
              "DATE_FORMAT(MAX(o.paid_at), '%Y-%m-%d %H:%i:%s') as last_sold_at",
            ),
            db.raw("MAX(o.paid_at >= ?) as sold_in_period", [start]),
          )
          .as("s"),
        "s.variant_id",
        "v.id",
      )
      .leftJoin(
        db
          .table("inventory as i")
          .innerJoin("warehouse_slot as ws", "ws.id", "i.slot_id")
          .where("ws.warehouse_id", warehouseId)
          .groupBy("i.variant_id")
          .select("i.variant_id", db.raw("SUM(i.qty) as stock_qty"))
          .as("inv"),
        "inv.variant_id",
        "v.id",
      )
      .select(
        "v.id as variant_id",
        "p.title as product_title",
        "v.name as variant_name",
        db.raw(
          `(SELECT MIN(c.title) FROM product_categories pc
            INNER JOIN product_category c ON c.id = pc.category_id
            WHERE pc.product_id = p.id) as category_title`,
        ),
        "v.price",
        "v.purchased_cost",
        db.raw(
          "DATE_FORMAT(v.created_at, '%Y-%m-%d %H:%i:%s') as created_at",
        ),
        "s.sold_in_period",
        "s.last_sold_at",
        "inv.stock_qty",
      );

    const items: ZeroSaleItem[] = rows
      .filter((r) => !Number(r.sold_in_period))
      .map((r) => {
        const stockQty = Math.max(0, Number(r.stock_qty || 0));
        return {
          variantId: r.variant_id,
          productTitle: r.product_title,
          variantName: r.variant_name,
          categoryTitle: r.category_title,
          price: Number(r.price || 0),
          stockQty,
          stockValue: stockQty * Number(r.purchased_cost || 0),
          lastSoldAt: r.last_sold_at,
          createdAt: r.created_at,
          isNew: !!r.created_at && r.created_at >= start,
        };
      });
    // Most money tied up first, then longest unsold (never sold first).
    items.sort(
      (a, b) =>
        b.stockValue - a.stockValue ||
        (a.lastSoldAt ?? "").localeCompare(b.lastSoldAt ?? "") ||
        a.productTitle.localeCompare(b.productTitle),
    );

    return {
      items,
      summary: {
        activeItems: rows.length,
        zeroSaleItems: items.length,
        neverSoldItems: items.filter((i) => !i.lastSoldAt).length,
        stockQty: items.reduce((s, i) => s + i.stockQty, 0),
        stockValue: items.reduce((s, i) => s + i.stockValue, 0),
      },
    };
  }
}
