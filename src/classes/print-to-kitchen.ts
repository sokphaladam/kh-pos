/* eslint-disable @typescript-eslint/no-explicit-any */
import { LoaderFactory } from "@/dataloader/loader-factory";
import {
  table_customer_order,
  table_customer_order_detail,
  table_order_detail_modifier,
  table_print_queue,
  table_product,
  table_product_categories,
  table_product_category,
  table_product_variant,
  table_restaurant_tables,
  table_setting,
  table_warehouse_variant_printer,
} from "@/generated/tables";
import { Formatter } from "@/lib/formatter";
import { UserInfo } from "@/lib/server-functions/get-auth-from-token";
import { Knex } from "knex";
import { getOrderDetail } from "./order";
import moment from "moment-timezone";
import { faker } from "@faker-js/faker";

interface Printers {
  printers: PrinterInfo[];
  print_server_ip: string;
}

interface PrinterInfo {
  name: string;
  printer_name: string;
  ip: string;
  port: number;
  id: string;
}

export class PrintToKitchenService {
  constructor(
    protected tx: Knex,
    protected user: UserInfo,
  ) {}

  // Reads shared by the tickets of one batch (order, table, settings, ...).
  // An instance lives for a single request, so nothing here goes stale.
  private memo = new Map<string, Promise<unknown>>();

  private once<T>(key: string, load: () => Promise<T>): Promise<T> {
    let value = this.memo.get(key) as Promise<T> | undefined;
    if (!value) {
      value = load();
      this.memo.set(key, value);
    }
    return value;
  }

  private variantLoader?: ReturnType<
    typeof LoaderFactory.productVariantByIdLoader
  >;

  private getVariantLoader() {
    this.variantLoader ??= LoaderFactory.productVariantByIdLoader(
      this.tx,
      this.user.currentWarehouseId!,
    );
    return this.variantLoader;
  }

  /** Load the products of a batch of tickets in one go. */
  async preloadVariants(variantIds: string[]) {
    await this.getVariantLoader().loadMany([...new Set(variantIds)]);
  }

  async printTestContent(receiptCount: number) {
    const setting = await this.tx
      .table("setting")
      .where({
        option: "PRINT_SERVER",
        warehouse: this.user.currentWarehouseId,
      })
      .first();

    if (setting) {
      const data = [];
      const printerSettings = JSON.parse(setting.value);

      for (let i = 0; i < receiptCount; i++) {
        const contentToPrint: Record<string, unknown>[] = [
          {
            type: "image",
            url: "https://s9.kh1.co/12d44b8ec749071f404ae797cffcaa30.webp",
            width: "160px", // width of image in px; default: auto
            height: "80px",
            style: {
              margin: "10 0px 0 0px",
            },
          },
          {
            type: "text",
            value: `តុលេខ: ${String(i + 1).padStart(2, "0")}`,
            style: {
              fontSize: "20px",
              fontWeight: "bold",
              fontFamily: `'Kantumruy Pro', Hanuman, 'Courier New', Courier, monospace`,
            },
          },
          {
            type: "text",
            value: `កាលបរិច្ឆេទ: ${Formatter.getNowDateTime()}`,
            style: {
              fontSize: "18px",
              fontWeight: "bold",
              fontFamily: `'Kantumruy Pro', Hanuman, 'Courier New', Courier, monospace`,
            },
          },
          {
            type: "text",
            value: `បញ្ជាទិញដោយ: ${this.user.fullname}`,
            style: {
              fontSize: "18px",
              fontWeight: "bold",
              fontFamily: `'Kantumruy Pro', Hanuman, 'Courier New', Courier, monospace`,
            },
          },
          {
            type: "text",
            value: `ចំនួន: x${Math.floor(Math.random() * 5) + 1}`,
            style: {
              fontSize: "18px",
              fontWeight: "bold",
              fontFamily: `'Kantumruy Pro', Hanuman, 'Courier New', Courier, monospace`,
            },
          },
          {
            type: "text",
            value: "--------------------------------",
            style: {
              fontFamily: `'Kantumruy Pro', Hanuman, 'Courier New', Courier, monospace`,
            },
          },
          {
            type: "text",
            value: `ទំនិញ:   ${faker.food.meat()}`,
            style: {
              fontSize: "18px",
              fontWeight: "bold",
              fontFamily: `'Kantumruy Pro', Hanuman, 'Courier New', Courier, monospace`,
              whiteSpace: "pre-wrap",
              width: "257px",
              display: "block",
              wordBreak: "break-word",
            },
          },
        ];

        const legnth = printerSettings.printers.length;

        data.push({
          created_at: Formatter.getNowDateTime(),
          created_by: this.user.id,
          content: JSON.stringify(contentToPrint),
          printer_info: JSON.stringify(
            printerSettings.printers[Math.floor(Math.random() * legnth)],
          ),
          warehouse_id: this.user.currentWarehouseId,
          order_id: null,
          order_detail_id: null,
          item_price: 1,
        });
      }

      await this.tx.table("print_queue").insert(data);
      return true;
    }
  }

  async getPrintQueues(printer_name?: string) {
    const setting = await this.tx
      .table("setting")
      .where({
        option: "PRINT_SERVER",
        warehouse: this.user.currentWarehouseId,
      })
      .first();

    const printerSettings = JSON.parse(setting?.value || "{}");

    const printerSettingGroupBy = printerSettings.group_by || "ITEM";

    const query = this.tx
      .table<table_print_queue>("print_queue")
      .where("warehouse_id", this.user.currentWarehouseId);

    if (printer_name) {
      query.whereRaw(
        "JSON_UNQUOTE(JSON_EXTRACT(printer_info, '$.printer_name')) = ?",
        [printer_name],
      );
    }

    const printQueues: table_print_queue[] = await query.orderBy("id").select();

    if (printerSettingGroupBy === "TABLE") {
      const groupedQueues: any[] = [];

      for (const queue of printQueues) {
        const existingGroup = groupedQueues.find(
          (g) =>
            g.order_id === queue.order_id &&
            g.printer_info.id === queue.printer_info.id,
        );

        if (existingGroup) {
          const index = groupedQueues.indexOf(existingGroup);
          const existingContent = groupedQueues[index].content;
          const newContent = queue.content as any[];
          groupedQueues[index].content = [
            ...existingContent,
            {
              type: "text",
              style: {
                fontFamily: `'Kantumruy Pro', 'Hanuman', 'Courier New', Courier, monospace`,
              },
              value: "*****************************",
            },
            ...newContent.slice(4),
          ];
          groupedQueues[index].id = `${groupedQueues[index].id},${queue.id}`;
          groupedQueues[index].order_detail_id =
            `${groupedQueues[index].order_detail_id},${queue.order_detail_id}`;
          groupedQueues[index].item_price =
            `${groupedQueues[index].item_price},${queue.item_price}`;
        } else {
          groupedQueues.push(queue);
        }
      }

      return groupedQueues;
    }

    return printQueues;
  }

  async deletePrintQueue(ids: number[]) {
    const items = await this.tx
      .table("print_queue")
      .whereIn("id", ids)
      .select();

    if (items.length > 0) {
      await this.writePrintLog(
        items.map((item) => ({
          order_id: item.order_id,
          order_detail_id: item.order_detail_id,
          item_price: item.item_price,
          content: item.content,
          printer_info: item.printer_info,
          warehouse_id: item.warehouse_id,
        })),
      );
    }

    await this.tx.table("print_queue").whereIn("id", ids).delete();
    return true;
  }

  private async writePrintLog(
    rows: {
      order_id?: string | null;
      order_detail_id?: string | null;
      item_price?: string | null;
      content: unknown;
      printer_info: unknown;
      warehouse_id?: string | null;
    }[],
  ) {
    const setting = await this.once("setting:TYPE_POS", async () =>
      this.tx
        .table("setting")
        .where({
          option: "TYPE_POS",
          warehouse: this.user.currentWarehouseId,
        })
        .first(),
    );

    const type_pos_setting = setting
      ? JSON.parse(setting.value || '{ "system_type": "", enviroment: "" }')
      : { system_type: "", enviroment: "" };

    await this.tx.table("print_kitchen_log").insert(
      rows.map((row) => ({
        order_id: row.order_id || "",
        order_detail_id: row.order_detail_id || "",
        item_price: row.item_price || "0",
        printed_at: Formatter.getNowDateTime(),
        content: JSON.stringify(row.content),
        printer_info: JSON.stringify(row.printer_info),
        is_testing: type_pos_setting.enviroment === "testing" ? 1 : 0,
        warehouse_id: row.warehouse_id,
      })),
    );
  }

  /**
   * Builds the kitchen ticket for one order line and hands it to exactly one
   * delivery path:
   * - `directPrint = false` (default): queued in `print_queue` for the print
   *   server's poller, which prints it and then deletes the row.
   * - `directPrint = true`: the caller has a live print-socket bridge and will
   *   push the returned content itself. The ticket is written straight to
   *   `print_kitchen_log` and never enters `print_queue`, so the poller can't
   *   print it a second time. `queueId` is null in that case.
   */
  async printOrderToKitchen(
    orderItemId: string,
    qty: number,
    reprint = false,
    directPrint = false,
    /** The order line, when the caller already loaded it. */
    preloadedItem?: table_customer_order_detail,
  ) {
    const orderItem =
      preloadedItem ?? (await getOrderDetail(orderItemId, this.tx));
    if (!orderItem?.variant_id)
      throw new Error("Order item variant ID not found");

    const order: table_customer_order = await this.once(
      `order:${orderItem.order_id}`,
      async () =>
        this.tx
          .table("customer_order")
          .where("order_id", orderItem.order_id)
          .first(),
    );
    const printer = await getPrinterInfo(
      orderItem?.variant_id,
      this.tx,
      this.user,
      () =>
        this.once("setting:PRINT_SERVER", () =>
          getPrintServerSetting(this.tx, this.user),
        ),
    );
    if (!printer) return;

    const productVariant = await this.getVariantLoader().load(
      orderItem?.variant_id || "",
    );

    const modifiers = await getOrderDetailModifiers(orderItemId, this.tx);
    const table = await this.once(`table:${orderItem.order_id}`, () =>
      getTableDetails(orderItem.order_id!, this.tx),
    );
    const orderByUser = await this.once(
      `user:${orderItem.created_by}`,
      async () =>
        this.tx.table("user").where("id", orderItem.created_by).first(),
    );
    const contentToPrint: Record<string, unknown>[] = [
      {
        type: "image",
        url: "https://s9.kh1.co/12d44b8ec749071f404ae797cffcaa30.webp",
        width: "160px", // width of image in px; default: auto
        height: "80px",
        style: {
          margin: "10 0px 0 0px",
        },
      },
      {
        type: "text",
        value: `តុលេខ: ${table?.table_name}`,
        style: {
          fontSize: "25px",
          fontWeight: "bold",
          fontFamily: `'Kantumruy Pro', 'Hanuman', 'Courier New', Courier, monospace`,
        },
      },
      {
        type: "text",
        value: `កាលបរិច្ឆេទ: ${moment().tz("Asia/Phnom_Penh").format("YYYY-MM-DD hh:mm:ss A")}`,
        style: {
          fontSize: "23px",
          fontWeight: "bold",
          fontFamily: `'Kantumruy Pro', 'Hanuman', 'Courier New', Courier, monospace`,
        },
      },
      {
        type: "text",
        value: `បញ្ជាទិញដោយ: ${orderByUser?.fullname}`,
        style: {
          fontSize: "23px",
          fontWeight: "bold",
          fontFamily: `'Kantumruy Pro', 'Hanuman', 'Courier New', Courier, monospace`,
        },
      },
    ];

    if (
      table.section === "delivery" ||
      order.served_type === "take_away" ||
      order.served_type === "food_delivery"
    ) {
      contentToPrint.push({
        type: "text",
        value: "ប្រភេទ: វេចខ្ចប់",
        style: {
          fontSize: "23px",
          fontWeight: "bold",
          fontFamily: `'Kantumruy Pro', 'Hanuman', 'Courier New', Courier, monospace`,
        },
      });
    }

    contentToPrint.push(
      {
        type: "text",
        value: `ចំនួន: x${qty}`,
        style: {
          fontSize: "23px",
          fontWeight: "bold",
          fontFamily: `'Kantumruy Pro', 'Hanuman', 'Courier New', Courier, monospace`,
        },
      },
      {
        type: "text",
        value: "--------------------------------",
        style: {
          fontFamily: `'Kantumruy Pro', 'Hanuman', 'Courier New', Courier, monospace`,
        },
      },
      {
        type: "text",
        value: `ទំនិញ:   ${productVariant?.basicProduct?.title} (${productVariant?.name})`,
        style: {
          fontSize: "23px",
          fontWeight: "bold",
          fontFamily: `'Kantumruy Pro', 'Hanuman', 'Courier New', Courier, monospace`,
          whiteSpace: "pre-wrap",
          width: "257px",
          display: "block",
          wordBreak: "break-word",
        },
      },
    );

    if (modifiers.length > 0) {
      for (const m of modifiers) {
        contentToPrint.push({
          type: "text",
          value: `   + ${m.modifier}`,
          style: {
            fontSize: "23px",
            fontWeight: "bold",
            fontFamily: `'Kantumruy Pro', 'Hanuman', 'Courier New', Courier, monospace`,
          },
        });
      }
    }

    const existingQueue = reprint
      ? await this.tx
          .table("print_kitchen_log")
          .where("order_detail_id", orderItemId)
          .select("order_detail_id")
      : [];

    if (existingQueue.length > 0) {
      contentToPrint.push({
        type: "text",
        value: `***** Resend to Kitchen By ${this.user.fullname} (${existingQueue.length}) *****`,
        style: {
          fontSize: "23px",
          fontWeight: "bold",
          fontFamily: `'Kantumruy Pro', 'Hanuman', 'Courier New', Courier, monospace`,
        },
      });
    }

    if (directPrint) {
      await this.writePrintLog([
        {
          order_id: orderItem.order_id,
          order_detail_id: orderItemId,
          item_price: orderItem.price?.toString() || "0",
          content: contentToPrint,
          printer_info: printer,
          warehouse_id: this.user.currentWarehouseId,
        },
      ]);
      return { queueId: null, content: contentToPrint, printerInfo: printer };
    }

    const result = await this.tx.table("print_queue").insert({
      created_at: Formatter.getNowDateTime(),
      created_by: this.user.id,
      content: JSON.stringify(contentToPrint),
      printer_info: JSON.stringify(printer),
      warehouse_id: this.user.currentWarehouseId,
      order_id: orderItem.order_id,
      order_detail_id: orderItemId,
      item_price: orderItem.price?.toString() || "0",
    });

    // Get the inserted record ID
    const queueId = Array.isArray(result) ? result[0] : result;

    // Returning the content/printer alongside the id lets callers push the
    // ticket straight to this device's print-socket bridge (see
    // pushKitchenTicketsDirectToPrinter) without a round trip back through
    // the DB's JSON columns.
    return { queueId, content: contentToPrint, printerInfo: printer };
  }
}

async function getOrderDetailModifiers(orderItemId: string, tx: Knex) {
  return await tx
    .table<table_order_detail_modifier>("order_detail_modifier")
    .leftJoin(
      "modifier_items",
      "order_detail_modifier.modifier_item_id",
      "modifier_items.id",
    )
    .where("order_detail_modifier.order_detail_id", orderItemId)
    .orderByRaw("order_detail_modifier.modifier_item_id IS NULL ASC")
    .select(
      tx.raw(`
        COALESCE(modifier_items.name, order_detail_modifier.notes) AS modifier,
        order_detail_modifier.price
    `),
    );
}

async function getTableDetails(orderId: string, tx: Knex) {
  return await tx
    .table<table_restaurant_tables>("restaurant_tables")
    .innerJoin<table_customer_order>(
      "customer_order",
      "customer_order.table_number",
      "restaurant_tables.id",
    )
    .where("customer_order.order_id", orderId)
    .select("restaurant_tables.*")
    .first<table_restaurant_tables>();
}

// The variant's own printer wins; otherwise the category's default printer.
async function getPrinterInfo(
  productVariantId: string,
  tx: Knex,
  user: UserInfo,
  getPrintServer: () => Promise<table_setting | undefined>,
) {
  const variantPrinter: table_warehouse_variant_printer | undefined = await tx
    .table<table_warehouse_variant_printer>("warehouse_variant_printer")
    .where({
      warehouse_id: user.currentWarehouseId!,
      variant_id: productVariantId,
    })
    .first();

  if (variantPrinter) {
    const printer = await getPrinterById(
      variantPrinter.printer_id,
      getPrintServer,
    );
    if (printer) return printer;
  }

  const query = tx
    .table<table_product>("product")
    .innerJoin<table_product_variant>(
      "product_variant",
      "product.id",
      "product_variant.product_id",
    )
    .innerJoin<table_product_categories>(
      "product_categories",
      "product.id",
      "product_categories.product_id",
    )
    .innerJoin<table_product_category>(
      "product_category",
      "product_categories.category_id",
      "product_category.id",
    )
    .innerJoin(
      "warehouse_category_printer",
      "warehouse_category_printer.category_id",
      "product_category.id",
    )
    .where({
      "product_variant.id": productVariantId,
      "warehouse_category_printer.warehouse_id": user.currentWarehouseId,
    })
    .select(
      "product_category.*",
      "warehouse_category_printer.printer_id as printer",
    );

  const rows: (table_product_category & { printer: string })[] = await query;

  for (const row of rows) {
    if (row.printer) {
      const printer = await getPrinterById(row.printer, getPrintServer);
      if (printer) return printer;
    }
  }
  return null;
}

async function getPrintServerSetting(
  tx: Knex,
  user: UserInfo,
): Promise<table_setting | undefined> {
  return await tx
    .table<table_setting>("setting")
    .where({
      option: "PRINT_SERVER",
      warehouse: user.currentWarehouseId,
    })
    .first();
}

async function getPrinterById(
  printerId: string,
  getPrintServer: () => Promise<table_setting | undefined>,
) {
  const printerSettings = await getPrintServer();
  try {
    const printerValues: Printers = JSON.parse(printerSettings!.value!);
    const { printers, print_server_ip } = printerValues;
    const foundPrinter = printers.find((d) => d.id === printerId);
    if (foundPrinter) {
      return {
        ...foundPrinter,
        print_server_ip,
      };
    }
    return null;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    return null;
  }
}
