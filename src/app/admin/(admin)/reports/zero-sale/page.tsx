"use client";
import { LayoutZeroSale } from "@/components/gui/report/zero-sale/layout-zero-sale";
import { withLayoutPermission } from "@/hoc/with-layout-permission";

export default withLayoutPermission(LayoutZeroSale, "zero-sale");
