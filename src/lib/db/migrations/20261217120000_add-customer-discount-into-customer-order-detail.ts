import type { Knex } from "knex";

/**
 * Opt-in per line: 1 = the order's member customer discount applies to this
 * line. The cashier picks the lines when attaching the member.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("customer_order_detail", (table) => {
    table.tinyint("customer_discount").notNullable().defaultTo(0);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable("customer_order_detail", (table) => {
    table.dropColumn("customer_discount");
  });
}
