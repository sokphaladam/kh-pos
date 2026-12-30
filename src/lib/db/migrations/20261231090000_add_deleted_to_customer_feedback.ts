import type { Knex } from "knex";

/**
 * Lets staff delete feedback. The row stays, so it can be restored and the same
 * device can't rate the order again.
 *
 * Every list and report now filters on `deleted_at`, so the index they read
 * needs it too. The new index is built before the old one goes, so the admin
 * page is never without one.
 */
const OLD_INDEX = "idx_customer_feedback_list";
const NEW_INDEX = "idx_customer_feedback_active";
const COLUMNS = [
  "warehouse_id",
  "created_at",
  "rating",
  "status",
  "order_id",
  "tag_list",
];

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("customer_feedback", (table) => {
    table.dateTime("deleted_at").nullable();
    table.string("deleted_by", 50).nullable();
  });
  await knex.schema.alterTable("customer_feedback", (table) => {
    table.index([...COLUMNS, "deleted_at"], NEW_INDEX);
  });
  await knex.schema.alterTable("customer_feedback", (table) => {
    table.dropIndex(COLUMNS, OLD_INDEX);
  });
}

/** Deleted feedback shows up again after this. */
export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable("customer_feedback", (table) => {
    table.index(COLUMNS, OLD_INDEX);
  });
  await knex.schema.alterTable("customer_feedback", (table) => {
    table.dropIndex([...COLUMNS, "deleted_at"], NEW_INDEX);
    table.dropColumns("deleted_at", "deleted_by");
  });
}
