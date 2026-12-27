"use client";
import { LayoutFeedback } from "@/components/gui/feedback/layout-feedback";
import { withLayoutPermission } from "@/hoc/with-layout-permission";

export default withLayoutPermission(LayoutFeedback, "feedback");
