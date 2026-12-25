"use client";

import { Button } from "@/components/ui/button";
import { isOffline, setOffline, subscribeOffline } from "@/lib/network-status";
import { orderQueue } from "@/lib/order-queue-client";
import { WifiOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { mutate } from "swr";

/** The restaurant POS keeps working offline (see src/lib/order-queue.ts). */
const RESTAURANT_PATH = "/admin/restaurant";
const PROBE_INTERVAL = 10000;

// Full-screen "no internet" page. Rendered as an overlay rather than a route:
// navigating to a new route needs the network, which is exactly what's missing.
export function OfflineScreen() {
  const t = useTranslations("common");
  const tRestaurant = useTranslations("restaurant");
  const pathname = usePathname();
  const offline = useSyncExternalStore(
    subscribeOffline,
    isOffline,
    () => false,
  );
  const [checking, setChecking] = useState(false);
  const bannerOnly = pathname === RESTAURANT_PATH;

  const retry = useCallback(async () => {
    setChecking(true);
    try {
      const res = await fetch("/api/user/has-user", { cache: "no-store" });
      if (res.ok) {
        setOffline(false);
        orderQueue.retryNow();
        mutate(() => true); // refetch everything that failed while offline
      }
    } catch {
      // still offline
    } finally {
      setChecking(false);
    }
  }, []);

  // With the POS still in use nobody is looking at a retry button.
  useEffect(() => {
    if (!offline || !bannerOnly) return;
    const timer = setInterval(retry, PROBE_INTERVAL);
    return () => clearInterval(timer);
  }, [offline, bannerOnly, retry]);

  if (!offline) return null;

  if (bannerOnly) {
    return (
      <div
        role="status"
        className="fixed bottom-24 left-3 z-[9999] flex max-w-[calc(100vw-1.5rem)] items-center gap-3 rounded-lg bg-destructive px-3 py-2 text-sm text-destructive-foreground shadow-lg md:bottom-3 md:max-w-md"
      >
        <WifiOff className="h-4 w-4 shrink-0" aria-hidden />
        <span>{tRestaurant("queue.offlineBanner")}</span>
        <Button
          size="sm"
          variant="secondary"
          className="h-7"
          onClick={retry}
          disabled={checking}
        >
          {checking ? t("loading") : t("retry")}
        </Button>
      </div>
    );
  }

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="offline-title"
      className="fixed inset-0 z-[9999] flex flex-col items-center justify-center gap-4 bg-background p-6 text-center"
    >
      <WifiOff className="h-16 w-16 text-muted-foreground" aria-hidden />
      <h1 id="offline-title" className="text-2xl font-semibold">
        {t("offlineTitle")}
      </h1>
      <p className="max-w-sm text-muted-foreground">{t("offlineMessage")}</p>
      <Button onClick={retry} disabled={checking}>
        {checking ? t("loading") : t("retry")}
      </Button>
    </div>
  );
}
