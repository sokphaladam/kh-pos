/**
 * Device-side queue for restaurant order changes.
 *
 * The POS updates its cart first and puts the matching API call in here. Each
 * table is a lane: its actions are sent one by one, in order; tables don't wait
 * for each other. Actions are kept in a store (IndexedDB in the browser) until
 * the server has answered, and carry an id the server uses to apply each one at
 * most once (src/lib/server-functions/client-action.ts), so re-sending after a
 * lost reply is safe.
 *
 * This file has no browser or React code; see order-queue-client.ts.
 */

export type QueuedActionKind =
  | "table-status"
  | "create-order"
  | "add-item"
  | "set-qty"
  | "remove-item"
  | "send-to-kitchen";

export interface QueuedAction {
  id: string;
  /** Sending order; also survives a page reload. */
  seq: number;
  kind: QueuedActionKind;
  tableId: string;
  tableName: string;
  /** Empty for actions on the table itself. */
  orderId: string;
  warehouseId: string;
  method: "POST" | "PUT" | "DELETE";
  url: string;
  body: unknown;
  /** Order lines the action creates or changes. */
  lineIds: string[];
  /**
   * An action replaces a waiting one of its lane with the same key, e.g. five
   * taps on "+" send one final quantity. Only for actions that set a final
   * value.
   */
  mergeKey?: string;
  /** Cart updates to replay when the page was reloaded before it was sent. */
  replay: unknown[];
}

export type NewQueuedAction = Omit<QueuedAction, "id" | "seq">;

export interface SendResult {
  success?: boolean;
  error?: string;
  /** Temporary server trouble; keep the action. */
  retryable?: boolean;
  [key: string]: unknown;
}

export interface QueueStore {
  getAll(): Promise<QueuedAction[]>;
  put(action: QueuedAction): Promise<void>;
  delete(id: string): Promise<void>;
}

export interface QueueListener {
  onSuccess?(action: QueuedAction, result: SendResult): void;
  /** `dropped` starts with the refused action, then those that needed it. */
  onReject?(dropped: QueuedAction[], error: string): void;
}

/** saving = being sent; failed = no answer from the server, will retry. */
export type LaneStatus = "idle" | "saving" | "failed";

interface Lane {
  actions: QueuedAction[];
  sending: boolean;
  failures: number;
  timer?: ReturnType<typeof setTimeout>;
}

const RETRY_DELAYS = [1000, 2000, 5000, 10000, 15000];

export class NotSavedError extends Error {
  constructor() {
    super("Order changes are not saved yet");
    this.name = "NotSavedError";
  }
}

export class OrderQueue {
  private lanes = new Map<string, Lane>();
  private lastSeq = 0;
  private subscribers = new Set<() => void>();
  private listeners = new Set<QueueListener>();
  /** When a table / order was last changed on the server by this device. */
  private touchedAt = new Map<string, number>();
  private openWrites = new Map<string, number>();
  private version = 0;

  constructor(
    private options: {
      send: (action: QueuedAction) => Promise<SendResult>;
      store?: QueueStore;
      createId: () => string;
      retryDelays?: number[];
    },
  ) {}

  // ---- adding -------------------------------------------------------------

  enqueue(input: NewQueuedAction): QueuedAction {
    const action: QueuedAction = {
      ...input,
      id: this.options.createId(),
      seq: this.nextSeq(),
    };
    const lane = this.lane(action.tableId);
    const replaced = this.findReplaced(lane, action);
    if (replaced) this.drop(lane, [replaced]);

    lane.actions.push(action);
    this.persist((s) => s.put(action));
    this.changed();
    void this.run(action.tableId);
    return action;
  }

  /** Pick up actions left by a previous page. Returns the ones added. */
  async load(warehouseId: string): Promise<QueuedAction[]> {
    if (!this.options.store) return [];
    let saved: QueuedAction[] = [];
    try {
      saved = await this.options.store.getAll();
    } catch {
      return [];
    }
    const known = new Set(this.all().map((a) => a.id));
    const added = saved
      .filter((a) => a.warehouseId === warehouseId && !known.has(a.id))
      .sort((a, b) => a.seq - b.seq);
    for (const action of added) {
      this.lastSeq = Math.max(this.lastSeq, action.seq);
      const lane = this.lane(action.tableId);
      lane.actions.push(action);
      // Never move the action that is being sent.
      const head = lane.sending ? lane.actions.splice(0, 1) : [];
      lane.actions.sort((a, b) => a.seq - b.seq);
      lane.actions.unshift(...head);
    }
    if (added.length > 0) {
      this.changed();
      for (const id of new Set(added.map((a) => a.tableId))) void this.run(id);
    }
    return added;
  }

  // ---- reading ------------------------------------------------------------

  all(): QueuedAction[] {
    return [...this.lanes.values()]
      .flatMap((l) => l.actions)
      .sort((a, b) => a.seq - b.seq);
  }

  count(tableId?: string): number {
    if (tableId) return this.lanes.get(tableId)?.actions.length ?? 0;
    let n = 0;
    for (const lane of this.lanes.values()) n += lane.actions.length;
    return n;
  }

  has(tableId: string, kind: QueuedActionKind): boolean {
    return !!this.lanes.get(tableId)?.actions.some((a) => a.kind === kind);
  }

  status(tableId?: string): LaneStatus {
    const lanes = tableId
      ? [this.lanes.get(tableId)].filter((l): l is Lane => !!l)
      : [...this.lanes.values()];
    const busy = lanes.filter((l) => l.actions.length > 0);
    if (busy.some((l) => l.failures > 0)) return "failed";
    return busy.length > 0 ? "saving" : "idle";
  }

  subscribe = (fn: () => void) => {
    this.subscribers.add(fn);
    return () => {
      this.subscribers.delete(fn);
    };
  };

  /** Changes whenever anything in the queue does (useSyncExternalStore). */
  getVersion = () => this.version;

  listen(listener: QueueListener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  // ---- other requests on the same orders ------------------------------------

  /**
   * Resolve once every matching action is saved. Rejects with NotSavedError when
   * the server can't be reached or refuses one of them, so the caller doesn't go
   * on with an order (or an amount to pay) that isn't what the server has.
   */
  async waitUntilSaved(match: (action: QueuedAction) => boolean) {
    const waiting = () =>
      [...this.lanes.values()].filter((l) => l.actions.some(match));
    if (waiting().length === 0) return;

    let refused = false;
    const stopListening = this.listen({
      onReject: (dropped) => {
        if (dropped.some(match)) refused = true;
      },
    });
    try {
      this.retryNow();
      while (waiting().length > 0) {
        await new Promise<void>((resolve) => {
          const off = this.subscribe(() => {
            off();
            resolve();
          });
        });
        if (refused || waiting().some((l) => l.failures > 0)) {
          throw new NotSavedError();
        }
      }
    } finally {
      stopListening();
    }
  }

  /**
   * Note a change to a table or order made outside the queue. Call the returned
   * function when it is done.
   */
  beginWrite(key: string): () => void {
    this.openWrites.set(key, (this.openWrites.get(key) ?? 0) + 1);
    return () => {
      const n = (this.openWrites.get(key) ?? 1) - 1;
      if (n > 0) this.openWrites.set(key, n);
      else this.openWrites.delete(key);
      this.touchedAt.set(key, Date.now());
    };
  }

  /**
   * Whether this device changed the table (or its order) at or after `since`, or
   * is still doing so: data requested at `since` may be older than the cart.
   */
  changedSince(since: number, tableId: string, orderId?: string): boolean {
    if (this.count(tableId) > 0) return true;
    return [tableId, orderId, ALL_ORDERS].some(
      (key) =>
        !!key &&
        (this.openWrites.has(key) || (this.touchedAt.get(key) ?? 0) >= since),
    );
  }

  // ---- sending ------------------------------------------------------------

  retryNow() {
    for (const [id, lane] of this.lanes) {
      if (lane.actions.length === 0 || lane.sending) continue;
      clearTimeout(lane.timer);
      lane.failures = 0;
      void this.run(id);
    }
    this.changed();
  }

  private async run(tableId: string) {
    const lane = this.lane(tableId);
    // While `failures` > 0 the timer (or retryNow) decides when to go on.
    if (lane.sending || lane.failures > 0) return;

    while (lane.actions.length > 0) {
      const action = lane.actions[0];
      lane.sending = true;
      let result: SendResult | null = null;
      try {
        result = await this.options.send(action);
      } catch {
        result = null; // no answer: offline, timeout, proxy error page
      }
      lane.sending = false;

      if (!result || (!result.success && result.retryable)) {
        lane.failures++;
        const delays = this.options.retryDelays ?? RETRY_DELAYS;
        const delay = delays[Math.min(lane.failures, delays.length) - 1];
        clearTimeout(lane.timer);
        lane.timer = setTimeout(() => {
          // Keep the "failed" status until an attempt gets through.
          const failures = lane.failures;
          lane.failures = 0;
          void this.run(tableId);
          if (lane.sending) lane.failures = failures;
        }, delay);
        this.changed();
        return;
      }

      lane.failures = 0;
      const now = Date.now();
      this.touchedAt.set(action.tableId, now);
      if (action.orderId) this.touchedAt.set(action.orderId, now);

      if (result.success) {
        this.drop(lane, [action]);
        for (const l of this.listeners) l.onSuccess?.(action, result);
      } else {
        const dropped = [action, ...this.dependents(lane, action)];
        this.drop(lane, dropped);
        for (const l of this.listeners) {
          l.onReject?.(dropped, result.error || "Unknown error");
        }
      }
      this.changed();
    }
  }

  /**
   * The waiting action that `next` makes unnecessary. Never the one being sent,
   * and never across an action that depends on the value, such as sending the
   * line to the kitchen.
   */
  private findReplaced(lane: Lane, next: QueuedAction) {
    if (!next.mergeKey) return undefined;
    const firstWaiting = lane.sending ? 1 : 0;
    for (let i = lane.actions.length - 1; i >= firstWaiting; i--) {
      const action = lane.actions[i];
      if (action.mergeKey === next.mergeKey) return action;
      const independent =
        (action.kind === "set-qty" || action.kind === "add-item") &&
        !action.lineIds.some((id) => next.lineIds.includes(id));
      if (!independent) return undefined;
    }
    return undefined;
  }

  /** Waiting actions that make no sense once `refused` was turned down. */
  private dependents(lane: Lane, refused: QueuedAction): QueuedAction[] {
    const rest = lane.actions.filter((a) => a !== refused);
    if (refused.kind === "create-order") {
      return rest.filter((a) => a.orderId === refused.orderId);
    }
    if (refused.kind === "add-item") {
      return rest.filter((a) =>
        a.lineIds.some((id) => refused.lineIds.includes(id)),
      );
    }
    return [];
  }

  private drop(lane: Lane, actions: QueuedAction[]) {
    lane.actions = lane.actions.filter((a) => !actions.includes(a));
    for (const a of actions) this.persist((s) => s.delete(a.id));
  }

  // ---- helpers --------------------------------------------------------------

  private lane(tableId: string): Lane {
    let lane = this.lanes.get(tableId);
    if (!lane) {
      lane = { actions: [], sending: false, failures: 0 };
      this.lanes.set(tableId, lane);
    }
    return lane;
  }

  private nextSeq() {
    this.lastSeq = Math.max(this.lastSeq + 1, Date.now());
    return this.lastSeq;
  }

  private persist(run: (store: QueueStore) => Promise<void>) {
    // Private browsing / full disk: keep going from memory.
    if (this.options.store) run(this.options.store).catch(() => {});
  }

  private changed() {
    this.version++;
    for (const fn of [...this.subscribers]) fn();
  }
}

/** Key for changes that can touch any order, e.g. transferring a table. */
export const ALL_ORDERS = "*";
