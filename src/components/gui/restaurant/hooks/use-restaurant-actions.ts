import type { UpdateOrderItemStatusItemsInput } from "@/app/api/pos/order/[id]/update-item-status/update-order-item-status";
import {
  requestDeleteOrder,
  requestOrderPrintTime,
  useMutationCheckout,
} from "@/app/hooks/use-query-order";
import { useMutationUpdateOrderItemStatusAPI } from "@/app/hooks/use-query-order-update-status-item";
import {
  requestUpdateTableStatus,
  useMutationDeleteTable,
} from "@/app/hooks/use-query-table";
import { CustomerOrderDiscount } from "@/dataloader/discount-by-order-items-loader";
import { OrderModifierType } from "@/dataloader/order-modifier-loader";
import {
  ProductModifierItemType,
  ProductModifierType,
  ProductVariantType,
} from "@/dataloader/product-variant-loader";
import { table_restaurant_tables } from "@/generated/tables";
import { generateId } from "@/lib/generate-id";
import { isOffline } from "@/lib/network-status";
import type { NewQueuedAction } from "@/lib/order-queue";
import { orderQueue } from "@/lib/order-queue-client";
import { Printing } from "@/classes/cinema/printing";
import { useTranslations } from "next-intl";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect } from "react";
import { toast } from "sonner";
import { PaymentProps } from "../../pos/types/post-types";
import { RestaurantaAction } from "../class/restaurant";
import { RestaurantAction } from "../class/restaurant-action-type";
import {
  RestaurantOrder,
  RestaurantOrderItem,
  useRestaurant,
} from "../contexts/restaurant-context";
import { Customer } from "@/classes/customer";

/**
 * Unit price for a new order line: the variant price plus the delivery
 * surcharge for non-walk-in customers (category `markExtraFee`, else the
 * customer's `extraPrice`), unless the category is excluded from it.
 */
function linePriceFor(
  product: ProductVariantType,
  order: RestaurantOrder | undefined,
): number {
  const customerType = order?.customerLoader?.type || "general";
  const customerExtraPrice = Number(order?.customerLoader?.extraPrice || 0);
  const excludeFeeDelivery = product.basicProduct?.category?.excludeFeeDelivery;
  const markExtraFee = product.basicProduct?.category?.markExtraFee || 0;

  let price = product.price ?? 0;
  if (!excludeFeeDelivery && customerType !== "general") {
    price += markExtraFee > 0 ? markExtraFee : customerExtraPrice;
  }
  return price;
}

/** A line about to be added; `product.price` is the unit price to charge. */
interface NewOrderLine {
  id: string;
  product: ProductVariantType & {
    quantity: number;
    notes?: OrderModifierType;
    modifiers?: ProductModifierType[];
  };
  promotionSlotId?: string | null;
}

/** The line as the create-order and add-item APIs take it. */
function lineInput({ id, product, promotionSlotId }: NewOrderLine) {
  return {
    id,
    variantId: product.id,
    qty: product.quantity,
    price: String(product.price ?? 0),
    discounts: [],
    discountAmount: "0",
    promotionSlotId,
  };
}

function newLineUpdate(
  table: table_restaurant_tables,
  { id, product, promotionSlotId }: NewOrderLine,
): RestaurantAction {
  return {
    type: "SELECT_PRODUCT",
    // Always its own line, even when the variant is already on the order.
    payload: { table, id, product, promotionSlotId, forceNewLine: true },
  };
}

/** One line of a promotion set to add to the cart. */
export interface PromotionSetCartLine {
  product: ProductVariantType & { modifiers?: ProductModifierType[] };
  quantity: number;
  /**
   * The promotion slot (`promotion_set_item.id`) this line fills. Saved on the
   * order line so the engine keeps the cashier's full-price / free choice.
   */
  slotId?: string;
}

export function useRestaurantActions() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const {
    dispatch,
    state,
    getState,
    setPrintingOrder,
    setIsRequest,
    onRefetch,
    setUseSetting,
  } = useRestaurant();

  const current = state.activeTables.find(
    (f) => f.tables?.id === params.get("table"),
  );

  const t = useTranslations("restaurant");
  const { trigger: triggerCheckout } = useMutationCheckout(
    current?.orders?.orderId || "",
  );
  const { trigger: triggerUpdateOrderItemStatus } =
    useMutationUpdateOrderItemStatusAPI(current?.orders?.orderId || "");

  const { trigger: triggerDeleteTable } = useMutationDeleteTable();

  // Connect to this device's print-socket bridge early, so "send to kitchen"
  // can print directly (see pushKitchenTicketsDirectToPrinter).
  useEffect(() => {
    Printing.warmUp();
  }, []);

  /**
   * Run something that needs the server's answer. Blocks the buttons meanwhile
   * and tells the user when there is no connection.
   */
  const runOnline = useCallback(
    async (run: () => Promise<unknown>) => {
      setIsRequest(true);
      try {
        await run();
      } catch (error) {
        console.error(error);
        toast.error(t("queue.failed"));
      } finally {
        setIsRequest(false);
      }
    },
    [setIsRequest, t],
  );

  /** Queue an API call; the caller has already updated the cart. */
  const enqueue = useCallback(
    (
      table: table_restaurant_tables,
      action: Omit<NewQueuedAction, "tableId" | "tableName" | "warehouseId">,
    ) =>
      orderQueue.enqueue({
        ...action,
        tableId: table.id,
        tableName: table.table_name,
        warehouseId: state.currentWarehouse?.id || "",
      }),
    [state.currentWarehouse?.id],
  );

  /** Apply cart updates now and queue the API call that saves them. */
  const applyAndSave = useCallback(
    (
      table: table_restaurant_tables,
      updates: RestaurantAction[],
      action: Omit<
        NewQueuedAction,
        "tableId" | "tableName" | "warehouseId" | "replay"
      >,
    ) => {
      for (const update of updates) dispatch(update);
      enqueue(table, { ...action, replay: updates });
    },
    [dispatch, enqueue],
  );

  const getOrder = useCallback(
    (tableId: string) =>
      getState().activeTables.find((f) => f.tables?.id === tableId)?.orders,
    [getState],
  );

  const selectTable = useCallback(
    async (table: table_restaurant_tables) => {
      const toStatus: "available" | "order_taken" | "cleaning" =
        table.status === "available"
          ? "order_taken"
          : table.status === "cleaning"
            ? "available"
            : table.status || "available";
      const update: RestaurantAction = {
        type: "SELECT_TABLE",
        payload: { table, toStatus },
      };
      if (table.status === toStatus) return dispatch(update);

      applyAndSave(table, [update], {
        kind: "table-status",
        orderId: "",
        method: "PUT",
        url: `/api/table/${table.id}`,
        body: { status: toStatus },
        lineIds: [],
        mergeKey: "status",
      });
    },
    [dispatch, applyAndSave],
  );

  const createTable = useCallback(
    async (table: table_restaurant_tables) => {
      setIsRequest(true);
      dispatch({
        type: "CREATE_TABLE",
        payload: {
          table,
        },
      });
      setIsRequest(false);
    },
    [dispatch, setIsRequest],
  );

  const updateTable = useCallback(
    async (table: table_restaurant_tables) => {
      setIsRequest(true);
      dispatch({
        type: "UPDATE_TABLE",
        payload: {
          table,
        },
      });
      setIsRequest(false);
    },
    [dispatch, setIsRequest],
  );

  const removeTable = useCallback(
    async (table: table_restaurant_tables) => {
      setIsRequest(true);
      const res = await triggerDeleteTable({ id: table.id });
      if (!res.success) {
        toast.error("Failed to delete table");
        setIsRequest(false);
        return;
      }
      dispatch({
        type: "REMOVE_TABLE",
        payload: {
          table,
        },
      });
      setIsRequest(false);
    },
    [dispatch, setIsRequest, triggerDeleteTable],
  );

  /** Start the table's order with these lines. */
  const createOrder = useCallback(
    (table: table_restaurant_tables, lines: NewOrderLine[]) => {
      const orderId = generateId();
      const [first, ...rest] = lines;
      applyAndSave(
        table,
        [
          {
            type: "FIRST_ORDER",
            payload: {
              table,
              // Given by the server; set once the order is saved.
              invoiceNo: "0",
              orderId,
              itemId: first.id,
              product: first.product,
              promotionSlotId: first.promotionSlotId,
            },
          },
          ...rest.map((l) => newLineUpdate(table, l)),
        ],
        {
          kind: "create-order",
          orderId,
          method: "POST",
          url: "/api/pos/order",
          body: {
            orderId,
            customerId: state.posInfo?.posCustomerId || "",
            slotId: state.posInfo?.posSlotId || "",
            tableNumber: table.id || "",
            warehouseId: state.currentWarehouse?.id || "",
            items: lines.map(lineInput),
          },
          lineIds: lines.map((l) => l.id),
        },
      );
    },
    [applyAndSave, state.posInfo, state.currentWarehouse?.id],
  );

  const addLine = useCallback(
    (table: table_restaurant_tables, orderId: string, line: NewOrderLine) =>
      applyAndSave(table, [newLineUpdate(table, line)], {
        kind: "add-item",
        orderId,
        method: "POST",
        url: `/api/pos/order/${orderId}/add-item`,
        body: lineInput(line),
        lineIds: [line.id],
      }),
    [applyAndSave],
  );

  const selectProduct = useCallback(
    async (
      product: ProductVariantType & {
        quantity: number;
        notes?: OrderModifierType;
        modifiers?: ProductModifierType[];
      },
      table: table_restaurant_tables,
    ) => {
      const order = getOrder(table.id);

      if (!order?.orderId) {
        return createOrder(table, [{ id: generateId(), product }]);
      }

      // resolveAddTarget picks the line to increment, or returns null to start a
      // new line (identical variant, but the menu-discount cap is used up so the
      // overflow unit must sit on its own full-price line).
      const targetId = RestaurantaAction.resolveAddTarget(
        order,
        product,
        state.orderDiscountRules,
      );
      const target = targetId
        ? order.items.find((item) => item.orderDetailId === targetId)
        : undefined;

      if (!target) {
        return addLine(table, order.orderId, {
          id: generateId(),
          product: { ...product, price: linePriceFor(product, order) },
        });
      }

      const qty =
        Number(target.status?.find((f) => f.status === "pending")?.qty || 0) +
        1;
      applyAndSave(
        table,
        [
          {
            type: "SELECT_PRODUCT",
            payload: {
              product: { ...product, quantity: qty },
              table,
              id: target.orderDetailId,
            },
          },
        ],
        {
          kind: "set-qty",
          orderId: order.orderId,
          method: "PUT",
          url: `/api/pos/order/${order.orderId}/update-item-status`,
          body: {
            orderDetailId: target.orderDetailId,
            qty,
            status: "pending",
          },
          lineIds: [target.orderDetailId],
          mergeKey: `qty:${target.orderDetailId}:pending`,
        },
      );
    },
    [getOrder, createOrder, addLine, applyAndSave, state.orderDiscountRules],
  );

  /**
   * Add every line of a promotion set to the table's order in one go. Each
   * line goes on its own order line; the promotion-set engine (server and the
   * local cart mirror) then prices the set. Returns true when all lines were
   * added.
   */
  const selectPromotionSet = useCallback(
    async (
      lines: PromotionSetCartLine[],
      table: table_restaurant_tables,
    ): Promise<boolean> => {
      const toAdd = lines.filter((l) => l.quantity > 0);
      if (toAdd.length === 0) return false;

      const order = getOrder(table.id);
      const newLines: NewOrderLine[] = toAdd.map((l) => ({
        id: generateId(),
        product: {
          ...l.product,
          quantity: l.quantity,
          modifiers: l.product.modifiers ?? [],
          price: linePriceFor(l.product, order),
        },
        promotionSlotId: l.slotId ?? null,
      }));

      if (!order?.orderId) {
        createOrder(table, newLines);
      } else {
        for (const line of newLines) addLine(table, order.orderId, line);
      }
      return true;
    },
    [getOrder, createOrder, addLine],
  );

  const updateProductQty = useCallback(
    async (
      orderDetailId: string,
      quantity: number,
      table: table_restaurant_tables,
      status: "pending" | "cooking" | "served",
      quantityStatus: number,
      statusMode: "convert" | "force",
    ) => {
      try {
        setIsRequest(true);
        dispatch({
          type: "UPDATE_PRODUCT_QTY",
          payload: {
            orderDetailId,
            quantity,
            table,
            status,
            quantityStatus,
            statusMode,
          },
        });
      } catch (error) {
        console.error("Error updating product quantity:", error);
      } finally {
        setIsRequest(false);
      }
    },
    [dispatch, setIsRequest],
  );

  const removeProduct = useCallback(
    async (
      orderDetailId: string,
      table: table_restaurant_tables,
      status: string,
    ) => {
      const orderId = getOrder(table.id)?.orderId;
      if (!orderId) return;
      applyAndSave(
        table,
        [{ type: "REMOVE_PRODUCT", payload: { orderDetailId, table, status } }],
        {
          kind: "remove-item",
          orderId,
          method: "DELETE",
          url: `/api/pos/order/${orderId}/remove-item`,
          body: { item_id: orderDetailId },
          lineIds: [orderDetailId],
        },
      );
    },
    [applyAndSave, getOrder],
  );

  /**
   * Delete every line of a promotion set from the order in one go (a set is
   * removed as a whole, never item by item).
   */
  const removePromotionSet = useCallback(
    async (
      orderDetailIds: string[],
      table: table_restaurant_tables,
    ): Promise<boolean> => {
      for (const id of orderDetailIds) await removeProduct(id, table, "");
      return true;
    },
    [removeProduct],
  );

  /**
   * Queued behind the table's other changes. The cart only shows the items as
   * cooking once the server has confirmed (see useOrderQueue), and the tickets
   * are printed by order-queue-client.
   */
  const sendAllToKitchent = useCallback(
    async (table: table_restaurant_tables) => {
      const order = getOrder(table.id);
      if (!order?.orderId || orderQueue.has(table.id, "send-to-kitchen")) {
        return;
      }
      if (isOffline()) {
        toast.error(t("queue.kitchenOffline"));
        return;
      }
      const items: UpdateOrderItemStatusItemsInput = order.items.flatMap(
        (item) => {
          const qty = (item.status ?? [])
            .filter((f) => f.qty > 0 && f.status === "pending")
            .reduce((a, b) => a + b.qty, 0);
          return qty > 0
            ? [
                {
                  fromStatus: "pending" as const,
                  toStatus: "cooking" as const,
                  orderDetailId: item.orderDetailId,
                  qty,
                },
              ]
            : [];
        },
      );
      if (items.length === 0) return;

      enqueue(table, {
        kind: "send-to-kitchen",
        orderId: order.orderId,
        method: "POST",
        url: `/api/pos/order/${order.orderId}/update-item-status`,
        body: { items, directPrint: Printing.isReady() },
        lineIds: items.map((i) => i.orderDetailId),
        replay: [],
      });
    },
    [enqueue, getOrder, t],
  );

  const serverAllItems = useCallback(
    async (table: table_restaurant_tables) => {
      await runOnline(async () => {
        const currentOrder = state.activeTables.find(
          (f) => f.tables?.id === table.id,
        )?.orders;
        if (currentOrder) {
          const dataToUpdate: UpdateOrderItemStatusItemsInput = [];
          for (const item of currentOrder.items) {
            const haveCooking = item.status
              ?.filter((f) => f.qty > 0 && f.status === "cooking")
              .reduce((a, b) => a + b.qty, 0);
            if (haveCooking) {
              dataToUpdate.push({
                fromStatus: "cooking",
                toStatus: "served",
                orderDetailId: item.orderDetailId || "",
                qty: haveCooking,
              });
            }
          }
          const res = await triggerUpdateOrderItemStatus(dataToUpdate);
          if (res.success) {
            for (const item of currentOrder.items) {
              const haveCooking = item.status
                ?.filter((f) => f.qty > 0 && f.status === "cooking")
                .reduce((a, b) => a + b.qty, 0);
              if (haveCooking) {
                dispatch({
                  type: "UPDATE_PRODUCT_QTY",
                  payload: {
                    orderDetailId: item.orderDetailId || "",
                    quantity: item.status?.reduce((a, b) => a + b.qty, 0) || 0,
                    table: table,
                    status: "served",
                    quantityStatus: haveCooking,
                    statusMode: "convert",
                  },
                });
              }
            }
          } else {
            toast.error("Failed to serve items");
          }
        }
      });
    },
    [dispatch, runOnline, state, triggerUpdateOrderItemStatus],
  );

  const completedProduct = useCallback(
    async (
      table: table_restaurant_tables,
      orderDetailId: string,
      qtyToServed: number,
    ) => {
      setIsRequest(true);

      dispatch({
        type: "COMPLETED_PRODUCT",
        payload: {
          table,
          orderDetailId,
          qtyToServed,
        },
      });
      setIsRequest(false);
    },
    [dispatch, setIsRequest],
  );

  const setDiscount = useCallback(
    (
      table: table_restaurant_tables,
      orderDetailId: string,
      discount: CustomerOrderDiscount[],
    ) => {
      dispatch({
        type: "SET_DISCOUNT",
        payload: {
          table,
          orderDetailId,
          discount,
        },
      });
    },
    [dispatch],
  );

  const checkout = useCallback(
    async (table: table_restaurant_tables, payments: PaymentProps[]) => {
      const activeTableIndex = state.activeTables.findIndex(
        (f) => f.tables?.id === table.id,
      );
      const id = state.activeTables[activeTableIndex].orders?.orderId || "";
      const data = {
        slotId: state.posInfo?.posSlotId || "",
        payments: payments.map((x) => {
          return {
            amount: Number(x.amount),
            paymentMethod: x.paymentMethod,
            currency: x.currency,
            amountUsd: Number(x.amountUsd),
            exchangeRate: Number(x.exchangeRate),
            used: Number(x.used),
          };
        }),
      };

      await runOnline(async () => {
        const checkout = await triggerCheckout(data);
        if (checkout.success) {
          dispatch({
            type: "CHECKOUT",
            payload: {
              table,
              payments,
            },
          });
          setTimeout(() => {
            setUseSetting(true);
            setPrintingOrder(id);
          }, 500);
        } else {
          toast.error("Failed to checkout order");
        }
      });
    },
    [dispatch, setPrintingOrder, state, triggerCheckout, runOnline, setUseSetting],
  );

  const addModifier = useCallback(
    (
      table: table_restaurant_tables,
      orderDetailId: string,
      modifierItem: ProductModifierItemType,
    ) => {
      setIsRequest(true);
      dispatch({
        type: "ADD_MODIFIER",
        payload: {
          table,
          orderDetailId,
          modifierItem,
        },
      });
      setIsRequest(false);
    },
    [dispatch, setIsRequest],
  );

  const removeModifier = useCallback(
    (
      table: table_restaurant_tables,
      orderDetailId: string,
      modifierItemId: string,
    ) => {
      setIsRequest(true);
      dispatch({
        type: "REMOVE_MODIFIER",
        payload: {
          table,
          orderDetailId,
          modifierItemId,
        },
      });
      setIsRequest(false);
    },
    [dispatch, setIsRequest],
  );

  const updateNotes = useCallback(
    (
      table: table_restaurant_tables,
      orderDetailId: string,
      notes: OrderModifierType,
    ) => {
      setIsRequest(true);
      dispatch({
        type: "SET_NOTES",
        payload: {
          table,
          orderDetailId,
          notes,
        },
      });
      setIsRequest(false);
    },
    [dispatch, setIsRequest],
  );

  const onRemoveOrder = useCallback(
    async (table: table_restaurant_tables, orderId?: string) => {
      await runOnline(async () => {
        const deleteOrderRes = await requestDeleteOrder(
          orderId ? orderId : current?.orders?.orderId || "",
        );
        if (!deleteOrderRes.success) {
          return;
        }
        const res = await requestUpdateTableStatus(table.id, "available");
        if (res.success) {
          dispatch({
            type: "REMOVE_ORDER",
            payload: { table },
          });
          const param = new URLSearchParams(params.toString());
          param.delete("table");
          router.push(`${pathname}?${param.toString()}`);
          onRefetch?.();
        }
      });
    },
    [
      dispatch,
      params,
      pathname,
      router,
      runOnline,
      onRefetch,
      current?.orders?.orderId,
    ],
  );

  const resetTableToAvailable = useCallback(
    async (table: table_restaurant_tables) => {
      await runOnline(async () => {
        const res = await requestUpdateTableStatus(table.id, "available");
        if (res.success) {
          dispatch({
            type: "RESET_TABLE_TO_AVAILABLE",
            payload: { table },
          });
        } else {
          toast.error("Failed to reset table status");
        }
      });
    },
    [dispatch, runOnline],
  );

  const transferTable = useCallback(
    (
      sourceTable: table_restaurant_tables,
      destinationTable: table_restaurant_tables,
      orderId: string,
      orderItems: RestaurantOrderItem[],
      originalOrder: RestaurantOrder,
    ) => {
      setIsRequest(true);

      dispatch({
        type: "TRANSFER_TABLE",
        payload: {
          table: sourceTable,
          destinationTable,
          orderId,
          orderItems,
          originalOrder,
        },
      });
      setIsRequest(false);
      // The server freezes transferred/merged discounts as fixed amounts; the
      // optimistic reducer can't reproduce that, so pull fresh order state.
      onRefetch?.();
    },
    [dispatch, setIsRequest, onRefetch],
  );

  const setCustomerCount = useCallback(
    (table: table_restaurant_tables, count: number) => {
      setIsRequest(true);
      dispatch({
        type: "SET_CUSTOMER",
        payload: {
          table,
          count,
        },
      });
      setIsRequest(false);
    },
    [dispatch, setIsRequest],
  );

  const setOrderPrintTime = useCallback(
    async (table?: table_restaurant_tables) => {
      setIsRequest(true);
      return await requestOrderPrintTime(current?.orders?.orderId || "")
        .catch(() => {
          toast.error("Failed to update order print time");
        })
        .finally(() => {
          if (table) {
            dispatch({
              type: "SET_ORDER_PRINT_TIME",
              payload: {
                table,
              },
            });
          }
          setIsRequest(false);
        });
    },
    [setIsRequest, current, dispatch],
  );

  const setFoodDelivery = useCallback(
    async (
      table: table_restaurant_tables,
      deliveryCode: string,
      servedType: string,
      customer?: Customer,
    ) => {
      setIsRequest(true);
      dispatch({
        type: "SET_FOOD_DELIVERY",
        payload: {
          table,
          deliveryCode,
          servedType,
          customer,
        },
      });
      setIsRequest(false);
    },
    [setIsRequest, dispatch],
  );

  return {
    selectTable,
    selectProduct,
    selectPromotionSet,
    removePromotionSet,
    updateProductQty,
    removeProduct,
    sendAllToKitchent,
    serverAllItems,
    completedProduct,
    setDiscount,
    checkout,
    addModifier,
    removeModifier,
    updateNotes,
    onRemoveOrder,
    createTable,
    updateTable,
    removeTable,
    resetTableToAvailable,
    transferTable,
    setCustomerCount,
    setOrderPrintTime,
    setFoodDelivery,
  };
}
