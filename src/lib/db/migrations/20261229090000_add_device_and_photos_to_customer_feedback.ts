import type { Knex } from "knex";

/**
 * Lets every device rate an order once (it was one response per order), and
 * stores links to the photos a customer attached. Older rows keep an empty
 * device_id.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("customer_feedback", (table) => {
    table.string("device_id", 50).notNullable().defaultTo("");
    table.json("photos").nullable();
    table.unique(["order_id", "device_id"]);
  });
  await knex.schema.alterTable("customer_feedback", (table) => {
    table.dropUnique(["order_id"]);
  });
}

export async function down(knex: Knex): Promise<void> {
  // First, so this stops before losing anything when an order already has
  // responses from several devices.
  await knex.schema.alterTable("customer_feedback", (table) => {
    table.unique(["order_id"]);
  });
  await knex.schema.alterTable("customer_feedback", (table) => {
    table.dropUnique(["order_id", "device_id"]);
    table.dropColumns("device_id", "photos");
  });
}
