import type { Knex } from "knex";

const OPTION = "FEEDBACK_TAGS";

/** Per-warehouse list of feedback topics (empty = the built-in ones). */
export async function up(knex: Knex): Promise<void> {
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
}
