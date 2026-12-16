import { CustomerService } from "@/classes/customer";
import withAuthApi from "@/lib/server-functions/with-auth-api";
import { ResponseType } from "@/lib/types";
import { NextResponse } from "next/server";
import { schemaCustomer, SchemaCustomerType } from "../customer-create";

export const updateCustomerId = withAuthApi<
  { id: string },
  SchemaCustomerType,
  ResponseType<unknown>
>(async ({ db, params, body, userAuth }) => {
  const data = schemaCustomer.parse(body);
  const customerService = new CustomerService(db);
  const warehouseId = userAuth.admin?.currentWarehouseId || "";

  let phone = data.phone.trim();
  if ((data.type || "general") === "general") {
    const resolved = await customerService.resolveMemberPhone(
      phone,
      warehouseId,
      params?.id,
    );
    if (resolved.error) {
      return NextResponse.json(
        { success: false, result: null, error: resolved.error },
        { status: 400 },
      );
    }
    phone = resolved.phone;
  }

  const result = await customerService.updateCustomer(params?.id || "", {
    customerName: data.customerName,
    phoneNumber: phone,
    address: data.address || "",
    warehouseId,
    createdBy: userAuth.admin?.id || "",
    type: data.type || "general",
    extraPrice: data.extraPrice || 0,
    discountPercent: data.discountPercent,
  });

  return NextResponse.json(
    { success: true, result: result, error: "" },
    { status: 200 },
  );
});
