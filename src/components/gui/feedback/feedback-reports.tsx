"use client";

import { useQueryFeedbackReport } from "@/app/hooks/use-query-feedback";
import type { FeedbackReportRow } from "@/classes/feedback-report";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, LoadingState } from "@/components/ui/state";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { useTranslations } from "next-intl";

export function FeedbackReports({ from, to }: { from: string; to: string }) {
  const t = useTranslations("feedback");
  const { data, isLoading } = useQueryFeedbackReport({ from, to });
  const report = data?.result;

  if (isLoading) return <LoadingState label={t("loading")} />;
  if (!report) return <EmptyState title={t("loadFailed")} />;

  return (
    <div className="flex flex-col gap-4">
      {report.byBranch && (
        <ReportTable
          title={t("report.byBranch")}
          nameLabel={t("report.branch")}
          rows={report.byBranch}
        />
      )}
      <ReportTable
        title={t("report.byCashier")}
        nameLabel={t("report.cashier")}
        rows={report.byCashier}
      />
    </div>
  );
}

function ReportTable({
  title,
  nameLabel,
  rows,
}: {
  title: string;
  nameLabel: string;
  rows: FeedbackReportRow[] | null;
}) {
  const t = useTranslations("feedback");
  return (
    <Card>
      <CardContent className="p-4">
        <h2 className="mb-2 text-sm font-medium">{title}</h2>
        {!rows ? (
          <EmptyState title={t("report.tooLong")} />
        ) : rows.length === 0 ? (
          <EmptyState title={t("report.empty")} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs">{nameLabel}</TableHead>
                {(["count", "average", "low", "open"] as const).map((c) => (
                  <TableHead key={c} className="text-right text-xs">
                    {t(`report.${c}`)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id ?? "none"} className="tabular-nums">
                  <TableCell>{row.name ?? t("report.noCashier")}</TableCell>
                  <TableCell className="text-right">{row.count}</TableCell>
                  <TableCell className="text-right font-medium">
                    {row.average === null ? "–" : row.average.toFixed(1)}
                  </TableCell>
                  <TableCell className="text-right">{row.lowCount}</TableCell>
                  <TableCell
                    className={cn(
                      "text-right",
                      row.openCount > 0 && "font-medium text-destructive",
                    )}
                  >
                    {row.openCount}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
