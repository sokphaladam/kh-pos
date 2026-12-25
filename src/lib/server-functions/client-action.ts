import type { table_client_action } from "@/generated/tables";
import { Formatter } from "@/lib/formatter";
import type { Knex } from "knex";
import type { NextRequest } from "next/server";

/** Header carrying the id a POS device gave to a queued action. */
export const CLIENT_ACTION_HEADER = "x-action-id";

const MAX_ATTEMPTS = 6;
const INVOICE_NO_KEY = "unique_warehouse_invoice_no";

type DbError = {
  errno?: number;
  code?: string;
  name?: string;
  message?: string;
};

const DUPLICATE_KEY = 1062;
const LOCK_WAIT_TIMEOUT = 1205;
const DEADLOCK = 1213;

const CONNECTION_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "PROTOCOL_CONNECTION_LOST",
  "ER_CON_COUNT_ERROR",
  "ER_SERVER_SHUTDOWN",
]);

/** Temporary database trouble: the same request may well succeed later. */
export function isTemporaryDbError(error: unknown): boolean {
  const e = error as DbError | null;
  return (
    e?.errno === DEADLOCK ||
    e?.errno === LOCK_WAIT_TIMEOUT ||
    e?.name === "KnexTimeoutError" ||
    (!!e?.code && CONNECTION_CODES.has(e.code))
  );
}

function shouldRunAgain(error: unknown, picksInvoiceNo: boolean): boolean {
  const e = error as DbError | null;
  return (
    e?.errno === DEADLOCK ||
    e?.errno === LOCK_WAIT_TIMEOUT ||
    // Another device took the invoice number we just picked: pick again.
    (picksInvoiceNo &&
      e?.errno === DUPLICATE_KEY &&
      !!e.message?.includes(INVOICE_NO_KEY))
  );
}

/**
 * Run a change in one transaction, at most once per action id.
 *
 * - The action id is claimed first, in the same transaction. A second request
 *   with that id waits for the first one, then gets its stored result.
 * - After a deadlock (MySQL rolls back the whole transaction) or an invoice
 *   number clash, everything is run again from the start.
 *
 * Requests without the header (retail POS, public menu) just get the
 * transaction and the retries.
 */
export async function runClientAction<T>(
  db: Knex,
  req: NextRequest,
  kind: string,
  userId: string | null | undefined,
  run: (trx: Knex.Transaction) => Promise<T>,
  /**
   * `picksInvoiceNo`: set when `run` picks the invoice number itself.
   *
   * `lockOrderId`: the order `run` changes. Changes to one order then run one
   * after another; without it, two devices adding items at the same time each
   * compute the total without seeing the other's line.
   */
  {
    picksInvoiceNo = false,
    lockOrderId,
  }: { picksInvoiceNo?: boolean; lockOrderId?: string } = {},
): Promise<T> {
  const actionId = req.headers.get(CLIENT_ACTION_HEADER);
  if (actionId && actionId.length > 50) throw new Error("Invalid action id");

  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction(async (trx) => {
        // Must come before any plain read: that read fixes what the transaction
        // can see (REPEATABLE READ), and it has to include the last change.
        const runLocked = async () => {
          if (lockOrderId) {
            await trx("customer_order")
              .where({ order_id: lockOrderId })
              .select("order_id")
              .forUpdate();
          }
          return run(trx);
        };
        if (!actionId) return runLocked();

        try {
          await trx<table_client_action>("client_action").insert({
            id: actionId,
            kind,
            created_at: Formatter.getNowDateTime(),
            created_by: userId ?? null,
          });
        } catch (error) {
          if ((error as DbError).errno !== DUPLICATE_KEY) throw error;
          const done = await trx<table_client_action>("client_action")
            .where({ id: actionId })
            .first();
          return JSON.parse(done?.result ?? "null") as T;
        }

        const result = await runLocked();
        await trx<table_client_action>("client_action")
          .where({ id: actionId })
          .update({ result: JSON.stringify(result ?? null) });
        return result;
      });
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS || !shouldRunAgain(error, picksInvoiceNo))
        throw error;
      await new Promise((resolve) =>
        setTimeout(resolve, 30 * attempt + Math.random() * 100),
      );
    }
  }
}
