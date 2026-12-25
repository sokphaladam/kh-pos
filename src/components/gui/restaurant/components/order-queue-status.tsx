"use client";

import { Button } from "@/components/ui/button";
import { orderQueue } from "@/lib/order-queue-client";
import { Check, CloudOff, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useOrderQueueVersion } from "../hooks/use-order-queue";

/** Whether this table's changes (or all, without a table) are saved. */
export function OrderQueueStatus({ tableId }: { tableId?: string }) {
  const t = useTranslations("restaurant");
  useOrderQueueVersion();

  const status = orderQueue.status(tableId);
  // Outside a table, only speak up when there is something to say.
  if (status === "idle" && !tableId) return null;

  return (
    <div role="status" className="flex items-center gap-1 text-xs">
      {status === "failed" ? (
        <>
          <CloudOff className="h-4 w-4 text-destructive" aria-hidden />
          <span className="text-destructive">
            {t("queue.notSent", { count: orderQueue.count(tableId) })}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => orderQueue.retryNow()}
          >
            {t("queue.retry")}
          </Button>
        </>
      ) : status === "saving" ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          <span className="text-muted-foreground">{t("queue.saving")}</span>
        </>
      ) : (
        <>
          <Check className="h-4 w-4 text-success" aria-hidden />
          <span className="hidden text-muted-foreground sm:inline">
            {t("queue.saved")}
          </span>
        </>
      )}
    </div>
  );
}
