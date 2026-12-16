export interface table_customer_order_detail {
  created_at: string | null;
  created_by: string | null;
  customer_discount?: number | null;
  discount_amount: string | null;
  fulfilled_qty: number | null;
  is_testing?: number | null;
  modifer_amount: string | null;
  order_detail_id: string;
  order_id: string | null;
  price: string | null;
  promotion_set_item_id?: string | null;
  qty: number | null;
  total_amount: string | null;
  variant_id: string | null;
}
