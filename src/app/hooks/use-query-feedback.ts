import type { FollowUpInput, SubmitFeedbackInput } from "@/classes/customer-feedback";
import { downloadFile } from "@/lib/api";
import { ResponseType } from "@/lib/types";
import type { FeedbackExportInput } from "../api/feedback/export/export-feedback";
import type {
  FeedbackListInput,
  FeedbackListResult,
} from "../api/feedback/get-feedback";
import type { FeedbackFormResult } from "../api/public/feedback/get-form";
import useSWRImmutable from "swr/immutable";
import useSWRMutation from "swr/mutation";
import type { FeedbackReport } from "@/classes/feedback-report";
import type { FeedbackReportInput } from "../api/feedback/report/get-report";
import type { TestAlertInput } from "../api/feedback/test-alert/send-test-alert";
import { useGenericMutation, useGenericSWR } from "./use-generic";

// The public page uses plain requests: requestDatabase would send a staff login
// saved on this phone, and go to the login page when that session has ended.
async function publicRequest<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(
    url,
    body === undefined
      ? undefined
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  return (await res.json()) as T;
}

function toQuery(input: FeedbackListInput | FeedbackExportInput): string {
  const params = new URLSearchParams();
  Object.entries(input).forEach(([key, value]) => {
    if (value !== undefined) params.set(key, String(value));
  });
  return params.toString();
}

export function useQueryFeedbackList(filter: FeedbackListInput) {
  return useGenericSWR<ResponseType<FeedbackListResult>>(
    `/api/feedback?${toQuery(filter)}`,
  );
}

export function useExportFeedback() {
  return useSWRMutation<void, Error, string, FeedbackExportInput>(
    "/api/feedback/export",
    (url: string, { arg }: { arg: FeedbackExportInput }) =>
      downloadFile(
        `${url}?${toQuery(arg)}`,
        `feedback_${arg.from}_${arg.to}.xlsx`,
      ),
  );
}

export function useQueryFeedbackReport({ from, to }: FeedbackReportInput) {
  return useGenericSWR<ResponseType<FeedbackReport>>(
    `/api/feedback/report?${new URLSearchParams({ from, to }).toString()}`,
  );
}

export function useFollowUpFeedback(id: string) {
  return useGenericMutation<FollowUpInput, ResponseType<null>>(
    "PUT",
    `/api/feedback/${id}`,
  );
}

export function useDeleteFeedback(id: string) {
  return useGenericMutation<Record<string, never>, ResponseType<null>>(
    "DELETE",
    `/api/feedback/${id}`,
  );
}

export function useSendTestAlert() {
  return useGenericMutation<TestAlertInput, ResponseType<null>>(
    "POST",
    "/api/feedback/test-alert",
  );
}

export function useQueryFeedbackForm(orderId: string, deviceId: string) {
  // Immutable: a refresh after sending would report "already sent".
  return useSWRImmutable<ResponseType<FeedbackFormResult>>(
    orderId
      ? `/api/public/feedback?${new URLSearchParams({ order: orderId, device: deviceId }).toString()}`
      : null,
    publicRequest,
  );
}

export function useSubmitFeedback() {
  return useSWRMutation<
    ResponseType<null>,
    unknown,
    string,
    SubmitFeedbackInput
  >("/api/public/feedback", (url: string, { arg }: { arg: SubmitFeedbackInput }) =>
    publicRequest<ResponseType<null>>(url, arg),
  );
}
