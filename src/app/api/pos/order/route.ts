import { OrderService } from "@/classes/order";
import { runClientAction } from "@/lib/server-functions/client-action";
import withAuthApi from "@/lib/server-functions/with-auth-api";
import type { Knex } from "knex";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getOrderList } from "./get-order-list";

const inputSchema = z.object({
  warehouseId: z.string(),
  slotId: z.string(),
  customerId: z.string(),
  /** Made up by the POS device; the server picks one when omitted. */
  orderId: z.string().uuid().optional(),
  /** The server picks the next number when omitted. */
  invoiceNo: z.number().optional(),
  tableNumber: z.string().optional(),
  items: z.array(
    z.object({
      id: z.string(),
      variantId: z.string(),
      qty: z.number(),
      price: z.string(),
      promotionSlotId: z.string().nullish(),
      reservation: z
        .array(
          z.object({
            showtimeId: z.string(),
            seatId: z.string(),
            price: z.number(),
            code: z.string().optional(),
          })
        )
        .optional(),
    })
  ),
  customer: z.number().optional(),
});

export const POST = withAuthApi<unknown, unknown>(
  async ({ db, req, body, userAuth }) => {
    const input = inputSchema.parse(body);
    const userId = userAuth.admin?.id ?? userAuth.customer?.id;

    const createOrder = async (trx: Knex) => {
      const orderService = new OrderService(trx);

      const { order, variantDiscountApplied, promotionApplied } =
        await orderService.create({
        ...input,
        createdBy: userAuth.admin! || {
          ...userAuth.customer!,
          currentWarehouseId: userAuth.customer?.warehouseId,
        },
        status: "DRAFT",
      });

      return {
        orderId: order.order_id,
        invoiceNo: order.invoice_no,
        variantDiscountApplied,
        promotionApplied,
      };
    };

    const tr = await runClientAction(
      db,
      req,
      "create-order",
      userId,
      createOrder,
      { picksInvoiceNo: input.invoiceNo === undefined },
    );

    return NextResponse.json(
      {
        success: true,
        result: tr.orderId,
        invoiceNo: tr.invoiceNo,
        variantDiscountApplied: tr.variantDiscountApplied,
        promotionApplied: tr.promotionApplied,
      },
      { status: 200 },
    );
  },
  ["ADMIN", "CUSTOMER"]
);

export const GET = getOrderList;
