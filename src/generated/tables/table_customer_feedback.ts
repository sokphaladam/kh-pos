export interface table_customer_feedback {
  comment: string | null;
  created_at: string;
  deleted_at: string | null;
  deleted_by: string | null;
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
  /** Text copy of tags, filled in by the database. */
  tag_list: string | null;
  tags: string[] | string | null;
  warehouse_id: string;
}
