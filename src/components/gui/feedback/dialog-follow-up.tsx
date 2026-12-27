"use client";

import { useFollowUpFeedback } from "@/app/hooks/use-query-feedback";
import type { FeedbackEntry } from "@/classes/customer-feedback";
import { createDialog } from "@/components/create-dialog";
import { Button } from "@/components/ui/button";
import { DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  FEEDBACK_NOTE_MAX,
  FEEDBACK_STATUSES,
  FeedbackStatus,
} from "@/lib/feedback";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";

/** Resolves to true when something was saved. */
export const dialogFollowUp = createDialog<{ feedback: FeedbackEntry }, boolean>(
  ({ feedback, close }) => {
    const t = useTranslations("feedback");
    const { trigger, isMutating } = useFollowUpFeedback(feedback.id);
    const [status, setStatus] = useState<FeedbackStatus>(feedback.status);
    const [note, setNote] = useState(feedback.managerNote ?? "");

    const onSave = async () => {
      try {
        const res = await trigger({ status, note: note.trim() || null });
        if (!res?.success) throw new Error(res?.error);
        toast.success(t("followUp.saved"));
        close(true);
      } catch {
        toast.error(t("followUp.failed"));
      }
    };

    return (
      <>
        <DialogHeader>
          <DialogTitle>{t("followUp.title")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {feedback.comment && (
            <blockquote className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words border-l-2 pl-3 text-sm text-muted-foreground">
              {feedback.comment}
            </blockquote>
          )}
          <div className="space-y-2">
            <Label htmlFor="feedback-status">{t("followUp.status")}</Label>
            <Select
              value={status}
              onValueChange={(v) => setStatus(v as FeedbackStatus)}
            >
              <SelectTrigger id="feedback-status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FEEDBACK_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {t(`status.${s}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="feedback-note">{t("followUp.note")}</Label>
            <Textarea
              id="feedback-note"
              rows={4}
              maxLength={FEEDBACK_NOTE_MAX}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button
            variant="secondary"
            onClick={() => close(false)}
            disabled={isMutating}
          >
            {t("followUp.cancel")}
          </Button>
          <Button onClick={onSave} disabled={isMutating}>
            {t("followUp.save")}
          </Button>
        </DialogFooter>
      </>
    );
  },
  { defaultValue: false },
);
