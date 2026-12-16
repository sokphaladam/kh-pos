import type { Knex } from "knex";

/**
 * A member customer's default discount (0–100 %), applied to the whole order
 * as the "customer" discount_log slice (see recalculateOrderLevelDiscount).
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("customer", (table) => {
    table.decimal("discount_percent", 5, 2).notNullable().defaultTo(0);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable("customer", (table) => {
    table.dropColumn("discount_percent");
  });
}
