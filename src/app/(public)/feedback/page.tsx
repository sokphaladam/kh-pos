import { PublicFeedback } from "@/components/gui/feedback/public-feedback";
import { Suspense } from "react";

export default function PublicFeedbackPage() {
  return (
    <Suspense fallback={null}>
      <PublicFeedback />
    </Suspense>
  );
}
