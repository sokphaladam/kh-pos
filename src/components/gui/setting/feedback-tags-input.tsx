"use client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  FEEDBACK_TAG_NAME_MAX,
  FEEDBACK_TAGS_MAX,
  FeedbackTag,
  parseFeedbackTags,
} from "@/lib/feedback";
import { Plus, Trash2 } from "lucide-react";
import { nanoid } from "nanoid";

interface FeedbackTagsInputProps {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

export function FeedbackTagsInput({
  value,
  onChange,
  disabled,
}: FeedbackTagsInputProps) {
  const tags = parseFeedbackTags(value);
  const shown = tags.filter((tag) => !tag.removed);

  const save = (next: FeedbackTag[]) => onChange(JSON.stringify(next));
  const update = (id: string, change: Partial<FeedbackTag>) =>
    save(tags.map((tag) => (tag.id === id ? { ...tag, ...change } : tag)));

  return (
    <div className="space-y-2">
      {shown.map((tag, index) => (
        <div key={tag.id} className="flex items-center gap-2">
          <Input
            aria-label={`Topic ${index + 1} in Khmer`}
            placeholder="Khmer name"
            maxLength={FEEDBACK_TAG_NAME_MAX}
            value={tag.km}
            onChange={(e) => update(tag.id, { km: e.target.value })}
            disabled={disabled}
          />
          <Input
            aria-label={`Topic ${index + 1} in English`}
            placeholder="English name"
            maxLength={FEEDBACK_TAG_NAME_MAX}
            value={tag.en}
            onChange={(e) => update(tag.id, { en: e.target.value })}
            disabled={disabled}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove topic ${index + 1}`}
            onClick={() => update(tag.id, { removed: true })}
            disabled={disabled}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => save([...tags, { id: nanoid(8), en: "", km: "" }])}
        disabled={disabled || shown.length >= FEEDBACK_TAGS_MAX}
      >
        <Plus className="h-4 w-4" />
        Add topic
      </Button>
    </div>
  );
}
