"use client";

import {
  useMutationCreateCustomer,
  useMutationUpdateCustomerId,
} from "@/app/hooks/use-query-customer";
import { Customer } from "@/classes/customer";
import { createSheet } from "@/components/create-sheet";
import { Button } from "@/components/ui/button";
import {
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Formatter } from "@/lib/formatter";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  checkCustomerForm,
  CustomerFormFields,
  CustomerFormValue,
  toCustomerPayload,
} from "./customer-form-fields";

/** Create or edit a member customer. Resolves true when saved. */
export const customerSheet = createSheet<{ customer?: Customer }, boolean>(
  ({ customer, close }) => {
    const isEdit = !!customer;
    const [form, setForm] = useState<CustomerFormValue>({
      name: customer?.customerName ?? "",
      phone: customer?.phone ? Formatter.formatPhone(customer.phone) : "",
      discount: Number(customer?.discountPercent ?? 0),
    });
    const { trigger: create, isMutating: isCreating } =
      useMutationCreateCustomer();
    const { trigger: update, isMutating: isUpdating } =
      useMutationUpdateCustomerId(customer?.id ?? "");
    const busy = isCreating || isUpdating;
    const { valid } = checkCustomerForm(form);

    const save = async () => {
      if (!valid || busy) return;
      const payload = toCustomerPayload(form);
      const res = isEdit
        ? await update({ ...payload, address: customer?.address ?? "" })
        : await create(payload);
      if (!res?.success) {
        toast.error(res?.error || "Could not save the customer");
        return;
      }
      toast.success(isEdit ? "Customer updated" : "Customer created");
      close(true);
    };

    return (
      <form
        className="flex h-full flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <SheetHeader>
          <SheetTitle>{isEdit ? "Edit customer" : "New customer"}</SheetTitle>
          <SheetDescription>
            The default discount is applied automatically when this customer
            is attached to an order.
          </SheetDescription>
        </SheetHeader>
        <CustomerFormFields value={form} onChange={setForm} autoFocus />
        <SheetFooter className="mt-2 gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => close(false)}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={!valid || busy}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            {isEdit ? "Save changes" : "Create customer"}
          </Button>
        </SheetFooter>
      </form>
    );
  },
  { defaultValue: false },
);
