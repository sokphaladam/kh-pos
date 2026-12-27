/* eslint-disable @next/next/no-img-element */
/* eslint-disable @next/next/no-css-tags */
import { Order, OrderDetail } from "@/classes/order";
import { Payment } from "@/classes/payment";
import { Formatter } from "@/lib/formatter";
import { useAuthentication } from "contexts/authentication-context";
import moment from "moment-timezone";
import { Fragment } from "react";
import { summarizeReceiptDiscounts } from "@/lib/receipt-discount-breakdown";
import { ReceiptDiscountRows } from "./receipt-discount-rows";
import { layoutReceiptPromotions } from "@/lib/receipt-promotion-groups";
import {
  ReceiptPromotionFooterRow,
  ReceiptPromotionHeaderRow,
} from "./receipt-promotion-rows";
import { ReceiptFeedbackQr } from "./receipt-feedback-qr";

export function TemplateIPrint({
  order: orderInput,
  defaultInvoice,
}: {
  order?: {
    orderInfo: Order;
    orderDetail: OrderDetail[];
    payments: Payment[];
  };
  defaultInvoice?: string;
}) {
  const order = {
    orderInfo: orderInput?.orderInfo ?? ({} as Order),
    orderDetail: orderInput?.orderDetail ?? [],
    payments: orderInput?.payments ?? [],
  };
  const { user, setting } = useAuthentication();
  const exchangeRate = Number(
    !setting?.isLoading && setting?.data?.result
      ? setting.data?.result?.find((f) => f.option === "EXCHANGE_RATE")?.value
      : "4100"
  );

  const promoLayout = layoutReceiptPromotions(order?.orderDetail);

  const total = Number(
    order?.orderDetail.reduce((a, b) => {
      if (!!order.orderInfo.tableNumber) {
        const qty =
          b.status?.reduce((qty, status) => qty + Number(status.qty), 0) || 0;
        const priceAfterModifier = Number(b.modiferAmount) + Number(b.price);
        a = a + priceAfterModifier * qty;
      } else {
        a = a + Number(b.price) * Number(b.qty);
      }
      return a;
    }, 0) || 0
  );
  const totalDiscount = order?.orderDetail.reduce(
    (sum, item) => sum + Number(item.discountAmount || 0),
    0
  );
  const totalAfterDiscount = total - (totalDiscount || 0);
  const discountSources = summarizeReceiptDiscounts(
    order?.orderDetail,
    totalDiscount || 0,
    total,
  );
  const receive =
    order?.payments.reduce((a, b) => (a = a + Number(b.amountUsd)), 0) || 0;
  // Math.max(0, ...) also normalizes away the "-0.00"/"-៛0" that floating
  // point rounding can leave when payment exactly covers the total (e.g.
  // receive - totalAfterDiscount landing on -1e-13 instead of 0).
  // KHR grand total is rounded up to ៛100, so overpaying only that rounding
  // gap leaves no change (see Formatter.settleChange).
  const settled = Formatter.settleChange(
    receive <= 0 ? 0 : receive,
    receive <= 0 ? 0 : totalAfterDiscount,
    exchangeRate,
  );
  const change = settled.usd;
  // USD per payment line, with the ៛100 rounding gap absorbed
  // (see Formatter.settleReceivedUsd).
  const paymentUsd = (() => {
    const lines = (order?.payments || []).map((p) => ({
      usd: Number(p.amountUsd),
      currency: p.currency,
    }));
    const recv = lines.reduce((a, l) => a + l.usd, 0);
    if (recv <= 0 || !exchangeRate) return lines.map((l) => l.usd);
    const chg = Formatter.settleChange(recv, totalAfterDiscount, exchangeRate).usd;
    return Formatter.settleReceivedUsd(lines, totalAfterDiscount, chg).lines;
  })();
  const invoiceReceiptValue = defaultInvoice
    ? defaultInvoice
    : setting?.data?.result?.find((f) => f.option === "INVOICE_RECEIPT")?.value;
  const invoiceReceipt = invoiceReceiptValue
    ? invoiceReceiptValue.split(",")
    : [];

  return (
    <>
      <link type="text/css" rel="stylesheet" href="/printing.css" />
      <div
        className="noto-sans-khmer"
        style={{
          position: "relative",
          width: "100%",
          boxSizing: "border-box",
          padding: invoiceReceipt.at(3)?.split(" ").join("mm ") + "mm" || 0,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: invoiceReceipt.at(2) ? "space-between" : "center",
            alignItems: "center",
          }}
        >
          {invoiceReceipt.at(2) && (
            <div
              style={{
                width: "100%",
                position: "relative",
                display: "flex",
                flexDirection: "row",
                justifyContent: "left",
              }}
            >
              <img
                src={invoiceReceipt.at(2)}
                alt=""
                style={{
                  width: 75,
                  objectFit: "cover",
                  aspectRatio: "1/1",
                }}
              />
            </div>
          )}
          <div style={{ textWrap: "nowrap" }}>
            {invoiceReceipt.at(1) && (
              <div
                style={{
                  width: "100%",
                  position: "relative",
                  display: "flex",
                  flexDirection: "row",
                  justifyContent: "center",
                }}
              >
                <div style={{ fontSize: "12pt" }}>{invoiceReceipt.at(1)}</div>
              </div>
            )}
            <div
              style={{
                width: "100%",
                position: "relative",
                display: "flex",
                flexDirection: "row",
                justifyContent: "center",
              }}
            >
              <div>
                <div style={{ fontSize: "12pt" }}>វិក្កយបត្រ</div>
                <div style={{ fontSize: "14pt" }}>Invoice</div>
              </div>
            </div>
          </div>
        </div>
        <br />
        <div
          style={{
            fontSize: 12,
          }}
        >
          <div>
            <div
              className="display"
              style={{ justifyContent: "space-between", flexWrap: "nowrap" }}
            >
              {order?.orderInfo.tableName && (
                <div>
                  តុលេខ: <b>{order?.orderInfo.tableName}</b>
                </div>
              )}
              <div>
                អតិថិជន: <b>General</b>
              </div>
              <div style={{ width: 100 }}>
                អ្នកលក់:{" "}
                <b>
                  {(order?.payments.length || 0) > 0
                    ? order?.payments.at(0)?.createdBy?.fullname
                    : user?.fullname || ""}
                </b>
              </div>
              {order?.orderInfo.createdBy && (
                <div style={{ width: 100, textAlign: "right" }}>
                  បញ្ជាទិញ: <b>{order.orderInfo.createdBy.fullname || ""}</b>
                </div>
              )}
            </div>
          </div>
          <div>
            <div
              className="display"
              style={{ justifyContent: "space-between", flexWrap: "nowrap" }}
            >
              <div>
                វិក្កយបត្រ:{" "}
                {order?.orderInfo.invoiceNo != null
                  ? order.orderInfo.invoiceNo
                      .toString()
                      .replace(moment().format("YYYYMMDD"), "")
                  : ""}
              </div>
              <div style={{ width: 110 }}>
                {order?.orderInfo.paidAt
                  ? moment(order.orderInfo.paidAt).format("YYYY-MM-DD HH:MM:SS")
                  : moment(new Date()).format("MMM DD YYYY HH:MM")}
              </div>
            </div>
          </div>
        </div>
        <div>
          <table className="print_table">
            <thead>
              <tr
                className="border_header"
                style={{ backgroundColor: "gray", opacity: 0.8 }}
              >
                <th>
                  <div>
                    <div>លរ</div>
                    <div>No</div>
                  </div>
                </th>
                <th>
                  <div>
                    <div>ទំនិញ</div>
                    <div>Description</div>
                  </div>
                </th>
                <th style={{ textAlign: "right" }}>
                  <div>
                    <div>ចំនួន</div>
                    <div>QTY</div>
                  </div>
                </th>
                <th style={{ textAlign: "left" }}>
                  <div>
                    <div>តម្លៃ</div>
                    <div>Price</div>
                  </div>
                </th>
                <th style={{ textAlign: "right" }}>
                  <div>
                    <div>សរុប</div>
                    <div>Amt</div>
                  </div>
                </th>
              </tr>
            </thead>
            <tbody>
              {promoLayout.lines.map((x, i) => {
                const qty = Number(
                  order.orderInfo.tableNumber
                    ? x.status?.reduce((a, b) => a + b.qty, 0)
                    : x?.qty
                );
                const priceAfterModifier =
                  Number(x.modiferAmount) + Number(x.price);
                const itemTotal = order.orderInfo.tableNumber
                  ? priceAfterModifier * qty
                  : x.totalAmount;
                return (
                  <Fragment key={i}>
                    {promoLayout.groupStartingAt.has(x.orderDetailId) && (
                      <ReceiptPromotionHeaderRow
                        group={promoLayout.groupStartingAt.get(x.orderDetailId)!}
                      />
                    )}
                    <tr key={i} className={"border_x"}>
                      <td>{i + 1}</td>
                      <td
                        style={{
                          textAlign: "start",
                          maxWidth: 150,
                        }}
                        // className="text-start flex flex-row !border-y-0"
                      >
                        <div
                          style={{
                            whiteSpace: "normal",
                            wordBreak: "break-word",
                            overflowWrap: "anywhere",
                            ...(invoiceReceipt.at(4) === "1"
                              ? {
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  display: "-webkit-box",
                                  WebkitLineClamp: Number(
                                    invoiceReceipt.at(5) || 1
                                  ),
                                  WebkitBoxOrient: "vertical",
                                }
                              : {}),
                          }}
                        >
                          {promoLayout.inGroup.has(x.orderDetailId) ? "· " : ""}
                          {`${x?.title}`}
                        </div>
                      </td>
                      <td
                        style={{
                          textAlign: "center",
                          borderTopWidth: 0,
                          borderBottomWidth: 0,
                        }}
                        // className="!text-center !border-y-0"
                      >
                        {qty}
                      </td>
                      <td
                        style={{
                          textAlign: "left",
                          borderTopWidth: 0,
                          borderBottomWidth: 0,
                        }}
                        // className="text-left !border-y-0"
                      >
                        ${priceAfterModifier.toFixed(2)}
                      </td>
                      <td
                        style={{
                          textAlign: "right",
                          borderTopWidth: 0,
                          borderBottomWidth: 0,
                        }}
                        // className="text-right !border-y-0"
                      >
                        ${Number(itemTotal).toFixed(2)}
                      </td>
                    </tr>
                    {(x.orderModifiers?.length || 0) > 0 ? (
                      <>
                        {x.orderModifiers?.map((mod) => {
                          const modifier =
                            x.productVariant?.basicProduct?.modifiers
                              .flatMap((m) => m.items)
                              .find((f) => f?.id === mod.modifierItemId);
                          return (
                            <tr
                              key={mod.orderDetailId + mod.modifierItemId}
                              className={"border_x"}
                            >
                              <td></td>
                              <td
                                style={{
                                  textAlign: "start",
                                  textWrap: "nowrap",
                                }}
                              >
                                <div style={{ paddingLeft: 10 }}>
                                  {mod.notes ? mod.notes : modifier?.name}
                                </div>
                              </td>
                              <td></td>
                              <td
                                style={{
                                  textAlign: "left",
                                  borderTopWidth: 0,
                                  borderBottomWidth: 0,
                                }}
                              >
                                {Number(mod.price) > 0
                                  ? `+$${mod.price?.toFixed(2)}`
                                  : ""}
                              </td>
                            </tr>
                          );
                        })}
                      </>
                    ) : (
                      <></>
                    )}
                    {promoLayout.groupEndingAt.has(x.orderDetailId) && (
                      <ReceiptPromotionFooterRow
                        group={promoLayout.groupEndingAt.get(x.orderDetailId)!}
                        formatMoney={(n) => `$${n.toFixed(2)}`}
                      />
                    )}
                  </Fragment>
                );
              })}
              <ReceiptDiscountRows
                sources={discountSources}
                formatMoney={(n) => `$${n.toFixed(2)}`}
              />
              <tr className="border_t">
                <td>
                  <div className="display-sub">
                    <div style={{ height: "1.5rem", fontWeight: "bold" }}>
                      សរុប
                    </div>
                  </div>
                </td>
                <td style={{ textAlign: "right", border: "", padding: 0 }}>
                  <div className="display-sub">
                    <div style={{ height: "1.5rem", fontWeight: "bold" }}>
                      G.Total
                    </div>
                  </div>
                </td>
                <td
                  colSpan={2}
                  suppressHydrationWarning
                  style={{ textAlign: "right", border: "none", padding: 0 }}
                >
                  <div className="display-sub">
                    <div
                      style={{
                        marginLeft: "20%",
                        height: "1.5rem",
                        fontWeight: "bold",
                      }}
                    >
                      {Formatter.formatCurrencyKH(
                        Formatter.toKHR(totalAfterDiscount, exchangeRate)
                      )}
                    </div>
                  </div>
                </td>
                <td style={{ textAlign: "right", border: "none", padding: 0 }}>
                  <div className="display-sub">
                    <div style={{ height: "1.5rem", fontWeight: "bold" }}>
                      ${totalAfterDiscount.toFixed(2)}
                    </div>
                  </div>
                </td>
              </tr>
              <tr className="border_dot_t">
                <td style={{ border: "", padding: "0 0 0 4px" }}>
                  <div className="display_sub">
                    <div style={{ height: "1.5rem" }}>ទទួល</div>
                    <div style={{ height: "1.5rem", textWrap: "nowrap" }}>
                      លុយអាប់
                    </div>
                  </div>
                </td>
                <td style={{ textAlign: "right", border: "", padding: 0 }}>
                  <div className="display_sub">
                    {order?.payments.map((x) => {
                      return (
                        <div style={{ height: "1.5rem" }} key={x.paymentId}>
                          {x.paymentMethod}
                        </div>
                      );
                    })}
                    <div style={{ height: "1.5rem" }}>Change</div>
                  </div>
                </td>
                <td
                  colSpan={2}
                  suppressHydrationWarning
                  style={{ textAlign: "right", border: "none", padding: 0 }}
                >
                  <div className="display_sub">
                    {order?.payments.map((x) => {
                      return (
                        <div style={{ height: "1.5rem" }} key={x.paymentId}>
                          {Formatter.formatCurrencyKH(
                            Number(x.amountUsd) * exchangeRate
                          )}
                        </div>
                      );
                    })}
                    <div style={{ height: "1.5rem" }}>
                      {Formatter.formatCurrencyKH(settled.khr)}
                    </div>
                  </div>
                </td>
                <td style={{ textAlign: "right", border: "none", padding: 0 }}>
                  <div className="display_sub">
                    {order?.payments.map((x, i) => {
                      return (
                        <div style={{ height: "1.5rem" }} key={x.paymentId}>
                          ${paymentUsd[i].toFixed(2)}
                        </div>
                      );
                    })}
                    <div style={{ height: "1.5rem" }}>${change.toFixed(2)}</div>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
          <div
            style={{
              width: "100%",
              textAlign: "center",
              fontSize: 12,
              fontStyle: "italic",
              marginTop: 7,
            }}
          >
            អរគុណ​ សូមអញ្ជើញមកម្តងទៀត!
          </div>
          <ReceiptFeedbackQr
            order={order.orderInfo}
            isPaid={order.payments.length > 0}
            settings={setting?.data?.result}
          />
        </div>
        {(order?.orderInfo.printCount || 0) > 1 && (
          <div>
            <div
              style={{
                fontWeight: "bold",
                textAlign: "center",
                width: "100%",
                fontSize: 12,
              }}
            >
              Re-Print Invoice
            </div>
          </div>
        )}
      </div>
    </>
  );
}
