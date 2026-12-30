"use client";

import {
  useExportFeedback,
  useQueryFeedbackList,
} from "@/app/hooks/use-query-feedback";
import { DateRangePicker } from "@/components/date-range-picker";
import { Pagination } from "@/components/pagination";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { EmptyState, LoadingState } from "@/components/ui/state";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WithLayoutPermissionProps } from "@/hoc/with-layout-permission";
import {
  FEEDBACK_EXPORT_MAX,
  FEEDBACK_LOW_RATING,
  FEEDBACK_STATUSES,
  feedbackTagName,
} from "@/lib/feedback";
import { Formatter } from "@/lib/formatter";
import { cn } from "@/lib/utils";
import { useCurrencyFormat } from "@/hooks/use-currency-format";
import type { FeedbackEntry } from "@/classes/customer-feedback";
import { sheetOrderDetail } from "@/components/gui/order/sheet-order-detail";
import { endOfMonth, format, startOfMonth } from "date-fns";
import { Download, Phone, Star } from "lucide-react";
import moment from "moment-timezone";
import { useLocale, useTranslations } from "next-intl";
import Image from "next/image";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { toast } from "sonner";
import { dialogDeleteFeedback } from "./dialog-delete-feedback";
import { dialogFollowUp } from "./dialog-follow-up";
import { FeedbackReports } from "./feedback-reports";

const LIMIT = 30;
const ITEMS_SHOWN = 3;
const ALL = "all";
const DAY = "yyyy-MM-dd";
const RATINGS = [5, 4, 3, 2, 1];

export function LayoutFeedback({
  allowUpdate,
  allowDelete,
}: WithLayoutPermissionProps) {
  const t = useTranslations("feedback");
  const locale = useLocale();
  const search = useSearchParams();
  const pathname = usePathname();
  const { push } = useRouter();

  const now = new Date();
  const from = search.get("from") || format(startOfMonth(now), DAY);
  const to = search.get("to") || format(endOfMonth(now), DAY);
  const offset = Number(search.get("offset") || 0);
  const rating = RATINGS.find((r) => String(r) === search.get("rating"));

  const status = FEEDBACK_STATUSES.find((s) => s === search.get("status"));

  const { data, isLoading, error, mutate } = useQueryFeedbackList({
    from,
    to,
    rating,
    status,
    limit: LIMIT,
    offset,
  });

  const { trigger: exportExcel, isMutating: isExporting } = useExportFeedback();

  const setParams = useCallback(
    (values: Record<string, string | null>) => {
      const params = new URLSearchParams(search.toString());
      Object.entries(values).forEach(([key, value]) => {
        if (value) params.set(key, value);
        else params.delete(key);
      });
      params.delete("offset");
      push(`${pathname}?${params.toString()}`);
    },
    [search, push, pathname],
  );

  const dateRange = useMemo(
    () => ({
      from: new Date(`${from}T00:00:00`),
      to: new Date(`${to}T00:00:00`),
    }),
    [from, to],
  );

  const result = data?.result;
  const rows = result?.data ?? [];
  const summary = result?.summary;
  const filtered = !!rating || !!status;

  const onFollowUp = async (feedback: FeedbackEntry) => {
    if (await dialogFollowUp.show({ feedback })) mutate();
  };

  const onDelete = async (feedback: FeedbackEntry) => {
    if (!(await dialogDeleteFeedback.show({ feedback }))) return;
    // The last one on a later page: that page no longer exists.
    if (rows.length === 1 && offset > 0) setParams({});
    else mutate();
  };

  const onExport = async () => {
    try {
      await exportExcel({
        from,
        to,
        rating,
        status,
        locale: locale === "en" ? "en" : "km",
      });
    } catch (error) {
      const tooMany =
        error instanceof Error && error.message === "too_many_rows";
      toast.error(
        tooMany
          ? t("export.tooMany", { max: FEEDBACK_EXPORT_MAX })
          : t("export.failed"),
      );
    }
  };

  return (
    <div className="w-full flex flex-col gap-4">
      <div>
        <h1 className="text-lg font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <DateRangePicker
          dateRange={dateRange}
          onChange={(range) =>
            range?.from &&
            setParams({
              from: format(range.from, DAY),
              to: format(range.to ?? range.from, DAY),
            })
          }
        />
      </div>

      <Tabs defaultValue="responses">
        <TabsList>
          <TabsTrigger value="responses">{t("tabs.responses")}</TabsTrigger>
          <TabsTrigger value="reports">{t("tabs.reports")}</TabsTrigger>
        </TabsList>
        <TabsContent value="responses" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <FilterSelect
              label={t("filters.rating")}
              value={rating ? String(rating) : undefined}
              options={RATINGS.map((r) => ({
                value: String(r),
                label: t("public.stars", { count: r }),
              }))}
              onChange={(v) => setParams({ rating: v })}
            />
            <FilterSelect
              label={t("filters.status")}
              value={status}
              options={FEEDBACK_STATUSES.map((s) => ({
                value: s,
                label: t(`status.${s}`),
              }))}
              onChange={(v) => setParams({ status: v })}
            />
            <Button
              variant="outline"
              size="sm"
              className="ml-auto h-8 gap-2 text-xs"
              onClick={onExport}
              disabled={isExporting || !result?.total}
            >
              <Download className="h-3.5 w-3.5" aria-hidden />
              {t(isExporting ? "export.working" : "export.action")}
            </Button>
          </div>
          {isLoading ? (
            <LoadingState label={t("loading")} />
          ) : error || !result || !summary ? (
            <EmptyState title={t("loadFailed")} />
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <SummaryCard
                  label={t("summary.average")}
                  value={summary.count ? summary.average.toFixed(1) : "–"}
                  sub={
                    summary.count && summary.previousAverage !== null
                      ? t("summary.previous", {
                          value: summary.previousAverage.toFixed(1),
                        })
                      : undefined
                  }
                />
                <SummaryCard
                  label={t("summary.count")}
                  value={String(summary.count)}
                  sub={t("summary.paidOrders", { count: summary.orderCount })}
                />
                <SummaryCard
                  label={t("summary.low")}
                  value={String(summary.lowCount)}
                  sub={
                    summary.count
                      ? t("summary.lowShare", {
                          percent: Math.round(
                            (summary.lowCount / summary.count) * 100,
                          ),
                          open: summary.openCount,
                        })
                      : undefined
                  }
                />
              </div>

              {summary.count > 0 && (
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  <Card>
                    <CardContent className="p-4">
                      <h2 className="mb-2 text-sm font-medium">
                        {t("breakdown.ratings")}
                      </h2>
                      {summary.byRating.map((r) => (
                        <button
                          key={r.rating}
                          type="button"
                          aria-pressed={rating === r.rating}
                          onClick={() =>
                            setParams({
                              rating: rating === r.rating ? null : String(r.rating),
                            })
                          }
                          className={cn(
                            "flex w-full items-center gap-3 rounded px-2 py-1 text-xs hover:bg-muted",
                            rating === r.rating && "bg-muted font-medium",
                          )}
                        >
                          <span className="w-14 shrink-0 text-left">
                            {t("public.stars", { count: r.rating })}
                          </span>
                          <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                            <span
                              className={cn(
                                "block h-full rounded-full",
                                r.rating <= FEEDBACK_LOW_RATING
                                  ? "bg-destructive"
                                  : "bg-warning",
                              )}
                              style={{ width: `${(r.count / summary.count) * 100}%` }}
                            />
                          </span>
                          <span className="w-8 shrink-0 text-right tabular-nums">
                            {r.count}
                          </span>
                        </button>
                      ))}
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-4">
                      <h2 className="mb-2 text-sm font-medium">
                        {t("breakdown.topics")}
                      </h2>
                      {summary.byTag.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          {t("breakdown.noTopics")}
                        </p>
                      ) : (
                        summary.byTag.map((topic) => (
                          <div
                            key={topic.tag.id}
                            className="flex items-center justify-between gap-3 px-2 py-1 text-xs"
                          >
                            <span>{feedbackTagName(topic.tag, locale)}</span>
                            <span className="text-muted-foreground tabular-nums">
                              {t("breakdown.mentions", { count: topic.count })}
                              {topic.lowCount > 0 && (
                                <span className="ml-2 text-destructive">
                                  {t("breakdown.low", { count: topic.lowCount })}
                                </span>
                              )}
                            </span>
                          </div>
                        ))
                      )}
                    </CardContent>
                  </Card>
                </div>
              )}

              <Card>
                <CardContent className="pt-6">
                  {rows.length === 0 ? (
                    <EmptyState
                      title={t(filtered ? "empty.filtered" : "empty.title")}
                      description={filtered ? undefined : t("empty.description")}
                    />
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          {(
                            [
                            "rating",
                            "comment",
                            "order",
                            "staff",
                            "total",
                            "followUp",
                          ] as const
                          ).map((column) => (
                            <TableHead
                              key={column}
                              className={cn(
                                "text-xs",
                                column === "total" && "text-right",
                              )}
                            >
                              {t(`table.${column}`)}
                            </TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rows.map((row) => (
                          <FeedbackRow
                            key={row.id}
                            row={row}
                            onFollowUp={allowUpdate ? onFollowUp : undefined}
                            onDelete={allowDelete ? onDelete : undefined}
                          />
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
                {rows.length > 0 && (
                  <CardFooter>
                    <Pagination
                      limit={LIMIT}
                      offset={offset}
                      totalPerPage={rows.length}
                      total={result.total}
                      text={t("title")}
                    />
                  </CardFooter>
                )}
              </Card>
            </>
          )}
        </TabsContent>
        <TabsContent value="reports">
          <FeedbackReports from={from} to={to} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function FeedbackRow({
  row,
  onFollowUp,
  onDelete,
}: {
  row: FeedbackEntry;
  onFollowUp?: (row: FeedbackEntry) => void;
  onDelete?: (row: FeedbackEntry) => void;
}) {
  const t = useTranslations("feedback");
  const locale = useLocale();
  const { formatForDisplay } = useCurrencyFormat();
  const { order } = row;
  const items = order?.items ?? [];
  const place = [
    order?.tableName && t("order.table", { name: order.tableName }),
    order?.servedType && t(`order.served.${order.servedType}`),
  ].filter(Boolean);

  return (
    <TableRow className="align-top">
      <TableCell className="whitespace-nowrap">
        <span
          className={cn(
            "inline-flex items-center gap-1 font-medium",
            row.rating <= FEEDBACK_LOW_RATING && "text-destructive",
          )}
        >
          {row.rating}
          <Star className="h-3.5 w-3.5 fill-current" aria-hidden />
        </span>
        <div className="text-xs text-muted-foreground">
          {moment(row.createdAt).format("DD MMM, HH:mm")}
        </div>
      </TableCell>
      <TableCell className="min-w-[220px] max-w-md">
        {row.comment ? (
          <p className="whitespace-pre-wrap break-words text-sm">
            {row.comment}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">{t("noComment")}</p>
        )}
        {row.tags.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {row.tags.map((tag) => feedbackTagName(tag, locale)).join(", ")}
          </p>
        )}
        {row.photos.length > 0 && (
          <div className="mt-1 flex gap-2">
            {row.photos.map((url, index) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noreferrer"
                className="relative h-14 w-14"
              >
                <Image
                  src={url}
                  alt={t("photo", { number: index + 1 })}
                  fill
                  unoptimized
                  className="rounded border object-cover"
                />
              </a>
            ))}
          </div>
        )}
        {row.phone && (
          <a
            href={`tel:${row.phone}`}
            className="mt-1 inline-flex items-center gap-1 text-xs underline"
          >
            <Phone className="h-3 w-3" aria-hidden />
            {Formatter.formatPhone(row.phone)}
          </a>
        )}
      </TableCell>
      <TableCell className="min-w-[200px] max-w-xs text-xs">
        {order ? (
          <button
            type="button"
            className="font-medium underline"
            onClick={() => sheetOrderDetail.show({ order: row.orderId })}
          >
            {order.invoiceNo ? `#${order.invoiceNo}` : t("order.view")}
          </button>
        ) : (
          "–"
        )}
        {place.length > 0 && (
          <span className="text-muted-foreground"> · {place.join(" · ")}</span>
        )}
        {order?.paidAt && (
          <div className="text-muted-foreground">
            {t("order.paidAt", {
              time: moment(order.paidAt).format("DD MMM, HH:mm"),
            })}
          </div>
        )}
        {items.length > 0 && (
          <div className="text-muted-foreground">
            {items
              .slice(0, ITEMS_SHOWN)
              .map((item) => `${item.qty}× ${item.title}`)
              .join(", ")}
            {items.length > ITEMS_SHOWN &&
              ` ${t("order.more", { count: items.length - ITEMS_SHOWN })}`}
          </div>
        )}
      </TableCell>
      <TableCell className="text-xs whitespace-nowrap">
        {order?.staff && <div>{order.staff}</div>}
        {order?.cashier && order.cashier !== order.staff && (
          <div className="text-muted-foreground">
            {t("order.cashier", { name: order.cashier })}
          </div>
        )}
        {!order?.staff && !order?.cashier && "–"}
      </TableCell>
      <TableCell className="text-right font-medium whitespace-nowrap">
        {order ? formatForDisplay(order.totalAmount) : "–"}
      </TableCell>
      <TableCell className="min-w-[150px] max-w-xs text-xs">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "rounded-full border px-2 py-0.5 whitespace-nowrap",
              row.status === "resolved" &&
                "border-success/30 bg-success/10 text-success",
              row.status === "in_progress" &&
                "border-warning/30 bg-warning/10 text-warning",
              row.status === "new" &&
                row.rating <= FEEDBACK_LOW_RATING &&
                "border-destructive/30 bg-destructive/10 text-destructive",
            )}
          >
            {t(`status.${row.status}`)}
          </span>
          {onFollowUp && (
            <button
              type="button"
              className="underline"
              onClick={() => onFollowUp(row)}
            >
              {t("followUp.edit")}
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              className="text-destructive underline"
              onClick={() => onDelete(row)}
            >
              {t("delete.action")}
            </button>
          )}
        </div>
        {row.managerNote && (
          <p className="mt-1 whitespace-pre-wrap break-words">
            {row.managerNote}
          </p>
        )}
        {row.handledAt && (
          <p className="mt-1 text-muted-foreground">
            {[row.handledBy, moment(row.handledAt).format("DD MMM, HH:mm")]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
      </TableCell>
    </TableRow>
  );
}

function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value?: string;
  options: { value: string; label: string }[];
  onChange: (value: string | null) => void;
}) {
  const t = useTranslations("feedback");
  return (
    <Select
      value={value ?? ALL}
      onValueChange={(v) => onChange(v === ALL ? null : v)}
    >
      <SelectTrigger
        aria-label={label}
        className="h-8 w-auto min-w-[150px] gap-2 text-xs"
      >
        <span className="text-muted-foreground">{label}:</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL} className="text-xs">
          {t("filters.all")}
        </SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value} className="text-xs">
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function SummaryCard({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-lg font-semibold">{value}</div>
        {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
      </CardContent>
    </Card>
  );
}
