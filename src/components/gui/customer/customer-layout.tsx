"use client";

import {
  useMutationDeleteCustomerId,
  useQueryCustomerList,
} from "@/app/hooks/use-query-customer";
import { Customer } from "@/classes/customer";
import { BasicMenuAction } from "@/components/basic-menu-action";
import { useCommonDialog } from "@/components/common-dialog";
import { Pagination } from "@/components/pagination";
import { TopToolbar } from "@/components/top-toolbar";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EmptyState, LoadingState } from "@/components/ui/state";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { WithLayoutPermissionProps } from "@/hoc/with-layout-permission";
import { Formatter } from "@/lib/formatter";
import { UserRound } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { customerSheet } from "./customer-sheet";

const LIMIT = 30;

function CustomerRow({
  customer,
  index,
  onChanged,
  permission,
}: {
  customer: Customer;
  index: number;
  onChanged: () => void;
  permission: WithLayoutPermissionProps;
}) {
  const { showDialog } = useCommonDialog();
  const { trigger: remove } = useMutationDeleteCustomerId(customer.id);

  const onEdit = async () => {
    if (await customerSheet.show({ customer })) onChanged();
  };

  const onDelete = () =>
    showDialog({
      title: "Delete customer",
      content: `Delete "${customer.customerName}"? Their past orders are kept.`,
      actions: [
        {
          text: "Delete",
          onClick: async () => {
            const res = await remove({});
            if (res?.success) {
              toast.success("Customer deleted");
              onChanged();
            } else {
              toast.error(res?.error || "Could not delete the customer");
            }
          },
        },
      ],
    });

  const discount = Number(customer.discountPercent || 0);

  return (
    <TableRow>
      <TableCell className="text-xs text-muted-foreground">{index}</TableCell>
      <TableCell className="text-nowrap text-sm font-medium">
        {customer.customerName}
      </TableCell>
      <TableCell className="text-nowrap text-sm tabular-nums">
        {customer.phone ? Formatter.formatPhone(customer.phone) : "—"}
      </TableCell>
      <TableCell>
        {discount > 0 ? (
          <span className="rounded-full bg-success/15 px-2 py-0.5 text-xs font-semibold text-success">
            {discount}%
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">None</span>
        )}
      </TableCell>
      <TableCell className="text-nowrap text-xs text-muted-foreground">
        {customer.createdAt || "—"}
      </TableCell>
      <TableCell className="text-nowrap text-xs text-muted-foreground">
        {customer.createdBy?.fullname || "—"}
      </TableCell>
      <TableCell className="text-right">
        <BasicMenuAction
          value={customer}
          onEdit={permission.allowUpdate ? onEdit : undefined}
          onDelete={permission.allowDelete ? onDelete : undefined}
        />
      </TableCell>
    </TableRow>
  );
}

export function CustomerLayout(props: WithLayoutPermissionProps) {
  const params = useSearchParams();
  const offset = Number(params.get("offset") || 0);
  const search = params.get("s") || "";
  const { data, isLoading, mutate } = useQueryCustomerList(
    LIMIT,
    offset,
    search || undefined,
    "general",
  );
  const customers = data?.result?.data ?? [];
  const total = Number(data?.result?.total ?? 0);

  const onAdd = async () => {
    if (await customerSheet.show({})) mutate();
  };

  return (
    <div className="w-full">
      <TopToolbar
        text="customers"
        searchEnabled
        onAddNew={props.allowCreate ? onAdd : undefined}
      />
      <Card>
        <CardHeader>
          <CardTitle>Customers</CardTitle>
          <CardDescription>
            Members and their default discount. Cashiers can also add
            customers from the restaurant order screen.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <LoadingState label="Loading customers" />
          ) : customers.length === 0 ? (
            <EmptyState
              icon={UserRound}
              title={search ? `No customer matches “${search}”` : "No customers yet"}
              description={
                search
                  ? "Try another phone number or name."
                  : "Customers you add here or at the cashier appear in this list."
              }
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10 text-xs">#</TableHead>
                  <TableHead className="text-xs">Name</TableHead>
                  <TableHead className="text-xs">Phone</TableHead>
                  <TableHead className="text-xs">Default discount</TableHead>
                  <TableHead className="text-xs">Created</TableHead>
                  <TableHead className="text-xs">Created by</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {customers.map((c, i) => (
                  <CustomerRow
                    key={c.id}
                    customer={c}
                    index={offset + i + 1}
                    onChanged={() => mutate()}
                    permission={props}
                  />
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
        {total > 0 && (
          <CardFooter>
            <Pagination
              limit={LIMIT}
              offset={offset}
              total={total}
              totalPerPage={customers.length}
              text="customers"
            />
          </CardFooter>
        )}
      </Card>
    </div>
  );
}
