import type { Knex } from "knex";

const OPTION = "FEEDBACK_QR";

/**
 * Ratings customers leave after scanning the QR code on a bill or receipt, at
 * most one per order. Also adds the per-warehouse `FEEDBACK_QR` setting (off by
 * default) that prints the QR code.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable("customer_feedback", (table) => {
    table.charset("utf8mb4"); // Khmer comments
    table.string("id", 50).primary();
    table.string("warehouse_id", 50).notNullable();
    table.string("order_id", 50).notNullable().unique();
    table.specificType("rating", "tinyint unsigned").notNullable();
    table.json("tags").nullable();
    table.string("comment", 1000).nullable();
    table.string("phone", 20).nullable();
    table.dateTime("created_at").notNullable();
    table.index(["warehouse_id", "created_at"]);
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
    .map((w) => ({ option: OPTION, value: "0", warehouse: w.id }));
  if (rows.length > 0) {
    await knex.table("setting").insert(rows);
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex.table("setting").where("option", OPTION).delete();
  await knex.schema.dropTableIfExists("customer_feedback");
}
