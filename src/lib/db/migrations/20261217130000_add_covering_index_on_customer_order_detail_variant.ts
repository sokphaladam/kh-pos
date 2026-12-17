import type { Knex } from "knex";

// Covering index for sales-by-variant reads (zero-sale report, last-sold date).
//
// Those reports join customer_order -> customer_order_detail and only need
// d.variant_id. With just the (order_id) index, MySQL had to fetch every detail
// row from the clustered index to read variant_id: ~100k random row reads per
// branch, which took over a minute on the live DB. With (order_id, variant_id)
// the join is answered from the index alone.
const NAME = "idx_customer_order_detail_order_variant";

async function exists(knex: Knex) {
  const [rows] = await knex.raw(
    `SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = 'customer_order_detail' AND index_name = ? LIMIT 1`,
    [NAME],
  );
  return (rows as unknown[]).length > 0;
}

export async function up(knex: Knex): Promise<void> {
  if (!(await exists(knex))) {
    await knex.raw(
      `CREATE INDEX ${NAME} ON customer_order_detail (order_id, variant_id)`,
    );
  }
}

export async function down(knex: Knex): Promise<void> {
  if (await exists(knex)) {
    await knex.raw(`DROP INDEX ${NAME} ON customer_order_detail`);
  }
}
