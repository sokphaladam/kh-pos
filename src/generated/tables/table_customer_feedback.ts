export interface table_customer_feedback {
  comment: string | null;
  created_at: string;
  id: string;
  order_id: string;
  phone: string | null;
  rating: number;
  tags: string[] | string | null;
  warehouse_id: string;
}
