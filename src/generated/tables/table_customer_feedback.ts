export interface table_customer_feedback {
  comment: string | null;
  created_at: string;
  device_id: string;
  handled_at: string | null;
  handled_by: string | null;
  id: string;
  manager_note: string | null;
  order_id: string;
  phone: string | null;
  photos: string[] | string | null;
  rating: number;
  status: "new" | "in_progress" | "resolved";
  tags: string[] | string | null;
  warehouse_id: string;
}
