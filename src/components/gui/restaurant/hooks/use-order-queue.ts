import { orderQueue } from "@/lib/order-queue-client";
import type { UpdateOrderItemStatusItemsInput } from "@/app/api/pos/order/[id]/update-item-status/update-order-item-status";
import { useTranslations } from "next-intl";
import { useEffect, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { RestaurantAction } from "../class/restaurant-action-type";
import type { RestaurantState } from "../contexts/restaurant-context";

/** Re-render whenever the queue changes. */
export function useOrderQueueVersion() {
  return useSyncExternalStore(
    orderQueue.subscribe,
    orderQueue.getVersion,
    () => 0,
  );
}

function findOrder(state: RestaurantState, tableId: string) {
  return state.activeTables.find((a) => a.tables?.id === tableId)?.orders;
}

/** Skip a replayed update that the loaded order already contains. */
function isAlreadyApplied(state: RestaurantState, update: RestaurantAction) {
  if (update.type === "FIRST_ORDER") {
    return !!findOrder(state, update.payload.table.id)?.orderId;
  }
  if (update.type === "SELECT_PRODUCT" && update.payload.forceNewLine) {
    return !!findOrder(state, update.payload.table.id)?.items.some(
      (i) => i.orderDetailId === update.payload.id,
    );
  }
  return false;
}

/** Connects the device's order queue to the restaurant state. */
export function useOrderQueue({
  dispatch,
  getState,
  requestRefetch,
}: {
  dispatch: (action: RestaurantAction) => void;
  getState: () => RestaurantState;
  requestRefetch: () => void;
}) {
  const t = useTranslations("restaurant");
  const warehouseId = getState().currentWarehouse?.id;
  useOrderQueueVersion();

  // Changes still waiting from before a page reload, or from an earlier visit to
  // this page: put them back on top of the server's data.
  useEffect(() => {
    if (!warehouseId) return;
    let active = true;
    // Always the whole queue: the actions may have been loaded by an earlier run
    // of this effect. Replaying twice is harmless, updates set final values.
    const replayWaiting = () => {
      const waiting = orderQueue.all();
      for (const action of waiting) {
        for (const update of action.replay as RestaurantAction[]) {
          if (!isAlreadyApplied(getState(), update)) dispatch(update);
        }
      }
      if (waiting.length > 0) requestRefetch();
    };
    replayWaiting();
    void orderQueue.load(warehouseId).then(() => {
      if (active) replayWaiting();
    });
    return () => {
      active = false;
    };
  }, [warehouseId, dispatch, getState, requestRefetch]);

  useEffect(
    () =>
      orderQueue.listen({
        onSuccess(action, result) {
          if (action.kind === "create-order" && result.invoiceNo) {
            dispatch({
              type: "SET_INVOICE_NO",
              payload: {
                orderId: action.orderId,
                invoiceNo: Number(result.invoiceNo),
              },
            });
          }

          if (action.kind === "send-to-kitchen") {
            const table = getState().tables.find(
              (x) => x.id === action.tableId,
            );
            const { items } = action.body as {
              items: UpdateOrderItemStatusItemsInput;
            };
            for (const { orderDetailId, qty } of items) {
              const line = findOrder(getState(), action.tableId)?.items.find(
                (i) => i.orderDetailId === orderDetailId,
              );
              if (!table || !line) continue;
              dispatch({
                type: "UPDATE_PRODUCT_QTY",
                payload: {
                  orderDetailId,
                  table,
                  quantity: line.status?.reduce((a, b) => a + b.qty, 0) || 0,
                  status: "cooking",
                  quantityStatus: qty,
                  statusMode: "convert",
                },
              });
            }
          }

          // The server put a discount on the line; load its stored rows.
          const line = result.result as
            { variantDiscountApplied?: boolean } | undefined;
          if (result.variantDiscountApplied || line?.variantDiscountApplied) {
            requestRefetch();
          }
        },
        onReject(dropped, error) {
          toast.error(
            t("queue.rejected", {
              table: dropped[0].tableName,
              count: dropped.length,
              reason: error,
            }),
            { duration: 10000 },
          );
          requestRefetch();
        },
      }),
    [dispatch, getState, requestRefetch, t],
  );

  return {
    pending: orderQueue.count(),
    isSendingToKitchen: (tableId: string) =>
      orderQueue.has(tableId, "send-to-kitchen"),
  };
}
