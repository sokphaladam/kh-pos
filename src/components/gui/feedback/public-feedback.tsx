"use client";

import {
  useQueryFeedbackForm,
  useSubmitFeedback,
} from "@/app/hooks/use-query-feedback";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/state";
import { Textarea } from "@/components/ui/textarea";
import {
  FEEDBACK_COMMENT_MAX,
  FEEDBACK_TAGS,
  FeedbackTag,
} from "@/lib/feedback";
import { cn } from "@/lib/utils";
import { CheckCircle2, Star } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { FormEvent, useState } from "react";

const STARS = [1, 2, 3, 4, 5];
const KNOWN_ERRORS = [
  "not_found",
  "expired",
  "already_sent",
  "invalid_phone",
  "invalid",
  "too_many",
];

export function PublicFeedback() {
  const t = useTranslations("feedback");
  const orderId = useSearchParams().get("order") || "";
  const { data, error: loadError, isLoading } = useQueryFeedbackForm(orderId);
  const { trigger, isMutating } = useSubmitFeedback();

  const [rating, setRating] = useState(0);
  const [tags, setTags] = useState<FeedbackTag[]>([]);
  const [comment, setComment] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  const errorText = (code?: string) =>
    t(`errors.${code && KNOWN_ERRORS.includes(code) ? code : "failed"}`);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (isMutating) return;
    if (!rating) {
      setError(t("public.pickRating"));
      return;
    }
    setError("");
    try {
      const res = await trigger({
        orderId,
        rating,
        tags,
        comment: comment.trim() || undefined,
        phone: phone.trim() || undefined,
      });
      if (res?.success) setSent(true);
      else setError(errorText(res?.error));
    } catch {
      setError(errorText());
    }
  };

  const toggleTag = (tag: FeedbackTag) =>
    setTags((current) =>
      current.includes(tag)
        ? current.filter((v) => v !== tag)
        : [...current, tag],
    );

  const form = data?.result;
  const closed = !orderId
    ? errorText("not_found")
    : loadError || (data && !form)
      ? errorText()
      : form?.closed
        ? errorText(form.closed)
        : "";

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-6 bg-background px-5 py-4 text-foreground">
      <div className="flex justify-end">
        <LanguageSwitcher />
      </div>

      {sent ? (
        <div
          role="status"
          className="flex flex-col items-center gap-3 py-16 text-center"
        >
          <CheckCircle2 className="h-14 w-14 text-success" aria-hidden />
          <h1 className="text-xl font-semibold">{t("public.thanksTitle")}</h1>
          <p className="text-muted-foreground">{t("public.thanksText")}</p>
        </div>
      ) : closed ? (
        <div className="flex flex-col items-center gap-2 py-16 text-center">
          {form?.shopName && (
            <h1 className="text-xl font-semibold">{form.shopName}</h1>
          )}
          <p className="text-muted-foreground">{closed}</p>
        </div>
      ) : isLoading || !form ? (
        <LoadingState label={t("loading")} />
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-6">
          <header className="text-center">
            <h1 className="text-xl font-semibold">{form.shopName}</h1>
            <p className="mt-1 text-muted-foreground">{t("public.question")}</p>
          </header>

          <fieldset className="flex justify-center">
            <legend className="sr-only">{t("public.question")}</legend>
            {STARS.map((value) => (
              <label
                key={value}
                className="cursor-pointer rounded-md p-1.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
              >
                <input
                  type="radio"
                  name="rating"
                  value={value}
                  checked={rating === value}
                  onChange={() => {
                    setRating(value);
                    setError("");
                  }}
                  className="sr-only"
                />
                <span className="sr-only">
                  {t("public.stars", { count: value })}
                </span>
                <Star
                  aria-hidden
                  className={cn(
                    "h-11 w-11",
                    value <= rating
                      ? "fill-warning text-warning"
                      : "text-muted-foreground/50",
                  )}
                />
              </label>
            ))}
          </fieldset>

          <div>
            <p className="mb-2 text-sm font-medium">{t("public.tags")}</p>
            <div className="flex flex-wrap gap-2">
              {FEEDBACK_TAGS.map((tag) => {
                const selected = tags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleTag(tag)}
                    className={cn(
                      "min-h-11 rounded-full border px-4 text-sm",
                      selected &&
                        "border-primary bg-primary text-primary-foreground",
                    )}
                  >
                    {t(`tags.${tag}`)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="feedback-comment">{t("public.comment")}</Label>
            <Textarea
              id="feedback-comment"
              rows={4}
              maxLength={FEEDBACK_COMMENT_MAX}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="feedback-phone">{t("public.phone")}</Label>
            <Input
              id="feedback-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={30}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              aria-describedby="feedback-phone-hint"
            />
            <p
              id="feedback-phone-hint"
              className="text-xs text-muted-foreground"
            >
              {t("public.phoneHint")}
            </p>
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <Button type="submit" className="h-12 w-full" disabled={isMutating}>
            {isMutating ? t("public.sending") : t("public.send")}
          </Button>
        </form>
      )}
    </main>
  );
}
