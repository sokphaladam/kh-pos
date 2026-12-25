import { InfoResponse } from "@/app/api/pos/info/route";
import { table_with_order } from "@/app/hooks/use-query-table";
import { Order, OrderDetail } from "@/classes/order";
import { OrderModifierType } from "@/dataloader/order-modifier-loader";
import { Warehouse } from "@/dataloader/warehouse-loader";
import { table_restaurant_tables } from "@/generated/tables";
import { Category } from "@/lib/server-functions/category/create-category";
import { OrderDiscountRules } from "@/lib/order-discount-rules";
import { PromotionSetDefinition } from "@/lib/promotion-set";
import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { getTablesRequestedAt } from "@/app/hooks/use-query-table";
import { orderQueue } from "@/lib/order-queue-client";
import { useSearchParams } from "next/navigation";
import { useOrderQueue } from "../hooks/use-order-queue";
import { PaymentProps } from "../../pos/types/post-types";
import { RestaurantAction } from "../class/restaurant-action-type";
import { restaurantReducer } from "./restaurant-reducer";

export interface RestaurantOrderItem extends OrderDetail {
  notes?: OrderModifierType;
}

export interface RestaurantOrder extends Omit<Order, "payments"> {
  items: RestaurantOrderItem[];
  payments: PaymentProps[];
}

export interface RestaurantTable {
  tables?: table_restaurant_tables;
  orders?: RestaurantOrder;
}

export interface RestaurantState {
  tables: table_with_order[];
  activeTables: RestaurantTable[];
  loading?: boolean;
  categories: Category[];
  posInfo?: InfoResponse;
  currentWarehouse?: Warehouse;
  /**
   * The parsed ORDER_DISCOUNT_RULES setting. Used to keep the local cart math
   * (variant menu discount unit cap, including per product / category / variant
   * overrides) in step with the server. Undefined falls back to the default cap.
   */
  orderDiscountRules?: OrderDiscountRules;
  /**
   * Promotion sets running for this branch, fed to the shared engine
   * (src/lib/promotion-set.ts) so the cart shows the same promotion discount
   * the server charges. Undefined = not loaded; the server's rows are shown.
   */
  promotionSets?: PromotionSetDefinition[];
}

// Context
type RestaurantContextType =
  | {
      state: RestaurantState;
      /** The latest state, also right after a dispatch (before re-render). */
      getState: () => RestaurantState;
      dispatch: React.Dispatch<RestaurantAction>;
      loading: boolean;
      setLoading: (v: boolean) => void;
      printingOrder: string | null;
      setPrintingOrder: (v: string | null) => void;
      /** An action that must finish before the next one is running. */
      isRequest: boolean;
      /** Table data is being reloaded in the background; doesn't block taps. */
      isRefreshing: boolean;
      setIsRequest: (v: boolean) => void;
      onRefetch?: () => void;
      useSetting: boolean;
      setUseSetting: (v: boolean) => void;
    }
  | undefined;

const RestaurantContext = createContext<RestaurantContextType>(undefined);

// Provider
export function RestaurantProvider({
  children,
  initialState,
  onRefetch,
  processing,
}: {
  children: ReactNode;
  initialState: RestaurantState;
  onRefetch?: () => void;
  processing?: boolean;
}) {
  const [state, setState] = useState(initialState);
  // Actions are applied to the ref first, so two quick taps never both work on
  // the state from before the first one.
  const stateRef = useRef(state);
  const getState = useCallback(() => stateRef.current, []);
  const dispatch = useCallback((action: RestaurantAction) => {
    stateRef.current = restaurantReducer(stateRef.current, action);
    setState(stateRef.current);
  }, []);
  const [loading, setLoading] = useState(false);
  const [isRequest, setIsRequest] = useState(false);
  const [printingOrder, setPrintingOrder] = useState<string | null>(null);
  const [useSetting, setUseSetting] = useState(false);

  // Set when the screen may differ from the server: reload once all is saved.
  const [refetchNeeded, setRefetchNeeded] = useState(false);
  const requestRefetch = useCallback(() => setRefetchNeeded(true), []);
  const queue = useOrderQueue({ dispatch, getState, requestRefetch });

  const syncInitialState = useCallback(() => {
    const since = getTablesRequestedAt();
    const keepTableIds = initialState.tables
      .filter((t) => {
        const local = stateRef.current.activeTables.find(
          (a) => a.tables?.id === t.id,
        );
        return (
          orderQueue.changedSince(since, t.id, t.order?.orderId) ||
          orderQueue.changedSince(since, t.id, local?.orders?.orderId)
        );
      })
      .map((t) => t.id);
    if (keepTableIds.length > 0) setRefetchNeeded(true);
    dispatch({
      keepTableIds,
      type: "SYNC_STATE",
      payload: {
        tables: initialState.tables,
        activeTables: initialState.activeTables,
        categories: initialState.categories,
        posInfo: initialState.posInfo,
        currentWarehouse: initialState.currentWarehouse,
        promotionSets: initialState.promotionSets,
      },
    });
  }, [initialState, dispatch]);

  const idle = queue.pending === 0;
  useEffect(() => {
    if (!refetchNeeded || !idle || processing) return;
    const timer = setTimeout(() => {
      setRefetchNeeded(false);
      onRefetch?.();
    }, 1000);
    return () => clearTimeout(timer);
  }, [refetchNeeded, idle, processing, onRefetch]);

  // Opening the page shows cached tables until the first reload is in. Block
  // taps until then: quantities are saved as absolute numbers.
  const [synced, setSynced] = useState(!processing);

  // Track previous processing state to detect when request completes
  const prevProcessingRef = useRef(processing);

  // Sync external state changes (when useQueryTable request completes)
  useEffect(() => {
    const wasProcessing = prevProcessingRef.current;
    const isNowProcessing = processing;

    // Only sync when request completes (was processing, now not processing)
    if (wasProcessing && !isNowProcessing) {
      syncInitialState();
      setSynced(true);
    }

    // Update ref for next comparison
    prevProcessingRef.current = processing;
  }, [syncInitialState, processing]);

  // Quantities can't be edited while a send to kitchen is under way: it moves
  // them from pending to cooking on the server.
  const tableId = useSearchParams().get("table") ?? "";
  const sendingToKitchen = queue.isSendingToKitchen(tableId);
  const blocked = isRequest || !synced || sendingToKitchen;

  // Stable value so consumers only re-render when something they read changes
  const value = useMemo(
    () => ({
      state,
      getState,
      dispatch,
      loading,
      setLoading,
      printingOrder,
      setPrintingOrder,
      isRequest: blocked,
      isRefreshing: !!processing,
      setIsRequest,
      onRefetch,
      useSetting,
      setUseSetting,
    }),
    [
      state,
      getState,
      dispatch,
      loading,
      printingOrder,
      blocked,
      processing,
      onRefetch,
      useSetting,
    ],
  );

  return (
    <RestaurantContext.Provider value={value}>
      {children}
    </RestaurantContext.Provider>
  );
}

// Hook
export function useRestaurant() {
  const context = useContext(RestaurantContext);
  if (!context) {
    throw new Error("useRestaurant must be used within a RestaurantProvider");
  }
  return context;
}
