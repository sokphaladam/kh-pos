import { OrderService } from "@/classes/order";
import { KitchenPrintItem, OrderStatusService } from "@/classes/order-status";
import withAuthApi from "@/lib/server-functions/with-auth-api";
import { ResponseType } from "@/lib/types";
import { NextResponse } from "next/server";
import { z } from "zod";

const UpdateOrderItemStatusItemsSchema = z
  .array(
    z.object({
      orderDetailId: z.string(),
      fromStatus: z.enum(["pending", "cooking"]),
      toStatus: z.enum(["cooking", "served"]),
      qty: z.number().min(1),
    })
  )
  .min(1);

// Either the bare item list (kitchen tickets go to print_queue for the poller)
// or `{ items, directPrint: true }` when the caller has a live print-socket
// bridge and will print the returned tickets itself.
const UpdateOrderItemStatusSchema = z.union([
  UpdateOrderItemStatusItemsSchema,
  z.object({
    items: UpdateOrderItemStatusItemsSchema,
    directPrint: z.boolean().optional(),
  }),
]);

export type UpdateOrderItemStatusSchemaAPIInput = z.infer<
  typeof UpdateOrderItemStatusSchema
>;
export type UpdateOrderItemStatusItemsInput = z.infer<
  typeof UpdateOrderItemStatusItemsSchema
>;

const idSchema = z.object({
  id: z.string(),
});

export type UpdateOrderItemStatusResponse = ResponseType<boolean> & {
  // Tickets for "pending" -> "cooking" transitions. With `directPrint` they
  // have a null id and the caller prints them over its print-socket bridge
  // (see pushKitchenTicketsDirectToPrinter); otherwise they are already in
  // print_queue for the poller. Empty when nothing transitioned to cooking
  // (e.g. a "served" update) or no printer matched the item.
  kitchenPrintItems?: KitchenPrintItem[];
};

export const updateOrderItemStatusAPI = withAuthApi<
  { id: string },
  UpdateOrderItemStatusSchemaAPIInput,
  UpdateOrderItemStatusResponse
>(async ({ db, params, body, userAuth }) => {
  const order = new OrderService(db);

  const { id } = idSchema.parse(params);

  const isCompleted = await order.checkOrderCompleted(id);

  if (isCompleted) {
    throw new Error("Order already checkout");
  }

  const parsed = UpdateOrderItemStatusSchema.parse(body);
  const input = Array.isArray(parsed) ? parsed : parsed.items;
  const directPrint = !Array.isArray(parsed) && !!parsed.directPrint;

  const update = new OrderStatusService(db, userAuth.admin!);
  const kitchenPrintItems: KitchenPrintItem[] = [];
  for (const item of input) {
    const printed = await update.updateOrderItemStatusUsingActualStatus(
      item.orderDetailId,
      item.qty,
      item.fromStatus,
      item.toStatus,
      directPrint
    );
    if (printed) kitchenPrintItems.push(printed);
  }

  return NextResponse.json(
    { success: true, kitchenPrintItems },
    { status: 200 }
  );
});
