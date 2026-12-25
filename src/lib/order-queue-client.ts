import type { UpdateOrderItemStatusResponse } from "@/app/api/pos/order/[id]/update-item-status/update-order-item-status";
import { requestDatabase } from "./api";
import { generateId } from "./generate-id";
import {
  ALL_ORDERS,
  OrderQueue,
  type QueuedAction,
  type QueueStore,
  type SendResult,
} from "./order-queue";

// Weak Wi-Fi often leaves a request hanging instead of failing it.
const SEND_TIMEOUT = 20000;

const DB_NAME = "lpos-order-queue";
const STORE_NAME = "actions";

function createIndexedDbStore(): QueueStore {
  let opening: Promise<IDBDatabase> | null = null;
  const open = () =>
    (opening ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () =>
        req.result.createObjectStore(STORE_NAME, { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
  const run = async <T>(
    mode: IDBTransactionMode,
    fn: (store: IDBObjectStore) => IDBRequest,
  ): Promise<T> => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, mode);
      const req = fn(tx.objectStore(STORE_NAME));
      tx.oncomplete = () => resolve(req.result as T);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };
  return {
    getAll: () => run<QueuedAction[]>("readonly", (s) => s.getAll()),
    put: (action) => run<void>("readwrite", (s) => s.put(action)),
    delete: (id) => run<void>("readwrite", (s) => s.delete(id)),
  };
}

const isBrowser = typeof window !== "undefined";

async function send(action: QueuedAction): Promise<SendResult> {
  const result = await requestDatabase<SendResult>(
    action.url,
    action.method,
    action.body,
    "ADMIN",
    { actionId: action.id, timeout: SEND_TIMEOUT },
  );
  // Logged out meanwhile: keep the action, it is sent after the next login.
  if (result.error === "Unauthorized") return { ...result, retryable: true };
  return result;
}

export const orderQueue = new OrderQueue({
  send,
  createId: generateId,
  store:
    isBrowser && typeof indexedDB !== "undefined"
      ? createIndexedDbStore()
      : undefined,
});

if (isBrowser) {
  window.addEventListener("online", () => orderQueue.retryNow());
  window.addEventListener("beforeunload", (e) => {
    if (orderQueue.count() > 0) e.preventDefault();
  });
  // Here and not in the restaurant page, so tickets still print when the user
  // has moved to another page before the server answered.
  orderQueue.listen({
    onSuccess(action, result) {
      if (action.kind !== "send-to-kitchen") return;
      const { kitchenPrintItems } =
        result as unknown as UpdateOrderItemStatusResponse;
      if (!kitchenPrintItems?.length) return;
      void import("./kitchen-ticket-print").then((m) =>
        m.pushKitchenTicketsDirectToPrinter(kitchenPrintItems),
      );
    },
  });
}

/**
 * Called for every normal API request. Requests about an order (discounts,
 * checkout, transfer, ...) wait for that order's queued changes first, and
 * changes are noted so a table refresh that started earlier can't undo them on
 * screen. Returns a function to call when the request is done.
 */
export async function beforeOrderRequest(
  url: string,
  method: string,
): Promise<(() => void) | undefined> {
  if (!isBrowser) return;
  const path = url.split("?")[0];
  const isWrite = method !== "GET";

  const orderId = path.match(/^\/api\/pos\/order\/([^/]+)/)?.[1];
  if (orderId) {
    await orderQueue.waitUntilSaved((a) => a.orderId === orderId);
    return isWrite ? orderQueue.beginWrite(orderId) : undefined;
  }
  if (!isWrite) return;

  // Transfer, delete table, resend an item to the kitchen: the url doesn't say
  // which table.
  if (["/api/transfer-table", "/api/table", "/api/print-queue"].includes(path)) {
    await orderQueue.waitUntilSaved(() => true);
    return orderQueue.beginWrite(ALL_ORDERS);
  }
  const tableId = path.match(/^\/api\/table\/([^/]+)$/)?.[1];
  if (tableId && tableId !== "layout") {
    await orderQueue.waitUntilSaved((a) => a.tableId === tableId);
    return orderQueue.beginWrite(tableId);
  }
}
