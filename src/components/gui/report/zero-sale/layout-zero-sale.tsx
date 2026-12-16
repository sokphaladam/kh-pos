"use client";
import { useQueryZeroSale } from "@/app/hooks/use-query-zero-sale";
import type { ZeroSaleItem } from "@/classes/zero-sale";
import { DateRangePicker } from "@/components/date-range-picker";
import { ProductCategoryPicker } from "@/components/gui/product/form/product-cateory";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { EmptyState, LoadingState } from "@/components/ui/state";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCurrency } from "@/lib/currency";
import { onGetExportExcel } from "@/lib/export-xlsx";
import { cn } from "@/lib/utils";
import { useAuthentication } from "contexts/authentication-context";
import {
  differenceInCalendarDays,
  endOfMonth,
  format,
  startOfMonth,
} from "date-fns";
import { Download, Info, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

const DAY = "yyyy-MM-dd";
const VIEWS = ["all", "neverSold", "inStock"] as const;
type View = (typeof VIEWS)[number];

function itemName(item: ZeroSaleItem) {
  return item.variantName && !["Default", "ns"].includes(item.variantName)
    ? `${item.productTitle} (${item.variantName})`
    : item.productTitle;
}

export function LayoutZeroSale() {
  const t = useTranslations("zeroSale");
  const { currencyCode } = useAuthentication();
  const search = useSearchParams();
  const pathname = usePathname();
  const { push } = useRouter();
  const [keyword, setKeyword] = useState("");
  const [view, setView] = useState<View>("all");

  const now = new Date();
  const from = search.get("from") || format(startOfMonth(now), DAY);
  const to = search.get("to") || format(endOfMonth(now), DAY);
  const categoryId = search.get("categoryId") || undefined;

  const { data, isLoading } = useQueryZeroSale({ from, to, categoryId });
  const summary = data?.result?.summary;
  const money = (v: number) => formatCurrency(v, currencyCode);
  const date = (v: string | null) => (v ? format(new Date(v.replace(" ", "T")), "dd MMM yyyy") : "—");

  const items = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return (data?.result?.items || []).filter(
      (i) =>
        (view !== "neverSold" || !i.lastSoldAt) &&
        (view !== "inStock" || i.stockQty > 0) &&
        (!q ||
          itemName(i).toLowerCase().includes(q) ||
          (i.categoryTitle || "").toLowerCase().includes(q)),
    );
  }, [data, keyword, view]);

  const totalQty = items.reduce((sum, i) => sum + i.stockQty, 0);
  const totalValue = items.reduce((sum, i) => sum + i.stockValue, 0);

  const setParam = (values: Record<string, string | null>) => {
    const params = new URLSearchParams(search.toString());
    Object.entries(values).forEach(([k, v]) => (v ? params.set(k, v) : params.delete(k)));
    push(`${pathname}?${params.toString()}`);
  };

  const dateRange = useMemo(
    () => ({ from: new Date(`${from}T00:00:00`), to: new Date(`${to}T00:00:00`) }),
    [from, to],
  );

  const lastSold = (v: string | null) => {
    if (!v) return null;
    const days = differenceInCalendarDays(new Date(`${to}T00:00:00`), new Date(v.replace(" ", "T")));
    return t("table.daysAgo", { days: Math.max(0, days) });
  };

  const onExport = () =>
    onGetExportExcel(
      items.map((i) => ({
        [t("table.item")]: itemName(i),
        [t("table.category")]: i.categoryTitle ?? "",
        [t("table.price")]: i.price,
        [t("table.stock")]: i.stockQty,
        [t("table.stockValue")]: Number(i.stockValue.toFixed(2)),
        [t("table.lastSold")]: i.lastSoldAt ? date(i.lastSoldAt) : t("table.never"),
        [t("table.added")]: date(i.createdAt),
      })),
      `zero-sale-${from}-${to}`,
      t("title"),
    );

  const zeroPct =
    summary && summary.activeItems > 0
      ? `${((summary.zeroSaleItems / summary.activeItems) * 100).toFixed(1)}%`
      : "—";

  return (
    <div className="w-full flex flex-col gap-4 pb-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <h1 className="text-lg font-semibold">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">{t("description")}</p>
        </div>
        <Button variant="outline" onClick={onExport} disabled={!items.length}>
          <Download className="h-4 w-4 mr-1" />
          {t("export")}
        </Button>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <DateRangePicker
          dateRange={dateRange}
          onChange={(range) =>
            range?.from &&
            setParam({
              from: format(range.from, DAY),
              to: format(range.to ?? range.from, DAY),
            })
          }
        />
        {/* The picker is a fixed 300px wide. */}
        <div className="w-[300px] shrink-0">
          <ProductCategoryPicker
            allowCreateNew={false}
            value={categoryId}
            onChange={(c) => setParam({ categoryId: c?.id ?? null })}
          />
        </div>
        <div className="relative w-64">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-9 pl-8"
            placeholder={t("search")}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
        </div>
      </div>

      {isLoading || !summary ? (
        <LoadingState label={t("loading")} />
      ) : summary.zeroSaleItems === 0 ? (
        <Card>
          <CardContent className="p-6">
            <EmptyState title={t("empty.title")} description={t("empty.description")} />
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              label={t("summary.zeroSale")}
              value={summary.zeroSaleItems.toLocaleString()}
              sub={t("summary.ofActive", { pct: zeroPct, total: summary.activeItems })}
              className="text-destructive"
            />
            <Stat
              label={t("summary.neverSold")}
              value={summary.neverSoldItems.toLocaleString()}
              sub={t("summary.neverSoldHint")}
            />
            <Stat
              label={t("summary.stockQty")}
              value={summary.stockQty.toLocaleString()}
              sub={t("summary.stockQtyHint")}
            />
            <Stat
              label={t("summary.stockValue")}
              value={money(summary.stockValue)}
              sub={t("summary.stockValueHint")}
              className="text-warning"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-md border p-0.5">
              {VIEWS.map((v) => (
                <Button
                  key={v}
                  size="sm"
                  variant={view === v ? "secondary" : "ghost"}
                  className="h-7 px-3 text-xs"
                  onClick={() => setView(v)}
                >
                  {t(`view.${v}`)}
                </Button>
              ))}
            </div>
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {t("rules")}
            </p>
          </div>

          <Card>
            <CardContent className="p-0">
              {items.length === 0 ? (
                <EmptyState title={t("noMatch")} />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10 text-xs">#</TableHead>
                      <TableHead className="text-xs">{t("table.item")}</TableHead>
                      <Num>{t("table.price")}</Num>
                      <Num>{t("table.stock")}</Num>
                      <Num>{t("table.stockValue")}</Num>
                      <TableHead className="text-xs">{t("table.lastSold")}</TableHead>
                      <TableHead className="text-xs">{t("table.added")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((item, idx) => (
                      <TableRow key={item.variantId}>
                        <TableCell className="text-xs text-muted-foreground tabular-nums">
                          {idx + 1}
                        </TableCell>
                        <TableCell>
                          <div className="text-sm font-medium">{itemName(item)}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {item.categoryTitle ?? t("table.noCategory")}
                          </div>
                        </TableCell>
                        <NumCell>{money(item.price)}</NumCell>
                        <NumCell className={cn(item.stockQty === 0 && "text-muted-foreground")}>
                          {item.stockQty.toLocaleString()}
                        </NumCell>
                        <NumCell
                          className={cn(
                            item.stockValue > 0 ? "font-semibold" : "text-muted-foreground",
                          )}
                        >
                          {money(item.stockValue)}
                        </NumCell>
                        <TableCell className="whitespace-nowrap">
                          {item.lastSoldAt ? (
                            <>
                              <div className="text-sm">{date(item.lastSoldAt)}</div>
                              <div className="text-[11px] text-muted-foreground">
                                {lastSold(item.lastSoldAt)}
                              </div>
                            </>
                          ) : (
                            <Badge className="border-destructive/30 bg-destructive/10 text-destructive">
                              {t("table.never")}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <div className="flex items-center gap-1.5 text-sm">
                            {date(item.createdAt)}
                            {item.isNew && (
                              <Badge className="border-info/30 bg-info/10 text-info">
                                {t("table.new")}
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  {totalQty > 0 && (
                    <TableFooter>
                      <TableRow>
                        <TableCell colSpan={3} className="text-sm font-semibold">
                          {t("table.total", { count: items.length })}
                        </TableCell>
                        <NumCell className="font-semibold">{totalQty.toLocaleString()}</NumCell>
                        <NumCell className="font-semibold">{money(totalValue)}</NumCell>
                        <TableCell colSpan={2} />
                      </TableRow>
                    </TableFooter>
                  )}
                </Table>
              )}
            </CardContent>
          </Card>
          {items.some((i) => i.isNew) && (
            <p className="text-xs text-muted-foreground">{t("newHint")}</p>
          )}
        </>
      )}
    </div>
  );
}

function Badge({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium",
        className,
      )}
    >
      {children}
    </span>
  );
}

function Num({ children }: { children: React.ReactNode }) {
  return <TableHead className="text-xs text-right whitespace-nowrap">{children}</TableHead>;
}

function NumCell({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <TableCell className={cn("text-right text-sm tabular-nums whitespace-nowrap", className)}>
      {children}
    </TableCell>
  );
}

function Stat({
  label,
  value,
  sub,
  className,
}: {
  label: string;
  value: string;
  sub?: string;
  className?: string;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className={cn("text-xl font-semibold tabular-nums", className)}>{value}</div>
        {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
      </CardContent>
    </Card>
  );
}
