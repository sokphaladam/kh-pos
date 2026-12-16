"use client";

import {
  useMutationCreateCustomer,
  useMutationSetOrderMember,
  useQueryCustomerList,
} from "@/app/hooks/use-query-customer";
import { Customer } from "@/classes/customer";
import { createSheet } from "@/components/create-sheet";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { EmptyState, LoadingState } from "@/components/ui/state";
import { useDebouncedValue } from "@/components/use-debounce";
import {
  checkCustomerForm,
  CustomerFormFields,
  CustomerFormValue,
  toCustomerPayload,
} from "@/components/gui/customer/customer-form-fields";
import { Formatter } from "@/lib/formatter";
import { cn } from "@/lib/utils";
import {
  Check,
  ChevronRight,
  Loader2,
  Search,
  UserPlus,
  UserRound,
  X,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { RestaurantTable, useRestaurant } from "../contexts/restaurant-context";
import { useRestaurantActions } from "../hooks/use-restaurant-actions";

/** A member is any non-delivery customer other than the branch walk-in. */
function useMember(table?: RestaurantTable): Customer | null {
  const { state } = useRestaurant();
  const c = table?.orders?.customerLoader;
  if (!c || c.type !== "general" || c.id === state.posInfo?.posCustomerId) {
    return null;
  }
  return c;
}

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "?"
  );
}

function DiscountBadge({ percent }: { percent?: number }) {
  if (!percent) return null;
  return (
    <span className="shrink-0 rounded-full bg-success/15 px-2 py-0.5 text-xs font-semibold text-success">
      -{percent}%
    </span>
  );
}

/**
 * Badge for the order's member: what is actually applied, not the
 * customer's default rate, so a skipped discount doesn't look applied.
 */
function AppliedDiscountBadge({
  percent,
  table,
}: {
  percent?: number;
  table?: RestaurantTable;
}) {
  if (!percent) return null;
  const items = table?.orders?.items ?? [];
  const applied = items.filter((i) =>
    i.discounts?.some((d) => d.discountId === "customer"),
  ).length;
  if (applied === 0) {
    return (
      <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
        No discount
      </span>
    );
  }
  return (
    <span className="shrink-0 rounded-full bg-success/15 px-2 py-0.5 text-xs font-semibold text-success">
      -{percent}%
      {applied < items.length && ` · ${applied}/${items.length} items`}
    </span>
  );
}

function Avatar({ name, active }: { name: string; active?: boolean }) {
  return (
    <div
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
        active
          ? "bg-primary text-primary-foreground"
          : "bg-muted text-foreground",
      )}
    >
      {initials(name)}
    </div>
  );
}

/** Attach the customer to the order, keep the cart in step, then re-price. */
function useAttachMember(table?: RestaurantTable) {
  const { onRefetch } = useRestaurant();
  const { setFoodDelivery } = useRestaurantActions();
  const { trigger, isMutating } = useMutationSetOrderMember(
    table?.orders?.orderId || "",
  );

  const attach = async (
    customer: Customer | null,
    orderDetailIds: string[] = [],
  ) => {
    const res = await trigger({
      customerId: customer?.id ?? null,
      orderDetailIds,
    });
    if (!res?.success) {
      toast.error(res?.error || "Could not update the customer");
      return false;
    }
    if (table?.tables) {
      setFoodDelivery(
        table.tables,
        table.orders?.deliveryCode || "",
        table.orders?.servedType || "dine_in",
        customer ?? undefined,
      );
    }
    onRefetch?.(); // the server re-priced the order with the member discount
    toast.success(
      customer
        ? customer.discountPercent && orderDetailIds.length === 0
          ? `${customer.customerName} added to the order (no discount applied)`
          : `${customer.customerName} added to the order`
        : "Order set back to walk-in customer",
    );
    return true;
  };

  return { attach, isMutating };
}

export const restaurantMemberSheet = createSheet<
  { table?: RestaurantTable },
  boolean
>(
  ({ table, close }) => {
    const current = useMember(table);
    const [search, setSearch] = useState("");
    const debounced = useDebouncedValue(search.trim(), 300);
    const { data, isLoading } = useQueryCustomerList(
      20,
      0,
      debounced || undefined,
      "general",
    );
    const { state } = useRestaurant();
    const customers = (data?.result?.data ?? []).filter(
      (c) => c.id !== state.posInfo?.posCustomerId,
    );
    const { attach, isMutating } = useAttachMember(table);

    const [creating, setCreating] = useState(false);
    const [form, setForm] = useState<CustomerFormValue>({
      name: "",
      phone: "",
      discount: 0,
    });
    const { trigger: createCustomer, isMutating: isCreating } =
      useMutationCreateCustomer();

    const openCreate = () => {
      const q = search.trim();
      const isPhone = /^[\d\s+()-]+$/.test(q);
      setForm({
        phone: isPhone ? Formatter.formatPhone(q) : "",
        name: isPhone ? "" : q,
        discount: 0,
      });
      setCreating(true);
    };

    // Member with a discount: cashier chooses whether / which lines get it.
    const items = table?.orders?.items ?? [];
    const [pending, setPending] = useState<Customer | null>(null);
    const [selected, setSelected] = useState<Set<string>>(new Set());

    const pick = async (customer: Customer | null) => {
      if (customer?.discountPercent && items.length > 0) {
        const applied = items.filter((i) =>
          i.discounts?.some((d) => d.discountId === "customer"),
        );
        // Re-opening the current member keeps their lines; a new one starts with all.
        const initial = customer.id === current?.id ? applied : items;
        setSelected(new Set(initial.map((i) => i.orderDetailId)));
        setCreating(false);
        setPending(customer);
        return;
      }
      if (await attach(customer)) close(true);
    };

    const confirmPending = async (ids: string[]) => {
      if (pending && (await attach(pending, ids))) close(true);
    };

    const toggle = (id: string) =>
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });

    const canCreate = checkCustomerForm(form).valid && !isCreating;

    const handleCreate = async () => {
      if (!canCreate) return;
      const payload = toCustomerPayload(form);
      const res = await createCustomer(payload);
      if (!res?.success) {
        toast.error(res?.error || "Could not create the customer");
        return;
      }
      await pick({
        id: res.result as string,
        customerName: payload.customerName,
        phone: payload.phone,
        address: "",
        type: "general",
        extraPrice: null,
        discountPercent: payload.discountPercent,
        createdAt: "",
        createdBy: null,
        warehouse: null,
        orders: [],
      });
    };

    const busy = isMutating || isCreating;

    if (pending) {
      const allChecked = selected.size === items.length;
      return (
        <div className="flex h-full flex-col gap-4">
          <SheetHeader>
            <SheetTitle>Member discount</SheetTitle>
            <SheetDescription>
              Apply {pending.customerName}&apos;s {pending.discountPercent}%
              discount to the items below, or skip it.
            </SheetDescription>
          </SheetHeader>

          <label className="flex items-center gap-3 rounded-lg border bg-muted/30 p-3 text-sm font-medium">
            <Checkbox
              checked={allChecked}
              onCheckedChange={(v) =>
                setSelected(new Set(v ? items.map((i) => i.orderDetailId) : []))
              }
            />
            All items ({items.length})
          </label>

          <ul className="-mx-1 flex flex-1 flex-col gap-1.5 overflow-y-auto px-1">
            {items.map((i) => (
              <li key={i.orderDetailId}>
                <label className="flex items-center gap-3 rounded-lg border p-2.5 text-sm hover:bg-muted/60">
                  <Checkbox
                    checked={selected.has(i.orderDetailId)}
                    onCheckedChange={() => toggle(i.orderDetailId)}
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {i.productVariant?.basicProduct?.title || i.title}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    x{i.qty}
                  </span>
                </label>
              </li>
            ))}
          </ul>

          <div className="flex gap-2">
            <Button
              variant="outline"
              className="flex-1"
              disabled={busy}
              onClick={() => confirmPending([])}
            >
              No discount
            </Button>
            <Button
              className="flex-1"
              disabled={busy || selected.size === 0}
              onClick={() => confirmPending([...selected])}
            >
              {busy && <Loader2 className="size-4 animate-spin" />}
              Apply to {selected.size} item{selected.size === 1 ? "" : "s"}
            </Button>
          </div>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => setPending(null)}
          >
            Back
          </Button>
        </div>
      );
    }

    return (
      <div className="flex h-full flex-col gap-4">
        <SheetHeader>
          <SheetTitle>{creating ? "New customer" : "Customer"}</SheetTitle>
          <SheetDescription>
            {creating
              ? "Save the customer and attach them to this order."
              : "Optional. Attach a customer to apply their member discount to this order."}
          </SheetDescription>
        </SheetHeader>

        {creating ? (
          <div className="flex flex-col gap-4">
            <CustomerFormFields value={form} onChange={setForm} autoFocus />
            <div className="mt-2 flex gap-2">
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => setCreating(false)}
                disabled={busy}
              >
                Back
              </Button>
              <Button
                className="flex-1"
                onClick={handleCreate}
                disabled={!canCreate || busy}
              >
                {busy && <Loader2 className="size-4 animate-spin" />}
                Save &amp; attach
              </Button>
            </div>
          </div>
        ) : (
          <>
            {!current && (
              <div className="flex items-center gap-3 rounded-lg border bg-muted/30 p-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted">
                  <UserRound className="size-4 text-muted-foreground" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">Walk-in customer</div>
                  <div className="text-xs text-muted-foreground">
                    Default. No member discount.
                  </div>
                </div>
              </div>
            )}
            {current && (
              <div className="flex items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3">
                <Avatar name={current.customerName} active />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">
                    {current.customerName}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {current.phone
                      ? Formatter.formatPhone(current.phone)
                      : "No phone"}
                  </div>
                </div>
                <AppliedDiscountBadge
                  percent={current.discountPercent}
                  table={table}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  disabled={busy}
                  onClick={() => pick(null)}
                >
                  Walk-in
                </Button>
              </div>
            )}

            <div className="relative">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                autoFocus
                inputMode="search"
                autoComplete="off"
                placeholder="Search phone number or name"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
              />
            </div>

            <div className="flex items-center justify-between">
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {debounced ? "Results" : "Recent customers"}
              </span>
              <Button size="sm" variant="ghost" onClick={openCreate}>
                <UserPlus className="size-4" /> New customer
              </Button>
            </div>

            <div className="-mx-1 flex-1 overflow-y-auto px-1">
              {isLoading ? (
                <LoadingState label="Searching" />
              ) : customers.length === 0 ? (
                <EmptyState
                  icon={UserRound}
                  title={
                    debounced
                      ? `No customer matches “${debounced}”`
                      : "No customers yet"
                  }
                  description="Create them now; they're attached to this order right away."
                  action={
                    <Button onClick={openCreate}>
                      <UserPlus className="size-4" />
                      {debounced ? `Create “${debounced}”` : "New customer"}
                    </Button>
                  }
                />
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {customers.map((c) => {
                    const active = c.id === current?.id;
                    return (
                      <li key={c.id}>
                        <button
                          type="button"
                          disabled={busy || (active && !c.discountPercent)}
                          onClick={() => pick(c)}
                          className={cn(
                            "flex w-full items-center gap-3 rounded-lg border p-2.5 text-left transition-colors",
                            "hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
                            active && "border-primary/40 bg-primary/5",
                          )}
                        >
                          <Avatar name={c.customerName} active={active} />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium">
                              {c.customerName}
                            </div>
                            <div className="truncate text-xs text-muted-foreground">
                              {c.phone
                                ? Formatter.formatPhone(c.phone)
                                : "No phone"}
                            </div>
                          </div>
                          <DiscountBadge percent={c.discountPercent} />
                          {active ? (
                            <Check className="size-4 text-primary" />
                          ) : (
                            <ChevronRight className="size-4 text-muted-foreground" />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </>
        )}
      </div>
    );
  },
  { defaultValue: false },
);

/**
 * Cart bar: shows the attached member (name, phone, discount) or an
 * "Add customer" entry. Usable once the order exists (after the first item).
 */
export function RestaurantMemberBar({ table }: { table?: RestaurantTable }) {
  const { loading, isRequest } = useRestaurant();
  const member = useMember(table);
  const hasOrder = !!table?.orders?.invoiceNo;
  const isDelivery = table?.orders?.servedType === "food_delivery";
  const { attach, isMutating } = useAttachMember(table);

  if (isDelivery) return null; // delivery orders carry the delivery partner

  const open = () => restaurantMemberSheet.show({ table });

  if (!member) {
    // Every order starts as the branch walk-in customer.
    return (
      <button
        type="button"
        disabled={!hasOrder || loading || isRequest}
        onClick={open}
        title={hasOrder ? "Change customer" : "Add an item first"}
        className="mt-2 flex w-full items-center gap-2 rounded-md border bg-muted/30 px-2 py-1.5 text-left transition-colors hover:border-primary/50 hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-70"
      >
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted">
          <UserRound className="size-4 text-muted-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">Walk-in customer</div>
          <div className="truncate text-xs text-muted-foreground">
            {hasOrder
              ? "Tap to attach a member"
              : "Attach a member after the first item"}
          </div>
        </div>
        {hasOrder && (
          <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-primary">
            <UserPlus className="size-3.5" /> Change
          </span>
        )}
      </button>
    );
  }

  return (
    <div className="mt-2 flex items-center gap-2 rounded-md border bg-muted/30 px-2 py-1.5">
      <button
        type="button"
        onClick={open}
        disabled={loading || isRequest}
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
        title="Change customer"
      >
        <Avatar name={member.customerName} active />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">
            {member.customerName}
          </div>
          <div className="truncate text-xs text-muted-foreground">
            {member.phone ? Formatter.formatPhone(member.phone) : "No phone"}
          </div>
        </div>
        <AppliedDiscountBadge percent={member.discountPercent} table={table} />
      </button>
      <Button
        size="icon"
        variant="ghost"
        className="size-7 shrink-0"
        aria-label="Back to walk-in customer"
        disabled={isMutating || loading || isRequest}
        onClick={() => attach(null)}
      >
        {isMutating ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <X className="size-4" />
        )}
      </Button>
    </div>
  );
}
