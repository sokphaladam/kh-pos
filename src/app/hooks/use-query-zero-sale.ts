import { ResponseType } from "@/lib/types";
import type { ZeroSaleReport } from "@/classes/zero-sale";
import type { ZeroSaleInput } from "../api/report/zero-sale/route";
import { useGenericSWR } from "./use-generic";

export function useQueryZeroSale({ from, to, categoryId }: ZeroSaleInput) {
  const params = new URLSearchParams({ from, to });
  if (categoryId) params.set("categoryId", categoryId);
  return useGenericSWR<ResponseType<ZeroSaleReport>>(
    `/api/report/zero-sale?${params.toString()}`,
  );
}
