import type { UpdateOrderItemStatusItemsInput } from "@/app/api/pos/order/[id]/update-item-status/update-order-item-status";
import {
  requestAutoInvoiceNumber,
  requestDeleteOrder,
  requestOrderPrintTime,
  useCreateOrder,
  useMutationCheckout,
  useMutationCreateOrderItem,
  useMutationDeleteOrderItem,
} from "@/app/hooks/use-query-order";
import {
  useMutationForceUpdateQtyByStatus,
  useMutationUpdateOrderItemStatusAPI,
} from "@/app/hooks/use-query-order-update-status-item";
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
import { ResponseType } from "@/lib/types";
import { Printing } from "@/classes/cinema/printing";
import { KitchenPrintItem } from "@/classes/order-status";
import { useAuthentication } from "contexts/authentication-context";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect } from "react";
import { toast } from "sonner";
import { PaymentProps } from "../../pos/types/post-types";
import { RestaurantaAction } from "../class/restaurant";
import {
  RestaurantOrder,
  RestaurantOrderItem,
  useRestaurant,
} from "../contexts/restaurant-context";
import { Customer } from "@/classes/customer";

// Kitchen tickets go to the printer by exactly one path:
// - this device's print-socket bridge is connected -> the request is sent with
//   `directPrint: true`, the server skips print_queue and returns the tickets
//   with a null id, and they are pushed here;
// - otherwise the server queues them in print_queue and the print server's
//   poller prints them.
// Pushing a ticket that is also in print_queue made it print twice whenever
// the poller picked the row up before it was removed, so tickets that have a
// queue id are never pushed here.
export function pushKitchenTicketsDirectToPrinter(
  items: KitchenPrintItem[] | undefined,
) {
  if (!items?.length) return;
  for (const item of items) {
    if (item.id !== null && item.id !== undefined) continue;
    try {
      new Printing().send(
        JSON.stringify({
          // The bridge treats top-level `content` as a list of independent
          // documents (one array entry printed as one job) - a kitchen
          // ticket is a single document, so it must be wrapped in a
          // one-element array, not spread as if each draw instruction
          // inside it were its own document.
          content: [item.content],
          printer_info: { ...(item.printer_info as object), type: "kitchen_ticket" },
          jobId:
            typeof crypto !== "undefined" && crypto.randomUUID
              ? crypto.randomUUID()
              : String(Date.now()),
        }),
      );
    } catch (err) {
      console.error("Failed to push kitchen ticket over the print-socket:", err);
    }
  }
}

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
    setPrintingOrder,
    setIsRequest,
    onRefetch,
    setUseSetting,
  } = useRestaurant();

  const current = state.activeTables.find(
    (f) => f.tables?.id === params.get("table"),
  );

  const { user } = useAuthentication();
  const { trigger: triggerCreateOrder } = useCreateOrder();
  const { trigger: triggerCreateOrderItem } = useMutationCreateOrderItem(
    current?.orders?.orderId || "",
  );
  const { trigger: triggerDeleteOrderItem } = useMutationDeleteOrderItem(
    current?.orders?.orderId || "",
  );
  const { trigger: triggerCheckout } = useMutationCheckout(
    current?.orders?.orderId || "",
  );
  const { trigger: triggerUpdateOrderItemStatus } =
    useMutationUpdateOrderItemStatusAPI(current?.orders?.orderId || "");
  const { trigger: triggerForceUpdateQtyByStatus } =
    useMutationForceUpdateQtyByStatus(current?.orders?.orderId || "");

  const { trigger: triggerDeleteTable } = useMutationDeleteTable();

  // Connect to this device's print-socket bridge early, so "send to kitchen"
  // can print directly (see pushKitchenTicketsDirectToPrinter).
  useEffect(() => {
    Printing.warmUp();
  }, []);

  const selectTable = useCallback(
    async (table: table_restaurant_tables) => {
      setIsRequest(true);
      const toStatus: "available" | "order_taken" | "cleaning" =
        table.status === "available"
          ? "order_taken"
          : table.status === "cleaning"
            ? "available"
            : table.status || "available";
      if (table.status !== toStatus) {
        const res = await requestUpdateTableStatus(table.id, toStatus);
        if (!res.success) {
          return toast.error("Failed to update table status");
        }
      }
      dispatch({
        type: "SELECT_TABLE",
        payload: {
          table,
          toStatus,
        },
      });
      setIsRequest(false);
    },
    [dispatch, setIsRequest],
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

  const selectProduct = useCallback(
    async (
      product: ProductVariantType & {
        quantity: number;
        notes?: OrderModifierType;
        modifiers?: ProductModifierType[];
      },
      table: table_restaurant_tables,
    ) => {
      console.log(product);
      setIsRequest(true);
      const activeTableIndex = state.activeTables.findIndex(
        (f) => f.tables?.id === table.id,
      );
      const id = generateId();

      // first create order
      if (!state.activeTables[activeTableIndex].orders?.invoiceNo) {
        const invoice = await requestAutoInvoiceNumber(1);
        if (user && invoice.success) {
          const create = (await triggerCreateOrder({
            customerId: state.posInfo?.posCustomerId || "",
            invoiceNo: Number(invoice.result?.at(0)),
            slotId: state.posInfo?.posSlotId || "",
            tableNumber: table.id || "",
            warehouseId: state.currentWarehouse?.id || "",
            items: [
              {
                id,
                qty: product.quantity,
                price: String(product.price ?? 0),
                discounts: [],
                discountAmount: "0",
                variantId: product.id,
              },
            ],
          })) as ResponseType<unknown>;

          if (create.error) {
            return toast.error(create.error);
          }

          if (create.success) {
            dispatch({
              type: "FIRST_ORDER",
              payload: {
                table,
                invoiceNo: String(Number(invoice.result?.[0])),
                orderId: String(create.result || ""),
                itemId: id,
                product,
              },
            });

            // Server auto-applies a product-variant menu discount on the line;
            // pull fresh order state so the cart shows it.
            if (
              (create as { variantDiscountApplied?: boolean })
                .variantDiscountApplied
            ) {
              onRefetch?.();
            }
          }
        }
      } else {
        // if order already exists, add product to order. resolveAddTarget picks
        // the line to increment, or returns null to start a new line (identical
        // variant, but the menu-discount cap is used up so the overflow unit
        // must sit on its own full-price line).
        const currentOrder = state.activeTables[activeTableIndex].orders;
        const targetId = RestaurantaAction.resolveAddTarget(
          currentOrder,
          product,
          state.orderDiscountRules,
        );
        const targetItem = targetId
          ? currentOrder.items.find((item) => item.orderDetailId === targetId)
          : undefined;

        // If we have a target line, bump its quantity
        if (targetItem) {
          const qtyPending =
            Number(
              targetItem.status?.find((f) => f.status === "pending")?.qty || 0,
            ) + 1;

          const res = await triggerForceUpdateQtyByStatus({
            orderDetailId: targetItem.orderDetailId || "",
            qty: qtyPending,
            status: "pending",
          });
          if (res.success) {
            dispatch({
              type: "SELECT_PRODUCT",
              payload: {
                product: {
                  ...product,
                  quantity: qtyPending,
                },
                table,
                id: targetItem.orderDetailId,
              },
            });
          } else {
            toast.error("Failed to update product quantity");
          }
        } else {
          // If product does not exist in order, add it
          const price = linePriceFor(
            product,
            state.activeTables[activeTableIndex].orders,
          );

          const res = await triggerCreateOrderItem({
            id,
            variantId: product.id,
            qty: product.quantity,
            price: String(price),
            discounts: [],
            discountAmount: "0",
          });
          if (res.success) {
            const productAfterExtraPrice = {
              ...product,
              price: price,
            };
            dispatch({
              type: "SELECT_PRODUCT",
              payload: {
                product: productAfterExtraPrice,
                table,
                id,
                // may be an overflow line for a variant already on the order
                forceNewLine: true,
              },
            });

            if (
              (res.result as { variantDiscountApplied?: boolean })
                ?.variantDiscountApplied
            ) {
              onRefetch?.();
            }
          } else {
            toast.error("Failed to add product to order");
          }
        }
      }
      setIsRequest(false);
    },
    [
      dispatch,
      state,
      user,
      triggerCreateOrder,
      triggerCreateOrderItem,
      triggerForceUpdateQtyByStatus,
      setIsRequest,
      onRefetch,
    ],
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

      setIsRequest(true);
      try {
        const activeTable = state.activeTables.find(
          (f) => f.tables?.id === table.id,
        );
        const order = activeTable?.orders;
        const items = toAdd.map((l) => ({
          id: generateId(),
          product: {
            ...l.product,
            quantity: l.quantity,
            modifiers: l.product.modifiers ?? [],
          },
          price: linePriceFor(l.product, order),
          promotionSlotId: l.slotId ?? null,
        }));

        if (!order?.invoiceNo) {
          // No order on the table yet: create it with every line at once.
          const invoice = await requestAutoInvoiceNumber(1);
          if (!user || !invoice.success) {
            toast.error("Failed to create order");
            return false;
          }
          const create = (await triggerCreateOrder({
            customerId: state.posInfo?.posCustomerId || "",
            invoiceNo: Number(invoice.result?.at(0)),
            slotId: state.posInfo?.posSlotId || "",
            tableNumber: table.id || "",
            warehouseId: state.currentWarehouse?.id || "",
            items: items.map((it) => ({
              id: it.id,
              qty: it.product.quantity,
              price: String(it.price),
              discounts: [],
              discountAmount: "0",
              variantId: it.product.id,
              promotionSlotId: it.promotionSlotId,
            })),
          })) as ResponseType<unknown>;
          if (!create.success) {
            toast.error(create.error || "Failed to create order");
            return false;
          }

          const [first, ...rest] = items;
          dispatch({
            type: "FIRST_ORDER",
            payload: {
              table,
              invoiceNo: String(Number(invoice.result?.[0])),
              orderId: String(create.result || ""),
              itemId: first.id,
              product: { ...first.product, price: first.price },
              promotionSlotId: first.promotionSlotId,
            },
          });
          for (const it of rest) {
            dispatch({
              type: "SELECT_PRODUCT",
              payload: {
                table,
                id: it.id,
                product: { ...it.product, price: it.price },
                forceNewLine: true,
                promotionSlotId: it.promotionSlotId,
              },
            });
          }
          if (
            (create as { variantDiscountApplied?: boolean })
              .variantDiscountApplied
          ) {
            onRefetch?.();
          }
          return true;
        }

        // Existing order: add the lines one after another (each call re-runs
        // the server's order-wide discount pass, so keep them sequential).
        let variantDiscountApplied = false;
        for (const it of items) {
          const res = await triggerCreateOrderItem({
            id: it.id,
            variantId: it.product.id,
            qty: it.product.quantity,
            price: String(it.price),
            discounts: [],
            discountAmount: "0",
            promotionSlotId: it.promotionSlotId,
          });
          if (!res.success) {
            toast.error("Failed to add product to order");
            return false;
          }
          variantDiscountApplied ||= !!(
            res.result as { variantDiscountApplied?: boolean }
          )?.variantDiscountApplied;
          dispatch({
            type: "SELECT_PRODUCT",
            payload: {
              table,
              id: it.id,
              product: { ...it.product, price: it.price },
              forceNewLine: true,
              promotionSlotId: it.promotionSlotId,
            },
          });
        }
        if (variantDiscountApplied) onRefetch?.();
        return true;
      } finally {
        setIsRequest(false);
      }
    },
    [
      dispatch,
      state,
      user,
      triggerCreateOrder,
      triggerCreateOrderItem,
      setIsRequest,
      onRefetch,
    ],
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
      try {
        const activeTableIndex = state.activeTables.findIndex((f) => {
          return f.tables?.id === table.id;
        });

        const existingItems = state.activeTables[
          activeTableIndex
        ].orders?.items.filter((item) => item.orderDetailId === orderDetailId);

        if (existingItems && existingItems.length === 1) {
          await triggerDeleteOrderItem({
            item_id: orderDetailId,
          });
        }

        dispatch({
          type: "REMOVE_PRODUCT",
          payload: {
            orderDetailId,
            table,
            status,
          },
        });
      } catch (error) {
        console.error("Error removing product:", error);
      } finally {
        setIsRequest(false);
      }
    },
    [dispatch, setIsRequest, state, triggerDeleteOrderItem],
  );

  /**
   * Delete every line of a promotion set from the order in one go (a set is
   * removed as a whole, never item by item). Returns true when all went.
   */
  const removePromotionSet = useCallback(
    async (
      orderDetailIds: string[],
      table: table_restaurant_tables,
    ): Promise<boolean> => {
      setIsRequest(true);
      try {
        for (const orderDetailId of orderDetailIds) {
          const res = await triggerDeleteOrderItem({ item_id: orderDetailId });
          if (!res?.success) {
            toast.error("Failed to delete promotion");
            onRefetch?.();
            return false;
          }
          dispatch({
            type: "REMOVE_PRODUCT",
            payload: { orderDetailId, table, status: "" },
          });
        }
        return true;
      } finally {
        setIsRequest(false);
      }
    },
    [dispatch, setIsRequest, triggerDeleteOrderItem, onRefetch],
  );

  const sendAllToKitchent = useCallback(
    async (table: table_restaurant_tables) => {
      setIsRequest(true);
      const currentOrder = state.activeTables.find(
        (f) => f.tables?.id === table.id,
      )?.orders;

      if (currentOrder) {
        const dataToUpdate: UpdateOrderItemStatusItemsInput = [];
        for (const item of currentOrder.items) {
          const havePending = item.status
            ?.filter((f) => f.qty > 0 && f.status === "pending")
            .reduce((a, b) => a + b.qty, 0);
          if (havePending) {
            dataToUpdate.push({
              fromStatus: "pending",
              toStatus: "cooking",
              orderDetailId: item.orderDetailId || "",
              qty: havePending,
            });
          }
        }
        const res = await triggerUpdateOrderItemStatus({
          items: dataToUpdate,
          directPrint: Printing.isReady(),
        });
        if (res.success) {
          for (const item of currentOrder.items) {
            const havePending = item.status
              ?.filter((f) => f.qty > 0 && f.status === "pending")
              .reduce((a, b) => a + b.qty, 0);
            if (havePending) {
              dispatch({
                type: "UPDATE_PRODUCT_QTY",
                payload: {
                  orderDetailId: item.orderDetailId || "",
                  quantity: item.status?.reduce((a, b) => a + b.qty, 0) || 0,
                  table: table,
                  status: "cooking",
                  quantityStatus: havePending,
                  statusMode: "convert",
                },
              });
            }
          }
          pushKitchenTicketsDirectToPrinter(res.kitchenPrintItems);
        } else {
          toast.error("Failed to send items to kitchen");
        }
      }

      setIsRequest(false);
    },
    [dispatch, setIsRequest, triggerUpdateOrderItemStatus, state],
  );

  const serverAllItems = useCallback(
    async (table: table_restaurant_tables) => {
      setIsRequest(true);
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
      setIsRequest(false);
    },
    [dispatch, setIsRequest, state, triggerUpdateOrderItemStatus],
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
    },
    [dispatch, setPrintingOrder, state, triggerCheckout, setUseSetting],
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
      setIsRequest(true);
      const deleteOrderRes = await requestDeleteOrder(
        orderId ? orderId : current?.orders?.orderId || "",
      );
      if (!deleteOrderRes.success) {
        setIsRequest(false);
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
      setIsRequest(false);
    },
    [
      dispatch,
      params,
      pathname,
      router,
      setIsRequest,
      onRefetch,
      current?.orders?.orderId,
    ],
  );

  const resetTableToAvailable = useCallback(
    async (table: table_restaurant_tables) => {
      setIsRequest(true);
      const res = await requestUpdateTableStatus(table.id, "available");
      if (res.success) {
        dispatch({
          type: "RESET_TABLE_TO_AVAILABLE",
          payload: { table },
        });
      } else {
        toast.error("Failed to reset table status");
      }
      setIsRequest(false);
    },
    [dispatch, setIsRequest],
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
