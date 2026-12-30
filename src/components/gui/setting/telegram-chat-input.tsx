"use client";
import { useSendTestAlert } from "@/app/hooks/use-query-feedback";
import { Button } from "@/components/ui/button";
import { Send } from "lucide-react";
import { toast } from "sonner";
import { TextSettingInput } from "./base-components";

interface TelegramChatInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
}

export function TelegramChatInput(props: TelegramChatInputProps) {
  const { trigger, isMutating } = useSendTestAlert();

  const handleTest = async () => {
    try {
      const res = await trigger({ chatId: props.value });
      if (res.success) toast.success("Test message sent. Check the Telegram chat.");
      else toast.error(res.error || "Failed to send test message");
    } catch {
      toast.error("Failed to send test message");
    }
  };

  return (
    <div className="flex items-center gap-2">
      <TextSettingInput {...props} />
      <Button
        type="button"
        variant="outline"
        onClick={handleTest}
        disabled={!props.value.trim() || isMutating}
      >
        <Send className="h-4 w-4" />
        {isMutating ? "Sending..." : "Test send"}
      </Button>
    </div>
  );
}
