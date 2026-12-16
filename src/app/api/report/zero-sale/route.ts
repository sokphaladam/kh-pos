import {
  ZeroSaleReport,
  zeroSaleSchema,
  ZeroSaleService,
} from "@/classes/zero-sale";
import withAuthApi from "@/lib/server-functions/with-auth-api";
import { ResponseType } from "@/lib/types";
import { NextResponse } from "next/server";
import { z } from "zod";

export type ZeroSaleInput = z.input<typeof zeroSaleSchema>;

export const GET = withAuthApi<
  unknown,
  unknown,
  ResponseType<ZeroSaleReport>,
  ZeroSaleInput
>(async ({ db, userAuth, searchParams }) => {
  const input = zeroSaleSchema.parse(searchParams ?? {});
  const result = await new ZeroSaleService(db, userAuth.admin!).report(input);
  return NextResponse.json({ success: true, result }, { status: 200 });
});
