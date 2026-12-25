import { OrderService } from "@/classes/order";
import { OrderStatusService } from "@/classes/order-status";
import { runClientAction } from "@/lib/server-functions/client-action";
import withAuthApi from "@/lib/server-functions/with-auth-api";
import { ResponseType } from "@/lib/types";
import { NextResponse } from "next/server";
import { z } from "zod";

const UpdateOrderItemStatusSchema = z.object({
  orderDetailId: z.string(),
  status: z.enum(["pending", "cooking", "served"]),
  qty: z.number().min(0),
});

export type UpdateOrderItemStatusSchemaInput = z.infer<
  typeof UpdateOrderItemStatusSchema
>;

const idSchema = z.object({
  id: z.string(),
});

export const forceUpdateQtyByStatus = withAuthApi<
  { id: string },
  UpdateOrderItemStatusSchemaInput,
  ResponseType<boolean>
>(
  async ({ db, req, params, body, userAuth }) => {
    const { id } = idSchema.parse(params);
    const input = UpdateOrderItemStatusSchema.parse(body);
    const user = userAuth.admin! || {
      ...userAuth.customer,
      currentWarehouseId: userAuth.customer?.warehouseId || "",
    };

    await runClientAction(
      db,
      req,
      "set-qty",
      user.id,
      async (trx) => {
        const isCompleted = await new OrderService(trx).checkOrderCompleted(id);

        if (isCompleted) {
          throw new Error("Order already checkout");
        }

        await new OrderStatusService(trx, user).forceUpdateOrderItemStatusQty({
          orderItemId: input.orderDetailId,
          status: input.status,
          qty: input.qty,
        });
      },
      { lockOrderId: id },
    );

    return NextResponse.json({ success: true }, { status: 200 });
  },
  ["ADMIN", "CUSTOMER"],
);
