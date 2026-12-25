import { OrderService } from "@/classes/order";
import { runClientAction } from "@/lib/server-functions/client-action";
import withAuthApi from "@/lib/server-functions/with-auth-api";
import { ResponseType } from "@/lib/types";
import { NextResponse } from "next/server";

export const removeOrderItem = withAuthApi<
  { id: string },
  { item_id: string },
  ResponseType<unknown>
>(
  async ({ db, req, params, body, userAuth }) => {
    const orderId = params?.id || "";
    const itemId = body?.item_id ?? "";

    if (!orderId || !itemId) {
      return NextResponse.json(
        { success: false, error: "Missing order ID or item ID" },
        { status: 400 },
      );
    }

    await runClientAction(
      db,
      req,
      "remove-item",
      userAuth.admin?.id ?? userAuth.customer?.id,
      async (trx) => {
        const order = new OrderService(trx);

        const isCompleted = await order.checkOrderCompleted(orderId);
        if (isCompleted) {
          throw new Error("Order already checkout");
        }

        await order.deleteOrderItem(orderId, itemId);
      },
      { lockOrderId: orderId },
    );

    return NextResponse.json({ success: true }, { status: 200 });
  },
  ["ADMIN", "CUSTOMER"],
);
