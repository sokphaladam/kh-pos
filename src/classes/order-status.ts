import { OrderItemStatusType } from "@/dataloader/order-status-item.loader";
import {
  table_customer_order_detail,
  table_order_item_status,
} from "@/generated/tables";
import { Formatter } from "@/lib/formatter";
import { UserInfo } from "@/lib/server-functions/get-auth-from-token";
import { Knex } from "knex";
import {
  getOrderDetail,
  OrderService,
  recalculateCustomerOrder,
  updateOrderDetail,
} from "./order";
import { PrintToKitchenService } from "./print-to-kitchen";

// A kitchen ticket returned to the client. `id` is the print_queue row id when
// the ticket was queued for the print server's poller, or null when the client
// asked to print it itself over its print-socket bridge (`directPrint`); only
// those null-id tickets may be pushed directly, otherwise both paths print it.
export interface KitchenPrintItem {
  id: number | string | null;
  content: unknown;
  printer_info: unknown;
}

export interface OrderItemStatusMove {
  orderDetailId: string;
  qty: number;
  fromStatus: "pending" | "cooking";
  toStatus: "cooking" | "served";
}

export class OrderStatusService {
  constructor(
    protected tx: Knex,
    protected user: UserInfo,
  ) {}

  async forceUpdateOrderItemStatusQty(input: OrderItemStatusType) {
    await this.tx.transaction(async (trx) => {
      await trx("order_item_status")
        .insert({
          order_item_id: input.orderItemId,
          status: input.status,
          qty: input.qty,
          created_at: Formatter.getNowDateTime(),
          created_by: this.user.id,
        })
        .onConflict(["order_item_id", "status"])
        .merge({
          qty: input.qty,
          created_at: Formatter.getNowDateTime(),
          created_by: this.user.id,
        });

      return updateOrderItemQty(input.orderItemId, trx);
    });
  }

  /**
   * Move quantities of an order's lines to their next status ("send to
   * kitchen", "serve") in one transaction: either every line moves or none.
   * Returns the kitchen tickets of the lines that went to "cooking".
   *
   * The order is re-priced once for the whole batch. Moving a status doesn't
   * change a price by itself, but add-item skips the order-wide pass when the
   * branch has no promotion set (see refreshOrderPromotions), so this is where
   * new lines get the order-level and member discounts.
   */
  async moveOrderItemsStatus(
    orderId: string,
    moves: OrderItemStatusMove[],
    directPrint = false,
    _retries = 3,
  ): Promise<KitchenPrintItem[]> {
    for (const { fromStatus, toStatus } of moves) {
      if (fromStatus === toStatus)
        throw new Error("Cannot change to the same status");
      if (fromStatus === "pending" && toStatus === "served")
        throw new Error("Cannot change directly from pending to served");
    }

    try {
      return await this.tx.transaction((trx) =>
        this.moveInTransaction(trx, orderId, moves, directPrint),
      );
    } catch (err) {
      // MySQL deadlock: everything was rolled back, so the batch can be re-run
      // (by the caller when it owns the transaction).
      if (
        _retries > 0 &&
        !this.tx.isTransaction &&
        (err as { errno?: number })?.errno === 1213
      ) {
        await new Promise((resolve) =>
          setTimeout(resolve, 50 + Math.random() * 100),
        );
        return this.moveOrderItemsStatus(
          orderId,
          moves,
          directPrint,
          _retries - 1,
        );
      }
      throw err;
    }
  }

  private async moveInTransaction(
    trx: Knex,
    orderId: string,
    moves: OrderItemStatusMove[],
    directPrint: boolean,
  ): Promise<KitchenPrintItem[]> {
    const itemIds = [...new Set(moves.map((m) => m.orderDetailId))];

    // Lock the status rows first, so two devices sending the same order can't
    // both move (and print) the same quantity.
    const statusRows: table_order_item_status[] = await trx
      .table<table_order_item_status>("order_item_status")
      .whereIn("order_item_id", itemIds)
      .forUpdate();
    const orderItems: table_customer_order_detail[] = await trx
      .table<table_customer_order_detail>("customer_order_detail")
      .where({ order_id: orderId })
      .whereIn("order_detail_id", itemIds);
    const itemById = new Map(orderItems.map((i) => [i.order_detail_id, i]));

    const keyOf = (itemId: string, status: string) => `${itemId}|${status}`;
    const qtyByKey = new Map(
      statusRows.map((r) => [
        keyOf(r.order_item_id, r.status),
        Number(r.qty || 0),
      ]),
    );

    const now = Formatter.getNowDateTime();
    const changed = new Map<string, table_order_item_status>();
    const setQty = (
      itemId: string,
      status: table_order_item_status["status"],
      qty: number,
    ) => {
      const key = keyOf(itemId, status);
      qtyByKey.set(key, qty);
      changed.set(key, {
        order_item_id: itemId,
        status,
        qty,
        created_at: now,
        created_by: this.user.id,
      });
    };

    for (const { orderDetailId, fromStatus, toStatus, qty } of moves) {
      if (!itemById.has(orderDetailId)) throw new Error("Order item not found");
      const available = qtyByKey.get(keyOf(orderDetailId, fromStatus)) ?? 0;
      if (available < qty) {
        throw new Error(
          `The order item is not in ${fromStatus} status or insufficient quantity`,
        );
      }
      setQty(orderDetailId, fromStatus, available - qty);
      setQty(
        orderDetailId,
        toStatus,
        (qtyByKey.get(keyOf(orderDetailId, toStatus)) ?? 0) + qty,
      );
    }

    await trx("order_item_status")
      .insert([...changed.values()])
      .onConflict(["order_item_id", "status"])
      .merge(["qty", "created_at", "created_by"]);

    // The line qty is the sum of its statuses; a move keeps that sum, so this
    // only writes when the two had drifted apart.
    for (const item of orderItems) {
      let total = 0;
      for (const [key, qty] of qtyByKey) {
        if (key.startsWith(`${item.order_detail_id}|`)) total += qty;
      }
      if (Number(item.qty || 0) !== total) {
        await updateOrderDetail(item.order_detail_id, { qty: total }, trx);
        item.qty = total;
      }
    }

    await recalculateCustomerOrder({ ...orderItems[0] }, trx);

    const toKitchen = moves.filter(
      (m) => m.fromStatus === "pending" && m.toStatus === "cooking",
    );
    if (toKitchen.length === 0) return [];

    const printService = new PrintToKitchenService(trx, this.user);
    await printService.preloadVariants(
      toKitchen
        .map((m) => itemById.get(m.orderDetailId)?.variant_id)
        .filter((id): id is string => !!id),
    );

    const tickets: KitchenPrintItem[] = [];
    for (const { orderDetailId, qty } of toKitchen) {
      const printed = await printService.printOrderToKitchen(
        orderDetailId,
        qty,
        false,
        directPrint,
        itemById.get(orderDetailId),
      );
      if (printed) {
        tickets.push({
          id: printed.queueId,
          content: printed.content,
          printer_info: printed.printerInfo,
        });
      }
    }
    return tickets;
  }
}

async function updateOrderItemQty(orderItemId: string, tx: Knex) {
  const orderItem = await getOrderDetail(orderItemId, tx);
  if (!orderItem) throw new Error("Order item not found");

  const allOrderStatus: table_order_item_status[] = await tx
    .table<table_order_item_status>("order_item_status")
    .where("order_item_id", orderItemId);

  const totalQty = allOrderStatus.reduce(
    (acc, item) => acc + Number(item.qty || 0),
    0,
  );

  if (totalQty > 0) {
    await updateOrderDetail(orderItemId, { qty: totalQty }, tx);
  } else {
    await new OrderService(tx).deleteOrderItem(
      orderItem.order_id!,
      orderItemId,
    );
  }

  await recalculateCustomerOrder({ ...orderItem, qty: totalQty }, tx);
  return true;
}
