import type { Knex } from "knex";

/**
 * Lets every device rate an order once (it was one response per order), and
 * stores links to the photos a customer attached. Older rows keep an empty
 * device_id.
 *
 * The admin list and reports read a branch's feedback by date. The wider index
 * holds every column they filter and count by, so they skip the table itself.
 * A JSON column can't be indexed, so `tag_list` is a text copy of `tags`.
 */
const LIST_INDEX = "idx_customer_feedback_list";
const LIST_COLUMNS = [
  "warehouse_id",
  "created_at",
  "rating",
  "status",
  "order_id",
  "tag_list",
];

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("customer_feedback", (table) => {
    table.string("device_id", 50).notNullable().defaultTo("");
    table.json("photos").nullable();
    table.specificType(
      "tag_list",
      "varchar(255) GENERATED ALWAYS AS (CAST(tags AS CHAR(255))) VIRTUAL",
    );
    table.unique(["order_id", "device_id"]);
    table.index(LIST_COLUMNS, LIST_INDEX);
  });
  await knex.schema.alterTable("customer_feedback", (table) => {
    table.dropUnique(["order_id"]);
    table.dropIndex(["warehouse_id", "created_at"]);
  });
}

export async function down(knex: Knex): Promise<void> {
  // First, so this stops before losing anything when an order already has
  // responses from several devices.
  await knex.schema.alterTable("customer_feedback", (table) => {
    table.unique(["order_id"]);
    table.index(["warehouse_id", "created_at"]);
  });
  await knex.schema.alterTable("customer_feedback", (table) => {
    table.dropUnique(["order_id", "device_id"]);
    table.dropIndex(LIST_COLUMNS, LIST_INDEX);
    table.dropColumns("device_id", "photos", "tag_list");
  });
}
