"use client";

import { SchemaCustomerType } from "@/app/api/auth/customer/customer-create";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Formatter } from "@/lib/formatter";
import { cn } from "@/lib/utils";

const QUICK_DISCOUNTS = [0, 5, 10, 15, 20];

export interface CustomerFormValue {
  name: string;
  phone: string;
  discount: number;
}

/** Validation shared by the admin customer sheet and the restaurant quick-create. */
export function checkCustomerForm(value: CustomerFormValue) {
  const phoneInvalid =
    !!value.phone.trim() && !Formatter.isValidPhone(value.phone);
  const discountInvalid =
    !Number.isFinite(value.discount) ||
    value.discount < 0 ||
    value.discount > 100;
  return {
    phoneInvalid,
    discountInvalid,
    valid:
      !!(value.name.trim() || value.phone.trim()) &&
      !phoneInvalid &&
      !discountInvalid,
  };
}

/** API payload: phone in the system format, name falls back to the phone. */
export function toCustomerPayload(value: CustomerFormValue): SchemaCustomerType {
  const phone = Formatter.normalizePhone(value.phone);
  return {
    customerName: value.name.trim() || Formatter.formatPhone(phone),
    phone,
    type: "general",
    discountPercent: value.discount,
  };
}

/** Phone, name and default-discount fields for a member customer. */
export function CustomerFormFields({
  value,
  onChange,
  autoFocus = false,
}: {
  value: CustomerFormValue;
  onChange: (value: CustomerFormValue) => void;
  autoFocus?: boolean;
}) {
  const { phoneInvalid, discountInvalid } = checkCustomerForm(value);
  const set = (patch: Partial<CustomerFormValue>) =>
    onChange({ ...value, ...patch });

  return (
    <div className="flex flex-col gap-4">
      <div className="space-y-1.5">
        <Label htmlFor="member-phone">Phone number</Label>
        <Input
          id="member-phone"
          inputMode="tel"
          autoComplete="off"
          placeholder="096 937 2348"
          value={value.phone}
          onChange={(e) => set({ phone: e.target.value })}
          // Tidy to the system format once the user leaves the field.
          onBlur={() => {
            if (Formatter.isValidPhone(value.phone)) {
              set({ phone: Formatter.formatPhone(value.phone) });
            }
          }}
          autoFocus={autoFocus && !value.phone}
          aria-invalid={phoneInvalid}
          className={cn(phoneInvalid && "border-destructive")}
        />
        <p
          className={cn(
            "text-xs",
            phoneInvalid ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {phoneInvalid
            ? "Enter a Cambodian number, e.g. 096 937 2348"
            : Formatter.isValidPhone(value.phone)
              ? `Saved as ${Formatter.formatPhone(value.phone)}`
              : "Any format works: 096…, 96…, 855…, +855…"}
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="member-name">Name</Label>
        <Input
          id="member-name"
          autoComplete="off"
          placeholder="Customer name"
          value={value.name}
          onChange={(e) => set({ name: e.target.value })}
          autoFocus={autoFocus && !!value.phone}
        />
        <p className="text-xs text-muted-foreground">
          Enter a name, a phone number, or both.
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="member-discount">Default discount</Label>
        <div className="flex flex-wrap gap-1.5">
          {QUICK_DISCOUNTS.map((v) => (
            <Button
              key={v}
              type="button"
              size="sm"
              variant={value.discount === v ? "default" : "outline"}
              onClick={() => set({ discount: v })}
            >
              {v === 0 ? "None" : `${v}%`}
            </Button>
          ))}
        </div>
        <div className="relative">
          <Input
            id="member-discount"
            type="number"
            inputMode="decimal"
            min={0}
            max={100}
            step={0.5}
            value={value.discount}
            onChange={(e) => set({ discount: Number(e.target.value) })}
            className={cn("pr-8", discountInvalid && "border-destructive")}
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
            %
          </span>
        </div>
        <p
          className={cn(
            "text-xs",
            discountInvalid ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {discountInvalid
            ? "Discount must be between 0 and 100%."
            : "Applied automatically to the whole order, after other discounts."}
        </p>
      </div>
    </div>
  );
}
