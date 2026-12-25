import { runClientAction } from "@/lib/server-functions/client-action";
import withAuthApi from "@/lib/server-functions/with-auth-api";
import { NextResponse } from "next/server";
import { OrderService } from "@/classes/order";
import { z } from "zod";
import { discountInputSchema } from "@/app/api/discount/create-discount";

export const inputOrderItemSchema = z.object({
  id: z.string().uuid(),
  variantId: z.string(),
  qty: z.number(),
  price: z.string(),
  discountAmount: z.string(),
  discount: z.array(discountInputSchema).optional(),
  /** Promotion slot (`promotion_set_item.id`) this line is added for. */
  promotionSlotId: z.string().nullish(),
  reservation: z
    .array(
      z.object({
        showtimeId: z.string(),
        seatId: z.string(),
        price: z.number(),
        code: z.string().optional(),
      }),
    )
    .optional(),
});

export const addOrderItem = withAuthApi<{ id: string }>(
  async ({ db, req, body, params, userAuth }) => {
    const input = inputOrderItemSchema.parse(body);

    const user = userAuth.admin! || {
      ...userAuth.customer!,
      currentWarehouseId: userAuth.customer!.warehouseId,
    };

    const res = await runClientAction(
      db,
      req,
      "add-item",
      user.id,
      async (trx) => {
        const order = new OrderService(trx);

        const isCompleted = await order.checkOrderCompleted(params?.id || "");

        if (isCompleted) {
          throw new Error("Order already checkout");
        }

        return order.addOrderItem(params?.id || "", input, user);
      },
      { lockOrderId: params?.id || "" },
    );

    return NextResponse.json({ success: true, result: res }, { status: 200 });
  },
  ["ADMIN", "CUSTOMER"],
);
