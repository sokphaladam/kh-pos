"use client";

import { useDeleteFeedback } from "@/app/hooks/use-query-feedback";
import type { FeedbackEntry } from "@/classes/customer-feedback";
import { createDialog } from "@/components/create-dialog";
import { Button } from "@/components/ui/button";
import { DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

/** Resolves to true when the feedback was deleted. */
export const dialogDeleteFeedback = createDialog<
  { feedback: FeedbackEntry },
  boolean
>(
  ({ feedback, close }) => {
    const t = useTranslations("feedback");
    const { trigger, isMutating } = useDeleteFeedback(feedback.id);

    const onDelete = async () => {
      try {
        const res = await trigger({});
        if (!res?.success) throw new Error(res?.error);
        toast.success(t("delete.done"));
        close(true);
      } catch {
        toast.error(t("delete.failed"));
      }
    };

    return (
      <>
        <DialogHeader>
          <DialogTitle>{t("delete.title")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2 text-sm">
          <p>{t("delete.text")}</p>
          <blockquote className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words border-l-2 pl-3 text-muted-foreground">
            {t("public.stars", { count: feedback.rating })}
            {" · "}
            {feedback.comment || t("noComment")}
          </blockquote>
        </div>
        <DialogFooter>
          <Button
            variant="secondary"
            onClick={() => close(false)}
            disabled={isMutating}
          >
            {t("followUp.cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={onDelete}
            disabled={isMutating}
          >
            {t("delete.action")}
          </Button>
        </DialogFooter>
      </>
    );
  },
  { defaultValue: false },
);
