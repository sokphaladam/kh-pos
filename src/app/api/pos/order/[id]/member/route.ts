import { recalculateOrderLevelDiscount } from "@/classes/order-discount";
import { getOrderDiscountRules } from "@/lib/order-discount-rules";
import withAuthApi from "@/lib/server-functions/with-auth-api";
import { ResponseType } from "@/lib/types";
import { NextResponse } from "next/server";
import { z } from "zod";

const schemaMemberCustomer = z.object({
  customerId: z.string().nullable(),
  /** Lines that get the member discount; omitted or [] = no discount. */
  orderDetailIds: z.array(z.string()).optional(),
});

/**
 * Attach (or with `customerId: null` detach) a member customer to an order and
 * re-price it, so the customer's default discount is applied as the
 * "customer" slice on the chosen lines. Food-delivery orders keep their
 * delivery partner.
 */
export const PUT = withAuthApi<
  { id: string },
  z.infer<typeof schemaMemberCustomer>,
  ResponseType<unknown>
>(async ({ db, body, params, userAuth }) => {
  const { customerId, orderDetailIds = [] } = schemaMemberCustomer.parse(body);
  const orderId = params?.id || "";

  const error = await db.transaction(async (tx) => {
    const order = await tx
      .table("customer_order")
      .where({ order_id: orderId })
      .first("warehouse_id", "served_type", "order_status");
    if (!order) return "Order not found";
    if (order.order_status === "COMPLETED") return "Order is already paid";
    if (order.served_type === "food_delivery") {
      return "Food delivery orders can't have a member customer";
    }

    const customer = customerId
      ? await tx
          .table("customer")
          .where({
            id: customerId,
            pos_warehouse_id: order.warehouse_id,
            is_active: 1,
          })
          .whereNot("customer_type", "delivery")
          .first("id")
      : await tx
          .table("customer")
          .where({
            pos_warehouse_id: order.warehouse_id,
            customer_name: "Walk In",
          })
          .first("id");
    if (!customer) return "Customer not found";

    await tx
      .table("customer_order")
      .where({ order_id: orderId })
      .update({ customer_id: customer.id });

    await tx
      .table("customer_order_detail")
      .where({ order_id: orderId })
      .update({ customer_discount: 0 });
    if (customerId && orderDetailIds.length > 0) {
      await tx
        .table("customer_order_detail")
        .where({ order_id: orderId })
        .whereIn("order_detail_id", orderDetailIds)
        .update({ customer_discount: 1 });
    }

    const rules = await getOrderDiscountRules(tx, order.warehouse_id);
    await recalculateOrderLevelDiscount(
      orderId,
      tx,
      rules,
      userAuth.admin?.id ?? null,
      order.warehouse_id,
    );
    return null;
  });

  if (error) {
    return NextResponse.json(
      { success: false, result: null, error },
      { status: 400 },
    );
  }
  return NextResponse.json({ success: true, result: null, error: "" });
});
