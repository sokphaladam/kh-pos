import type { Knex } from "knex";

const OPTION = "FEEDBACK_TELEGRAM_CHAT";

/**
 * Follow-up on customer feedback (status and manager note), and the
 * per-warehouse Telegram chat that is told about low ratings (empty = off).
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("customer_feedback", (table) => {
    table.string("status", 20).notNullable().defaultTo("new");
    table.string("manager_note", 1000).nullable();
    table.string("handled_by", 50).nullable();
    table.dateTime("handled_at").nullable();
  });

  const warehouses: { id: string }[] = await knex
    .table("warehouse")
    .where((qb) => qb.whereNull("is_deleted").orWhere("is_deleted", 0))
    .select("id");
  const existing: { warehouse: string | null }[] = await knex
    .table("setting")
    .where("option", OPTION)
    .select("warehouse");
  const have = new Set(existing.map((r) => r.warehouse));

  const rows = warehouses
    .filter((w) => !have.has(w.id))
    .map((w) => ({ option: OPTION, value: "", warehouse: w.id }));
  if (rows.length > 0) {
    await knex.table("setting").insert(rows);
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex.table("setting").where("option", OPTION).delete();
  await knex.schema.alterTable("customer_feedback", (table) => {
    table.dropColumns("status", "manager_note", "handled_by", "handled_at");
  });
}
