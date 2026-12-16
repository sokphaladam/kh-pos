"use client";

import { CustomerLayout } from "@/components/gui/customer/customer-layout";
import { withLayoutPermission } from "@/hoc/with-layout-permission";

export default withLayoutPermission(CustomerLayout, "customer");
