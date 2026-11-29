"use client";

import { createDialog } from "@/components/create-dialog";
import { Button } from "@/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import { RestaurantOrderItem } from "../contexts/restaurant-context";

export interface UnservedLine {
  orderDetailId: string;
  title: string;
  pending: number;
  cooking: number;
}

/**
 * Lines of an order with units not yet marked as served: still pending (not
 * sent to the kitchen) or cooking. Empty when everything has been served.
 */
export function getUnservedLines(items: RestaurantOrderItem[]): UnservedLine[] {
  return items
    .map((item) => {
      const qtyOf = (status: string) =>
        (item.status ?? [])
          .filter((s) => s.status === status)
          .reduce((acc, s) => acc + Number(s.qty || 0), 0);
      return {
        orderDetailId: item.orderDetailId,
        title: item.title,
        pending: qtyOf("pending"),
        cooking: qtyOf("cooking"),
      };
    })
    .filter((line) => line.pending + line.cooking > 0);
}

/**
 * Warns the cashier that some items are not served yet before printing the
 * receipt or checking out. Resolves true to continue anyway, false to cancel.
 */
export const unservedItemsConfirm = createDialog<
  { lines: UnservedLine[]; action: "print" | "checkout" },
  boolean
>(
  ({ lines, action, close }) => {
    const t = useTranslations("restaurant.unserved");
    return (
      <>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-warning" />
            {t("title")}
          </DialogTitle>
          <DialogDescription>
            {t(action === "print" ? "descriptionPrint" : "descriptionCheckout")}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[50vh] overflow-y-auto rounded-md border border-border divide-y divide-border">
          {lines.map((line) => (
            <div
              key={line.orderDetailId}
              className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
            >
              <span className="font-medium text-foreground">{line.title}</span>
              <div className="flex shrink-0 gap-1.5 text-xs">
                {line.pending > 0 && (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
                    {t("pending", { qty: line.pending })}
                  </span>
                )}
                {line.cooking > 0 && (
                  <span className="rounded-full bg-warning/15 px-2 py-0.5 text-warning">
                    {t("cooking", { qty: line.cooking })}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => close(false)}>
            {t("cancel")}
          </Button>
          <Button onClick={() => close(true)}>
            {t(action === "print" ? "confirmPrint" : "confirmCheckout")}
          </Button>
        </DialogFooter>
      </>
    );
  },
  { defaultValue: false },
);
