import { CustomerOrderDiscount } from "@/dataloader/discount-by-order-items-loader";
import {
  table_customer_order_detail,
  table_discount,
  table_discount_log,
  table_order_detail_modifier,
} from "@/generated/tables";
import { Formatter } from "@/lib/formatter";
import { generateId } from "@/lib/generate-id";
import { computeVariantDiscount } from "@/lib/variant-discount";
import {
  OrderDiscountRules,
  allocateDiscount,
  computeCustomerDiscountShares,
  computeOrderLevelDiscount,
  resolveVariantUnitCapByLine,
  variantMaxQtyFromRules,
} from "@/lib/order-discount-rules";
import {
  PromotionOrderLine,
  PromotionSetDefinition,
  applyPromotionSets,
  promotionAutoApplyFor,
  isPromotionDiscountId,
  promotionDiscountId,
  PROMOTION_DISCOUNT_PREFIX,
} from "@/lib/promotion-set";
import { UserInfo } from "@/lib/server-functions/get-auth-from-token";
import { Knex } from "knex";
import { PromotionSetService } from "./promotion-set";
import {
  getOrderDetail,
  recalculateCustomerOrder,
  updateOrderDetail,
  updateOrderTotalAmount,
} from "./order";
import { applyModifierToOrderItem } from "./order-modifier";

/** Sentinel `discount_log.discount_id` for the auto order-level discount. */
export const ORDER_LEVEL_DISCOUNT_ID = "order";
const ORDER_LEVEL_DISCOUNT_TITLE = "Order discount";
/**
 * Sentinel `discount_log.discount_id` for the order's member customer default
 * discount (`customer.discount_percent`), taken after the order-level slice.
 */
export const CUSTOMER_DISCOUNT_ID = "customer";

/** Order-wide slices owned by recalculateOrderLevelDiscount, not per line. */
export function isOrderWideDiscountId(id: string | null | undefined) {
  return id === ORDER_LEVEL_DISCOUNT_ID || id === CUSTOMER_DISCOUNT_ID;
}

export class OrderDiscountService {
  constructor(protected tx: Knex) {}

  async addPromotion({
    itemId,
    discountId,
    user,
  }: {
    orderId: string;
    itemId: string;
    discountId: string;
    user: UserInfo;
  }): Promise<{
    totalDiscount: number;
    orderItemAmount: number;
    discountLog: CustomerOrderDiscount[];
  }> {
    return await this.tx.transaction(async (trx) => {
      const now = Formatter.getNowDateTime();
      const orderItem = await getOrderDetail(itemId, trx);
      if (!orderItem) {
        throw new Error("Order item not found");
      }

      /* calculate total discount amount of order item */
      // get existing discount
      const existingDiscounts: table_discount_log[] =
        await getDiscountLogByOrderDetailId(orderItem.order_detail_id!, trx);

      if (existingDiscounts.find((d) => d.discount_id === discountId)) {
        throw new Error("Discount already applied to this item");
      }

      const discountInfo = await trx
        .table<table_discount>("discount")
        .where("discount_id", discountId)
        .first();

      if (!discountInfo) {
        throw new Error("Discount not found");
      }

      await addDiscountLog(
        {
          id: generateId(),
          order_detail_id: itemId,
          discount_id: discountInfo.discount_id,
          created_at: now,
          value: discountInfo.value.toString(),
          discount_title: discountInfo.title || "",
          discount_type: discountInfo.discount_type,
          is_manual_discount: 0,
          created_by: user.id,
        },
        trx,
      );

      // recalculate total discount and amount
      const { totalDiscount, orderItemAmount, discountLog } =
        await recalculateCustomerOrder(orderItem, trx);

      return {
        totalDiscount,
        orderItemAmount,
        discountLog,
      };
    });
  }

  async removePromotion({
    itemId,
    discountId,
  }: {
    orderId: string;
    itemId: string;
    discountId: string;
  }): Promise<{
    totalDiscount: number;
    orderItemAmount: number;
    discountLog: CustomerOrderDiscount[];
  }> {
    return await this.tx.transaction(async (trx) => {
      const orderItem = await getOrderDetail(itemId, trx);
      if (!orderItem) {
        throw new Error("Order item not found");
      }

      // get existing discount
      const existingDiscounts: table_discount_log[] =
        await getDiscountLogByOrderDetailId(orderItem.order_detail_id!, trx);

      const discountIndex = existingDiscounts.findIndex(
        (d) => d.discount_id === discountId,
      );
      if (discountIndex === -1) {
        throw new Error("Discount not found in this item");
      }

      // remove discount log
      await removeDiscountLog(discountId, orderItem.order_detail_id!, trx);

      // recalculate total discount and amount
      const { totalDiscount, orderItemAmount, discountLog } =
        await recalculateCustomerOrder(orderItem, trx);

      return { totalDiscount, orderItemAmount, discountLog };
    });
  }

  async updateManualDiscount(
    items: {
      orderId: string;
      itemId: string;
      amount: number;
      user: UserInfo;
      discountType: "PERCENTAGE" | "AMOUNT";
    }[],
  ) {
    return await this.tx.transaction(async (trx) => {
      const now = Formatter.getNowDateTime();
      const results: {
        itemId: string;
        totalDiscount: number;
        orderItemAmount: number;
        discountLog: CustomerOrderDiscount[];
      }[] = [];

      for (const item of items) {
        const { itemId, amount, user, discountType } = item;

        const orderItem = await getOrderDetail(itemId, trx);
        if (!orderItem) {
          throw new Error(`Order item not found: ${itemId}`);
        }

        const manualDiscount = await getManualDiscountLog(
          orderItem.order_detail_id!,
          trx,
        );

        const subtotalAmount = Number(orderItem.price) * Number(orderItem.qty);

        const subtotalCents = Math.round(subtotalAmount * 100);
        const discountAmount =
          discountType === "PERCENTAGE"
            ? Math.floor((subtotalCents * amount) / 100) / 100
            : Math.floor(subtotalAmount * amount) / 100;

        if (!manualDiscount && amount > 0) {
          // add manual discount
          await addDiscountLog(
            {
              order_detail_id: itemId,
              discount_id: "manual",
              discount_amount:
                discountType === "AMOUNT"
                  ? String(amount)
                  : String(discountAmount),
              is_manual_discount: 1,
              created_at: now,
              created_by: user.id,
              discount_title: "Manual Discount",
              discount_type: discountType,
              id: generateId(),
              value: String(amount), // original value
            },
            trx,
          );
        } else if (manualDiscount) {
          if (amount > 0) {
            await updateDiscountLog(
              manualDiscount!.id!,
              itemId,
              {
                discount_amount:
                  discountType === "AMOUNT"
                    ? String(amount)
                    : String(discountAmount),
                created_at: now,
                created_by: user.id,
                discount_type: discountType,
                value: String(amount),
              },
              trx,
            );
          } else {
            await removeDiscountLog(manualDiscount!.discount_id!, itemId, trx);
          }
        }

        // recalculate total discount and amount
        const { totalDiscount, orderItemAmount, discountLog } =
          await recalculateCustomerOrder(orderItem, trx);

        results.push({
          itemId,
          totalDiscount,
          orderItemAmount,
          discountLog,
        });
      }

      return results;
    });
  }
}

export function mapDiscountLog(
  discountLog: table_discount_log,
): CustomerOrderDiscount {
  return {
    id: discountLog.id,
    discountId: discountLog.discount_id!,
    orderDetailId: discountLog.order_detail_id!,
    amount: Number(discountLog.discount_amount || 0),
    name: discountLog.discount_title || "",
    discountType: discountLog.discount_type || undefined,
    value: Number(discountLog.value || 0),
    createdAt: discountLog.created_at || undefined,
    isManualDiscount: discountLog.is_manual_discount === 1,
  };
}

export async function getDiscountLogByOrderDetailId(
  orderDetailId: string,
  trx: Knex,
): Promise<table_discount_log[]> {
  return await trx
    .table<table_discount_log>("discount_log")
    .where("order_detail_id", orderDetailId)
    .orderBy("created_at");
}

async function addDiscountLog(input: table_discount_log, trx: Knex) {
  await trx.table<table_discount_log>("discount_log").insert(input);
}

async function removeDiscountLog(
  discountId: string,
  orderDetailId: string,
  trx: Knex,
) {
  await trx
    .table<table_discount_log>("discount_log")
    .where("discount_id", discountId)
    .andWhere("order_detail_id", orderDetailId)
    .delete();
}

async function getManualDiscountLog(
  orderDetailId: string,
  trx: Knex,
): Promise<table_discount_log | undefined> {
  return await trx
    .table<table_discount_log>("discount_log")
    .where("order_detail_id", orderDetailId)
    .andWhere("is_manual_discount", 1)
    .first();
}

async function updateDiscountLog(
  discountId: string,
  orderDetailId: string,
  updateData: Partial<table_discount_log>,
  trx: Knex,
) {
  await trx
    .table<table_discount_log>("discount_log")
    .where("id", discountId)
    .andWhere("order_detail_id", orderDetailId)
    .update(updateData);
}

export async function applyDiscountToOrderItem(
  orderItem: table_customer_order_detail,
  knex: Knex,
  rules?: OrderDiscountRules,
  /**
   * Pre-resolved unit cap for this line's variant menu discount, from
   * `resolveVariantUnitCapByLine` (needed for `countBy: "PRODUCT" | "CATEGORY"`,
   * where the cap depends on sibling lines). `undefined` = caller has no
   * cross-line context, fall back to the flat rule cap; `0` = discount nothing;
   * `> 0` = discount that many units.
   */
  variantUnitCap?: number,
  /** This line's discount rows when the caller already loaded them in bulk. */
  preloaded?: table_discount_log[],
) {
  // order item amount
  let orderItemAmount = Number(orderItem.total_amount || 0);

  // total discount amount
  let totalDiscount = Number(orderItem.discount_amount || 0);

  // get existing discounts
  const existingDiscounts =
    preloaded ??
    (await getDiscountLogByOrderDetailId(orderItem.order_detail_id, knex));

  // Apply order: promotion sets first (they price whole units, e.g. "2 beers
  // free"), then auto/product discounts (variant menu discount, applied
  // promotions), then the manual cart discount on top of the already-reduced
  // price, then the auto order-level slice last. This keeps a manual "% off"
  // stacking on the discounted price and matches the client cart math
  // (RestaurantaAction.calculateItemTotals).
  existingDiscounts.sort((a, b) => {
    const rank = (d: table_discount_log) =>
      isPromotionDiscountId(d.discount_id)
        ? -1
        : d.discount_id === ORDER_LEVEL_DISCOUNT_ID
          ? 2
          : d.is_manual_discount === 1
            ? 1
            : 0;
    return rank(a) - rank(b);
  });

  // Unit cap for the per-line variant menu discount. Prefer the pre-resolved
  // per-line cap (it accounts for the `countBy` scope across sibling lines);
  // otherwise fall back to the flat rule cap.
  const variantMaxQty =
    variantUnitCap !== undefined
      ? variantUnitCap
      : rules
        ? variantMaxQtyFromRules(rules)
        : undefined;

  const applyAll = async (trx: Knex) => {
    for (const discount of existingDiscounts) {
      // Auto order-level threshold discount. Owned entirely by
      // recalculateOrderLevelDiscount, which rebuilds each line from gross and
      // then writes the allocated slice onto discount_amount / total_amount.
      // Skip it here so this per-line pass always yields the line net *before*
      // the order-level slice.
      if (isOrderWideDiscountId(discount.discount_id)) {
        continue;
      }

      // Promotion-set slice. Its amount depends on sibling lines, so it is
      // resolved across the whole order by syncPromotionSetLogs; trust the
      // stored amount here.
      if (isPromotionDiscountId(discount.discount_id)) {
        const discountValue = Math.min(
          Number(discount.discount_amount || 0),
          orderItemAmount,
        );
        totalDiscount += discountValue;
        orderItemAmount -= discountValue;
        continue;
      }

      // Auto-applied product-variant menu discount. Recomputed from the variant
      // config on every recalc so it stays correct across qty changes, and is
      // per-unit (unlike the generic promotion AMOUNT branch which is per-line).
      // computeVariantDiscount caps the discounted units at the configured
      // max-qty-per-line, so units beyond that on the line pay full price.
      if (discount.discount_id === "variant") {
        // A pre-resolved cap of 0 means this line's share of the `countBy`
        // budget is used up — charge every unit full price.
        const variantDiscount =
          variantUnitCap === 0
            ? null
            : computeVariantDiscount(
                Number(orderItem.price || 0),
                discount.discount_type,
                Number(discount.value || 0),
                Number(orderItem.qty || 0),
                variantMaxQty,
              );
        const discountValue = Math.min(
          variantDiscount?.lineDiscountAmount ?? 0,
          orderItemAmount,
        );
        totalDiscount += discountValue;
        orderItemAmount -= discountValue;
        if (Number(discount.discount_amount ?? NaN) !== discountValue) {
          await updateDiscountLog(
            discount.id!,
            discount.order_detail_id!,
            { discount_amount: String(discountValue) },
            trx,
          );
        }
        continue;
      }

      if (discount.is_manual_discount === 1) {
        if (discount.discount_type === "AMOUNT") {
          totalDiscount += Number(discount.discount_amount || "0");
          orderItemAmount -= Number(discount.discount_amount || "0");
        } else {
          const orderItemAmountCents = Math.round(orderItemAmount * 100);
          const discountValue =
            Math.floor(
              (orderItemAmountCents * Number(discount.value || "0")) / 100,
            ) / 100;
          totalDiscount += discountValue;
          orderItemAmount -= discountValue;
          // for percentage, we need to update discount.discount_amount
          await updateDiscountLog(
            discount.discount_id!,
            discount.order_detail_id!,
            {
              discount_amount: String(discountValue),
            },
            trx,
          );
        }
      } else {
        if (discount.discount_type === "PERCENTAGE") {
          const orderItemAmountCents = Math.round(orderItemAmount * 100);
          const discountValue =
            Math.floor(
              (orderItemAmountCents * Number(discount.value || "0")) / 100,
            ) / 100;
          totalDiscount += discountValue;
          orderItemAmount -= discountValue;
          await updateDiscountLog(
            discount.discount_id!,
            discount.order_detail_id!,
            {
              discount_amount: String(discountValue),
            },
            trx,
          );
        } else {
          totalDiscount += Number(discount.value || "0");
          orderItemAmount -= Number(discount.value || "0");
        }
      }
    }
  };
  // Already inside the caller's transaction: skip the extra savepoint.
  if (knex.isTransaction) await applyAll(knex);
  else await knex.transaction(applyAll);

  if (orderItemAmount < 0) orderItemAmount = 0;
  orderItem.discount_amount = totalDiscount.toString();
  orderItem.total_amount = orderItemAmount.toString();
}

/**
 * Re-evaluate the whole-order threshold discount (rules 1 & 2 of
 * ORDER_DISCOUNT_RULES) for one order and persist it as a per-line
 * `discount_log` slice (`discount_id = "order"`), proportional to each line's
 * value. When both threshold rules qualify the larger discount wins (see
 * computeOrderLevelDiscount); the discount never stacks.
 *
 * Idempotent: it rebuilds every line from gross on each call, so it converges
 * no matter how stale the existing "order" rows are. Runs after every per-line
 * recalc, inside the same transaction.
 */
export async function recalculateOrderLevelDiscount(
  orderId: string,
  trx: Knex,
  rules: OrderDiscountRules,
  createdBy: string | null,
  /** The order's warehouse; looked up when omitted. */
  warehouseId?: string | null,
): Promise<void> {
  const lines = await trx
    .table<table_customer_order_detail>("customer_order_detail")
    .where({ order_id: orderId });
  if (lines.length === 0) return;

  const orderRow = await trx
    .table("customer_order")
    .where({ order_id: orderId })
    .first("warehouse_id", "table_number", "customer_id");
  if (warehouseId === undefined) {
    warehouseId = (orderRow?.warehouse_id as string | null) ?? null;
  }
  const promotionAutoApply = promotionAutoApplyFor(
    orderRow?.table_number as string | null | undefined,
  );
  const promotions = await new PromotionSetService(trx).getActive(
    warehouseId ?? null,
  );

  const existingOrderLogs = await trx
    .table<table_discount_log>("discount_log")
    .whereIn(
      "order_detail_id",
      lines.map((l) => l.order_detail_id!),
    )
    .whereIn("discount_id", [ORDER_LEVEL_DISCOUNT_ID, CUSTOMER_DISCOUNT_ID]);
  const existingByLine = new Map(
    existingOrderLogs.map(
      (l) => [`${l.discount_id}:${l.order_detail_id}`, l] as const,
    ),
  );

  // Per-line unit cap for the variant menu discount. For countBy PRODUCT /
  // CATEGORY the `value` budget is shared across sibling lines, so it has to be
  // resolved here where every line is visible, consumed oldest-first.
  const variantLogLines = new Set(
    (
      await trx
        .table<table_discount_log>("discount_log")
        .whereIn(
          "order_detail_id",
          lines.map((l) => l.order_detail_id!),
        )
        .where("discount_id", "variant")
        .select("order_detail_id")
    ).map((r) => r.order_detail_id!),
  );

  const orderedLines = [...lines].sort(
    (a, b) =>
      String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) ||
      String(a.order_detail_id).localeCompare(String(b.order_detail_id)),
  );

  let productByVariant = new Map<string, string>();
  const categoryByProduct = new Map<string, string>();
  const needsCategory =
    rules.maxQtyPerLine.countBy === "CATEGORY" ||
    promotions.some((p) => p.items.some((i) => i.matchType === "CATEGORY"));
  if (rules.maxQtyPerLine.countBy !== "VARIANT" || promotions.length > 0) {
    const variantIds = [
      ...new Set(
        orderedLines.map((l) => l.variant_id).filter((v): v is string => !!v),
      ),
    ];
    if (variantIds.length > 0) {
      const pv = await trx
        .table<{ id: string; product_id: string }>("product_variant")
        .whereIn("id", variantIds)
        .select("id", "product_id");
      productByVariant = new Map(pv.map((r) => [r.id, r.product_id]));
      const productIds = [
        ...new Set(
          pv.map((r) => r.product_id).filter((v): v is string => !!v),
        ),
      ];
      if (productIds.length > 0 && needsCategory) {
        const pc = await trx
          .table<{ product_id: string; category_id: string }>(
            "product_categories",
          )
          .whereIn("product_id", productIds)
          .select("product_id", "category_id");
        for (const r of pc) {
          if (!categoryByProduct.has(r.product_id)) {
            categoryByProduct.set(r.product_id, r.category_id);
          }
        }
      }
    }
  }

  const unitCapByLine = resolveVariantUnitCapByLine(
    rules,
    orderedLines.map((l) => {
      const productId = l.variant_id
        ? (productByVariant.get(l.variant_id) ?? null)
        : null;
      return {
        orderDetailId: l.order_detail_id!,
        qty: Number(l.qty || 0),
        hasVariantDiscount: variantLogLines.has(l.order_detail_id!),
        productId,
        categoryId: productId
          ? (categoryByProduct.get(productId) ?? null)
          : null,
      };
    }),
  );

  // Promotion sets look at the whole order, so resolve them here, before the
  // per-line rebuild below picks the stored slices up.
  await syncPromotionSetLogs(
    lines.map((l) => {
      const productId = l.variant_id
        ? (productByVariant.get(l.variant_id) ?? null)
        : null;
      return {
        orderDetailId: l.order_detail_id!,
        variantId: l.variant_id,
        productId,
        categoryId: productId
          ? (categoryByProduct.get(productId) ?? null)
          : null,
        unitPrice: Number(l.price || 0),
        qty: Number(l.qty || 0),
        orderedAt: Formatter.toDbDateTime(l.created_at),
        promotionSlotId: l.promotion_set_item_id ?? null,
      };
    }),
    promotions,
    trx,
    createdBy,
    promotionAutoApply,
  );

  // Rebuild each line from gross (modifiers + line discounts, but NOT the
  // order-level slice — applyDiscountToOrderItem skips it) so we get a clean
  // "net before order discount" and the line-discount total for every line,
  // regardless of how other discount types store their amounts.
  // Modifiers and discount rows are loaded once for the whole order (after
  // syncPromotionSetLogs, which may have changed them), not once per line.
  const lineIds = lines.map((l) => l.order_detail_id!);
  const modifiersByLine = groupByLine(
    (await trx
      .table<table_order_detail_modifier>("order_detail_modifier")
      .whereIn("order_detail_id", lineIds)) as table_order_detail_modifier[],
  );
  const discountsByLine = groupByLine(
    (await trx
      .table<table_discount_log>("discount_log")
      .whereIn("order_detail_id", lineIds)
      .orderBy("created_at")) as table_discount_log[],
  );
  const stored = lines.map((l) => ({
    discount_amount: l.discount_amount,
    total_amount: l.total_amount,
    modifer_amount: l.modifer_amount,
  }));

  const netBeforeOrder: number[] = [];
  const lineDiscountOnly: number[] = [];
  let totalQty = 0;
  for (const line of lines) {
    line.total_amount = String(
      Number(line.price || 0) * Number(line.qty || 0),
    );
    line.discount_amount = "0";
    line.modifer_amount = "0";
    await applyModifierToOrderItem(
      line,
      trx,
      modifiersByLine.get(line.order_detail_id!) ?? [],
    );
    await applyDiscountToOrderItem(
      line,
      trx,
      rules,
      unitCapByLine.get(line.order_detail_id!),
      discountsByLine.get(line.order_detail_id!) ?? [],
    );
    netBeforeOrder.push(Math.max(0, Number(line.total_amount || 0)));
    lineDiscountOnly.push(Number(line.discount_amount || 0));
    totalQty += Number(line.qty || 0);
  }

  const subtotal = netBeforeOrder.reduce((a, b) => a + b, 0);
  const orderDiscount = computeOrderLevelDiscount({ subtotal, totalQty, rules });
  const shares =
    orderDiscount && orderDiscount.amount > 0
      ? allocateDiscount(orderDiscount.amount, netBeforeOrder)
      : lines.map(() => 0);

  // Member customer default discount: a % of what is left after the
  // order-level slice, split across lines the same way.
  const customer = orderRow?.customer_id
    ? await trx
        .table("customer")
        .where({ id: orderRow.customer_id })
        .first("customer_name", "discount_percent")
    : null;
  const customerPercent = Math.min(
    100,
    Math.max(0, Number(customer?.discount_percent || 0)),
  );
  const afterOrder = netBeforeOrder.map((n, i) =>
    Math.max(0, n - (shares[i] ?? 0)),
  );
  // Only lines the cashier opted in (customer_discount = 1) share it.
  const customerShares = computeCustomerDiscountShares(
    afterOrder.map((n, i) => (Number(lines[i].customer_discount) ? n : 0)),
    customerPercent,
  );

  const now = Formatter.getNowDateTime();
  const writeSlice = async (
    orderDetailId: string,
    discountId: string,
    share: number,
    row: Partial<table_discount_log>,
  ) => {
    const existing = existingByLine.get(`${discountId}:${orderDetailId}`);
    if (share > 0) {
      const data = { ...row, discount_amount: String(share), is_manual_discount: 0 };
      if (existing) {
        await trx
          .table<table_discount_log>("discount_log")
          .where("id", existing.id)
          .update(data);
      } else {
        await trx.table<table_discount_log>("discount_log").insert({
          ...data,
          id: generateId(),
          order_detail_id: orderDetailId,
          discount_id: discountId,
          created_at: now,
          created_by: createdBy,
        });
      }
    } else if (existing) {
      await trx
        .table<table_discount_log>("discount_log")
        .where("id", existing.id)
        .delete();
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const share = orderDiscount ? (shares[i] ?? 0) : 0;
    const customerShare = customerShares[i] ?? 0;

    await writeSlice(line.order_detail_id!, ORDER_LEVEL_DISCOUNT_ID, share, {
      discount_title: ORDER_LEVEL_DISCOUNT_TITLE,
      discount_type: orderDiscount?.discountType,
      value: String(orderDiscount?.value ?? 0),
    });
    await writeSlice(
      line.order_detail_id!,
      CUSTOMER_DISCOUNT_ID,
      customerShare,
      {
        discount_title: `Member: ${customer?.customer_name ?? ""}`.trim(),
        discount_type: "PERCENTAGE",
        value: String(customerPercent),
      },
    );

    const next = {
      discount_amount: String(lineDiscountOnly[i] + share + customerShare),
      total_amount: String(Math.max(0, afterOrder[i] - customerShare)),
      modifer_amount: line.modifer_amount,
    };
    // Most lines don't change when one line is edited; don't rewrite those.
    const changed = (Object.keys(next) as (keyof typeof next)[]).some(
      (k) => Number(stored[i][k] ?? NaN) !== Number(next[k]),
    );
    if (changed) await updateOrderDetail(line.order_detail_id!, next, trx);
  }

  await updateOrderTotalAmount(orderId, trx);
}

/** Group rows by `order_detail_id`, keeping their order. */
function groupByLine<T extends { order_detail_id: string | null }>(rows: T[]) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const key = row.order_detail_id ?? "";
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
  }
  return map;
}

/**
 * Re-evaluate every active promotion set against the order and persist the
 * result as per-line `discount_log` rows (`discount_id = "promo:<setId>"`,
 * AMOUNT type, `value` = `discount_amount` = money off the line). Idempotent:
 * rows that no longer apply are removed.
 */
async function syncPromotionSetLogs(
  lines: PromotionOrderLine[],
  promotions: PromotionSetDefinition[],
  trx: Knex,
  createdBy: string | null,
  autoApply: boolean,
): Promise<void> {
  const existing: table_discount_log[] = await trx
    .table<table_discount_log>("discount_log")
    .whereIn(
      "order_detail_id",
      lines.map((l) => l.orderDetailId),
    )
    .where("discount_id", "like", `${PROMOTION_DISCOUNT_PREFIX}%`);
  if (promotions.length === 0 && existing.length === 0) return;

  const now = Formatter.getNowDateTime();
  const { lines: results } = applyPromotionSets(promotions, lines, now, {
    autoApply,
  });

  const keyOf = (discountId: string, orderDetailId: string) =>
    `${discountId}|${orderDetailId}`;
  const existingByKey = new Map(
    existing.map((e) => [keyOf(e.discount_id!, e.order_detail_id!), e] as const),
  );
  const keep = new Set<string>();

  for (const r of results) {
    const discountId = promotionDiscountId(r.promotionId);
    const key = keyOf(discountId, r.orderDetailId);
    keep.add(key);
    const row = {
      discount_amount: String(r.amount),
      discount_title: r.title,
      discount_type: "AMOUNT" as const,
      value: String(r.amount),
      is_manual_discount: 0,
    };
    const found = existingByKey.get(key);
    if (!found) {
      await trx.table<table_discount_log>("discount_log").insert({
        ...row,
        id: generateId(),
        order_detail_id: r.orderDetailId,
        discount_id: discountId,
        created_at: now,
        created_by: createdBy,
      });
    } else if (
      Number(found.discount_amount || 0) !== r.amount ||
      found.discount_title !== r.title
    ) {
      await trx
        .table<table_discount_log>("discount_log")
        .where("id", found.id)
        .update(row);
    }
  }

  const stale = existing.filter(
    (e) => !keep.has(keyOf(e.discount_id!, e.order_detail_id!)),
  );
  if (stale.length > 0) {
    await trx
      .table<table_discount_log>("discount_log")
      .whereIn(
        "id",
        stale.map((e) => e.id),
      )
      .delete();
  }
}
