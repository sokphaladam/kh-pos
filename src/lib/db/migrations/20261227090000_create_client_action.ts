import type { Knex } from "knex";

/**
 * Actions sent by a POS device's order queue (src/lib/order-queue.ts), keyed by
 * the id the device made up. The row is written in the same transaction as the
 * change itself, so when a device re-sends an action after a lost reply the
 * server returns the stored result instead of applying it twice.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable("client_action", (table) => {
    table.string("id", 50).primary();
    table.string("kind", 50).notNullable();
    table.text("result", "longtext").nullable();
    table.dateTime("created_at").notNullable().index();
    table.string("created_by", 50).nullable();
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists("client_action");
}
