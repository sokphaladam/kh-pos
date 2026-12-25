import { Printing } from "@/classes/cinema/printing";
import type { KitchenPrintItem } from "@/classes/order-status";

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
          printer_info: {
            ...(item.printer_info as object),
            type: "kitchen_ticket",
          },
          jobId:
            typeof crypto !== "undefined" && crypto.randomUUID
              ? crypto.randomUUID()
              : String(Date.now()),
        }),
      );
    } catch (err) {
      console.error(
        "Failed to push kitchen ticket over the print-socket:",
        err,
      );
    }
  }
}
