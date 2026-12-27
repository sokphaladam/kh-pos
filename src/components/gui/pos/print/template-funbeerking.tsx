/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @next/next/no-img-element */
/* eslint-disable @next/next/no-css-tags */
"use client";

import { Order, OrderDetail } from "@/classes/order";
import { Payment } from "@/classes/payment";
import { useCurrencyFormat } from "@/hooks/use-currency-format";
import { Formatter } from "@/lib/formatter";
import { useAuthentication } from "contexts/authentication-context";
import moment from "moment-timezone";
import React, { useMemo } from "react";
import { summarizeReceiptDiscounts } from "@/lib/receipt-discount-breakdown";
import { ReceiptDiscountRows } from "./receipt-discount-rows";
import { layoutReceiptPromotions } from "@/lib/receipt-promotion-groups";
import {
  ReceiptPromotionFooterRow,
  ReceiptPromotionHeaderRow,
} from "./receipt-promotion-rows";
import { ReceiptFeedbackQr } from "./receipt-feedback-qr";

interface Props {
  order?: {
    orderInfo: Order;
    orderDetail: OrderDetail[];
    payments: Payment[];
  };
  defaultInvoice?: string;
}

export function TemplateFunbeerking(props: Props) {
  const order = {
    orderInfo: props.order?.orderInfo ?? ({} as Order),
    orderDetail: props.order?.orderDetail ?? [],
    payments: props.order?.payments ?? [],
  };
  const { setting, currentWarehouse, user, currency } = useAuthentication();
  const { formatForDisplay } = useCurrencyFormat();

  const exchangeRate = Number(
    !setting?.isLoading && setting?.data?.result
      ? setting.data?.result?.find((f) => f.option === "EXCHANGE_RATE")?.value
      : "4100",
  );
  const invoiceReceiptValue = props.defaultInvoice
    ? props.defaultInvoice
    : setting?.data?.result?.find((f) => f.option === "INVOICE_RECEIPT")?.value;
  const invoiceReceipt = useMemo(
    () => (invoiceReceiptValue ? invoiceReceiptValue.split(",") : []),
    [invoiceReceiptValue],
  );
  const rtb = setting?.data?.result?.find((f) => f.option === "RTB")?.value;
  const servedType =
    order?.orderInfo.servedType === "food_delivery"
      ? "Delivery"
      : order?.orderInfo.servedType === "take_away"
        ? "Take Away"
        : "";
  const customer = order?.orderInfo.customerLoader?.customerName;
  const customerCount = order?.orderInfo.customer || 1;
  // No `order_payment` rows yet means this order hasn't actually been
  // checked out (e.g. printed from the pre-checkout "print bill" button) —
  // Received Total/Change/Payment Method would all be misleadingly $0.00.
  const isPaid = (order?.payments.length || 0) > 0;

  const receive =
    order?.payments.reduce((a, b) => {
      if (b.currency === "KHR" && currency === "$") {
        return a + Number(b.amount) / Number(b.exchangeRate);
      }

      return a + Number(b.amountUsd);
    }, 0) || 0;

  const promoLayout = layoutReceiptPromotions(order?.orderDetail);

  const total = Number(
    order?.orderDetail.reduce((a, b) => {
      if (!!order?.orderInfo.tableNumber) {
        const qty =
          b.status?.reduce((qty, status) => qty + Number(status.qty), 0) || 0;
        a = a + Number(b.price) * qty + Number(b.modiferAmount);
      } else {
        a = a + Number(b.price) * Number(b.qty);
      }
      return a;
    }, 0) || 0,
  );

  const totalKHR =
    currency === "$"
      ? Formatter.formatCurrencyKH(Formatter.toKHR(total, exchangeRate))
      : `$${(total / exchangeRate).toFixed(2)}`;

  const totalDiscount = order?.orderDetail.reduce(
    (sum, item) => sum + Number(item.discountAmount || 0),
    0,
  );

  const totalAfterDiscount = total - (totalDiscount || 0);
  const discountSources = summarizeReceiptDiscounts(
    order?.orderDetail,
    totalDiscount || 0,
    total,
  );

  // Math.max(0, ...) also normalizes away the "-0.00"/"-៛0" that floating
  // point rounding can leave when payment exactly covers the total (e.g.
  // receive - totalAfterDiscount landing on -1e-13 instead of 0).
  // In USD mode the KHR grand total is rounded up to ៛100, so a payment that
  // only overpays that rounding gap leaves no change (see Formatter.settleChange).
  const settled =
    currency === "$" && receive > 0
      ? Formatter.settleChange(receive, totalAfterDiscount, exchangeRate)
      : null;
  const changeRaw = Math.max(
    0,
    Math.round(
      (receive <= 0 ? 0 : receive - totalAfterDiscount) * 100,
    ) / 100,
  );
  const change = settled ? settled.usd : changeRaw;
  // USD column on the receipt: absorb the ៛100 rounding gap so
  // Received − Grand Total = Change (e.g. ៛131,900 shows $32.15, not $32.17).
  const paymentUsdLines = (order?.payments || []).map((payment) => ({
    usd:
      payment.currency === "KHR" && currency === "$"
        ? Number(payment.amount) / Number(payment.exchangeRate)
        : Number(payment.amountUsd),
    currency: payment.currency,
  }));
  const settledReceived = settled
    ? Formatter.settleReceivedUsd(paymentUsdLines, totalAfterDiscount, change)
    : null;
  const receiveUsdDisplay = settledReceived ? settledReceived.total : receive;

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const displayTotalDiscount =
    invoiceReceipt.at(7) === "amount"
      ? formatForDisplay(Number(totalAfterDiscount))
      : ((Number(totalDiscount) / total) * 100).toFixed(2) + "%";

  let displayTotalDiscountAmount = null;

  if (invoiceReceipt.at(8) === "amount") {
    displayTotalDiscountAmount = formatForDisplay(Number(totalDiscount));
  } else if (invoiceReceipt.at(8) === "percentage") {
    const roundOneDecimal = ((Number(totalDiscount) / total) * 100).toFixed(1);
    displayTotalDiscountAmount = Math.ceil(Number(roundOneDecimal)) + "%";
  }

  const imageLogo = useMemo(() => {
    let url = invoiceReceipt.at(2) || "";
    Formatter.displayImage(url, window.location.hostname).then(
      (res) => (url = res),
    );

    return url;
  }, [invoiceReceipt]);

  return (
    <>
      <link type="text/css" rel="stylesheet" href="/printing.css" />
      <div
        className="noto-sans-khmer"
        style={{
          width: "100%",
          boxSizing: "border-box",
          position: "relative",
          overflow: "hidden",
          padding: invoiceReceipt.at(3)?.split(" ").join("mm ") + "mm" || 0,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: invoiceReceipt.at(2) ? "space-between" : "center",
            alignItems: "center",
            flexDirection: "column",
          }}
        >
          {invoiceReceipt.at(2) && (
            <img
              src={imageLogo}
              alt=""
              style={{
                width: 65,
                objectFit: "contain",
                aspectRatio: "1/1",
                marginBottom: "-5%",
                marginTop: "-5%",
              }}
            />
          )}
          <div style={{ textWrap: "nowrap" }}>
            {invoiceReceipt.at(1) && (
              <div
                style={{
                  width: "100%",
                  position: "relative",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "center",
                  fontWeight: "bold",
                }}
              >
                <div
                  style={{
                    fontSize: "10pt",
                    textWrap: "wrap",
                    textAlign: "center",
                  }}
                >
                  {invoiceReceipt.at(1)}
                </div>
                {currentWarehouse?.name && (
                  <div
                    style={{
                      fontSize: "10pt",
                      textWrap: "wrap",
                      textAlign: "center",
                    }}
                  >
                    {currentWarehouse.name}
                  </div>
                )}
              </div>
            )}
            <>
              {!!rtb && (
                <div
                  style={{
                    width: "100%",
                    position: "relative",
                    display: "flex",
                    flexDirection: "row",
                    justifyContent: "center",
                  }}
                >
                  <div
                    style={{
                      fontSize: "8pt",
                      textWrap: "wrap",
                      textAlign: "center",
                      flexDirection: "row",
                      display: "flex",
                      gap: 2,
                      alignItems: "center",
                      fontWeight: "bold",
                    }}
                  >
                    <div>អ ត ប</div> <div style={{ marginInline: 3 }}>:</div>{" "}
                    <div>{rtb}</div>
                  </div>
                </div>
              )}
              {currentWarehouse?.address && (
                <div
                  style={{
                    width: "100%",
                    position: "relative",
                    display: "flex",
                    flexDirection: "row",
                    justifyContent: "center",
                    marginTop: 4,
                  }}
                >
                  <div
                    style={{
                      fontSize: "9pt",
                      textWrap: "wrap",
                      textAlign: "center",
                    }}
                  >
                    {currentWarehouse?.address}
                  </div>
                </div>
              )}
              {currentWarehouse?.phone && (
                <div
                  style={{
                    width: "100%",
                    position: "relative",
                    display: "flex",
                    flexDirection: "row",
                    justifyContent: "center",
                  }}
                >
                  <div
                    style={{
                      fontSize: "9pt",
                      textWrap: "wrap",
                      textAlign: "center",
                    }}
                  >
                    Tel: {currentWarehouse?.phone.split("/").join(" / ")}
                  </div>
                </div>
              )}
            </>
          </div>
        </div>
        <br />
        <div style={{ fontSize: "9pt" }}>
          {order?.orderInfo.tableName && (
            <div className="display">
              <div style={{ minWidth: 110 }}>Table</div>
              <div>:</div>
              <div>{order?.orderInfo.tableName}</div>
            </div>
          )}
          <div className="display">
            <div style={{ minWidth: 110 }}>Invoice No</div>
            <div>:</div>
            <div>
              POS
              {order?.orderInfo.invoiceNo != null
                ? order.orderInfo.invoiceNo
                    .toString()
                    .substring(
                      8,
                      order.orderInfo.invoiceNo.toString().length,
                    )
                    .padStart(5, "0")
                : ""}
            </div>
          </div>

          <div className="display">
            <div style={{ minWidth: 110 }}>Time In</div>
            <div>:</div>
            <div>
              {order?.orderInfo.createdAt
                ? moment(order.orderInfo.createdAt).format(
                    "DD/MM/YYYY HH:mm:ss",
                  )
                : moment(new Date()).format("DD/MM/YYYY HH:mm:ss")}
            </div>
          </div>

          <div className="display">
            <div style={{ minWidth: 110 }}>Time Out</div>
            <div>:</div>
            <div>
              {order?.orderInfo.paidAt
                ? moment(order.orderInfo.paidAt).format(
                    "DD/MM/YYYY HH:mm:ss",
                  )
                : "—"}
            </div>
          </div>
          <div className="display">
            <div style={{ minWidth: 110 }}>Cashier</div>
            <div>:</div>
            <div>
              {(order?.payments.length || 0) > 0
                ? order?.payments.at(0)?.createdBy?.fullname
                : user?.fullname || ""}
            </div>
          </div>
          {customerCount && (
            <div className="display">
              <div style={{ minWidth: 110 }}>Customer ({customerCount})</div>
              <div>:</div>
              <div
                style={{ textTransform: "capitalize" }}
              >{`${customer ? customer : ""} ${servedType ? `(${servedType.replaceAll("_", " ")})` : ""}`}</div>
            </div>
          )}
        </div>
        <div style={{ marginTop: 4 }}>
          <table className="print_table" style={{ tableLayout: "fixed" }}>
            <thead>
              <tr
                className="border_header"
                style={{
                  background: "#000000",
                  WebkitPrintColorAdjust: "exact",
                  colorAdjust: "exact",
                  color: "#FFFFFF",
                }}
              >
                <th style={{ color: "#FFFFFF", width: "42%" }}>Item</th>
                <th style={{ textAlign: "right", color: "#FFFFFF", width: "12%" }}>Qty</th>
                <th style={{ textAlign: "left", color: "#FFFFFF", width: "16%" }}>Price</th>
                <th style={{ textAlign: "center", color: "#FFFFFF", width: "14%" }}>Dis</th>
                <th style={{ textAlign: "right", color: "#FFFFFF", width: "16%" }}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {promoLayout.lines.map((x, i) => {
                const qty = Number(
                  order?.orderInfo.tableNumber
                    ? x.status?.reduce((a, b) => a + b.qty, 0)
                    : x?.qty,
                );

                const itemTotal = order?.orderInfo.tableNumber
                  ? Number(x.price) * qty
                  : x.totalAmount;

                const booking =
                  x.reservation && x.reservation.length > 0
                    ? x.reservation.reduce(
                        (acc, booking) => {
                          if (!booking.seat || !booking.seat.hall) {
                            return acc;
                          }

                          const key = booking.seat.hall.id;

                          if (!acc[key]) {
                            acc[key] = {
                              hall: booking.seat.hall,
                              seats: [] as string[],
                            };
                          }

                          acc[key].seats.push(
                            `${booking.seat.row.toUpperCase()}${
                              booking.seat.column
                            }`,
                          );
                          return acc;
                        },
                        {} as Record<string, { hall: any; seats: string[] }>,
                      )
                    : null;

                let discount = formatForDisplay(x.discountAmount || 0);

                if (invoiceReceipt.at(7) === "percentage") {
                  discount =
                    Math.round(
                      (Number(x.discountAmount) / Number(itemTotal)) * 100,
                    ) + "%";
                }

                return (
                  <React.Fragment key={i}>
                    {promoLayout.groupStartingAt.has(x.orderDetailId) && (
                      <ReceiptPromotionHeaderRow
                        group={promoLayout.groupStartingAt.get(x.orderDetailId)!}
                      />
                    )}
                    <tr key={i} className={"border_x"}>
                      <td
                        style={{
                          textAlign: "start",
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
                                    invoiceReceipt.at(5) || 1,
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
                          textAlign: booking ? "right" : "center",
                          borderTopWidth: 0,
                          borderBottomWidth: 0,
                        }}
                      >
                        {booking
                          ? Object.values(booking).map((res: any, index) => {
                              return (
                                <div
                                  key={index}
                                  className="flex flex-row gap-2 items-center justify-start"
                                  style={{
                                    display: "flex",
                                    flexDirection: "row",
                                    gap: "0.5rem",
                                    alignItems: "center",
                                    justifyContent: "flex-start",
                                    width: 100,
                                  }}
                                >
                                  <div
                                    className="capitalize"
                                    style={{
                                      textTransform: "capitalize",
                                      textWrap: "wrap",
                                    }}
                                  >
                                    {res.hall.name}: {res.seats.join(" | ")}
                                  </div>
                                </div>
                              );
                            })
                          : qty}
                      </td>
                      <td
                        style={{
                          textAlign: "left",
                          borderTopWidth: 0,
                          borderBottomWidth: 0,
                        }}
                      >
                        {formatForDisplay(Number(x.price))}
                      </td>
                      <td
                        style={{
                          textAlign: "left",
                          borderTopWidth: 0,
                          borderBottomWidth: 0,
                        }}
                      >
                        {discount}
                      </td>
                      <td
                        style={{
                          textAlign: "right",
                          borderTopWidth: 0,
                          borderBottomWidth: 0,
                        }}
                      >
                        {formatForDisplay(
                          Number(itemTotal) - Number(x.discountAmount || 0),
                        )}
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
                              <td
                                style={{
                                  textAlign: "start",
                                  width: "65px",
                                }}
                              >
                                <div
                                  style={{
                                    whiteSpace: "normal",
                                    wordBreak: "break-word",
                                    overflowWrap: "anywhere",
                                    paddingLeft: 10,
                                    ...(invoiceReceipt.at(4) === "1"
                                      ? {
                                          overflow: "hidden",
                                          textOverflow: "ellipsis",
                                          display: "-webkit-box",
                                          WebkitLineClamp: Number(
                                            invoiceReceipt.at(5) || 1,
                                          ),
                                          WebkitBoxOrient: "vertical",
                                        }
                                      : {}),
                                  }}
                                >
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
                                  ? `+${formatForDisplay(
                                      Number(mod.price) * x.qty,
                                    )}`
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
                        formatMoney={(n) => formatForDisplay(n)}
                      />
                    )}
                  </React.Fragment>
                );
              })}
              {invoiceReceipt.at(7) === "amount" && (
                <tr className="border_t">
                  <td
                    colSpan={2}
                    style={{ textAlign: "right", border: "", padding: 0 }}
                  >
                    <div className="display-sub">
                      <div style={{ height: "1.5rem", fontWeight: "bold" }}>
                        Sub Total
                      </div>
                      <div style={{ height: "1.5rem" }}>
                        Discount{" "}
                        {displayTotalDiscountAmount
                          ? `(${displayTotalDiscountAmount})`
                          : ""}
                      </div>
                    </div>
                  </td>
                  <td
                    colSpan={2}
                    suppressHydrationWarning
                    style={{ textAlign: "right", border: "none", padding: 0 }}
                  >
                    <div className="display-sub">
                      <div style={{ height: "1.5rem" }}>
                        {totalKHR ? totalKHR : ""}
                      </div>
                      <div style={{ height: "1.5rem" }}>
                        {totalDiscount === 0
                          ? formatForDisplay(0)
                          : invoiceReceipt.at(7) === "amount"
                            ? currency === "$"
                              ? Formatter.formatCurrencyKH(
                              Formatter.toKHR(total, exchangeRate) -
                                Formatter.toKHR(totalAfterDiscount, exchangeRate),
                            )
                              : `$${(
                                  Number(totalDiscount) / exchangeRate
                                ).toFixed(2)}`
                            : formatForDisplay(0)}
                      </div>
                    </div>
                  </td>
                  <td
                    style={{ textAlign: "right", border: "none", padding: 0 }}
                  >
                    <div className="display-sub">
                      <div style={{ height: "1.5rem", fontWeight: "bold" }}>
                        {formatForDisplay(Number(total))}
                      </div>
                      <div style={{ height: "1.5rem" }}>
                        {totalDiscount === 0
                          ? formatForDisplay(0)
                          : formatForDisplay(Number(totalDiscount?.toFixed(2)))}
                      </div>
                    </div>
                  </td>
                </tr>
              )}
              <ReceiptDiscountRows
                sources={discountSources}
                formatMoney={(n) => formatForDisplay(n)}
              />
              <tr
                className="border_dot_t"
                style={{
                  backgroundColor: "#000000",
                  color: "#ffffff",
                  WebkitPrintColorAdjust: "exact",
                  colorAdjust: "exact",
                }}
              >
                <td
                  colSpan={2}
                  style={{
                    textAlign: "right",
                    border: "",
                    padding: 0,
                    color: "#ffffff",
                  }}
                >
                  <div className="display-sub">
                    <div style={{ height: "1.5rem", fontWeight: "bold" }}>
                      Grand Total
                    </div>
                  </div>
                </td>
                <td
                  colSpan={2}
                  suppressHydrationWarning
                  style={{
                    textAlign: "right",
                    border: "none",
                    padding: 0,
                    color: "#ffffff",
                  }}
                >
                  <div className="display-sub">
                    <div
                      style={{
                        marginLeft: "20%",
                        height: "1.5rem",
                        fontWeight: "bold",
                      }}
                    >
                      {totalAfterDiscount
                        ? currency === "$"
                          ? Formatter.formatCurrencyKH(
                              Formatter.toKHR(totalAfterDiscount, exchangeRate),
                            )
                          : `$${(
                              Number(totalAfterDiscount) / exchangeRate
                            ).toFixed(2)}`
                        : ""}
                    </div>
                  </div>
                </td>
                <td
                  style={{
                    textAlign: "right",
                    border: "none",
                    padding: 0,
                    color: "#ffffff",
                  }}
                >
                  <div className="display-sub">
                    <div style={{ height: "1.5rem", fontWeight: "bold" }}>
                      {formatForDisplay(Number(totalAfterDiscount))}
                    </div>
                  </div>
                </td>
              </tr>
              {!isPaid && (
                <tr className="border_dot_t">
                  <td colSpan={4} style={{ textAlign: "center", padding: 0 }}>
                    <div
                      className="display_sub"
                      style={{ height: "1.5rem", fontWeight: "bold" }}
                    >
                      Not Paid
                    </div>
                  </td>
                </tr>
              )}
              {isPaid && (
              <tr className="border_dot_t">
                <td
                  colSpan={2}
                  style={{ textAlign: "right", border: "", padding: 0 }}
                >
                  <div className="display_sub">
                    <div style={{ height: "1.5rem" }}>Received Total</div>
                    <div style={{ height: "1.5rem" }}>Discount Total</div>
                    {order?.payments.map((payment) => {
                      return (
                        <div
                          style={{
                            height: "1.5rem",
                            textWrap: "nowrap",
                            whiteSpace: "nowrap",
                          }}
                          key={payment.paymentId}
                        >
                          ({payment.paymentMethod})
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
                    <div style={{ height: "1.5rem" }}>
                      {currency === "$"
                        ? Formatter.formatCurrencyKH(receive * exchangeRate)
                        : `$${(Number(receive) / exchangeRate).toFixed(2)}`}
                    </div>
                    <div style={{ height: "1.5rem" }}>
                      {currency === "$"
                        ? Formatter.formatCurrencyKH(
                              Formatter.toKHR(total, exchangeRate) -
                                Formatter.toKHR(totalAfterDiscount, exchangeRate),
                            )
                        : `$${(Number(totalDiscount || 0) / exchangeRate).toFixed(2)}`}
                    </div>
                    {/* Display payment list from customer pay*/}
                    {order?.payments.map((payment) => {
                      const amount =
                        payment.currency === "KHR" && currency === "$"
                          ? Number(payment.amount) /
                            Number(payment.exchangeRate)
                          : Number(payment.amountUsd);
                      return (
                        <div
                          style={{ height: "1.5rem" }}
                          key={payment.paymentId}
                        >
                          {currency === "$"
                            ? Formatter.formatCurrencyKH(amount * exchangeRate)
                            : `$${(Number(amount) / exchangeRate).toFixed(2)}`}
                        </div>
                      );
                    })}

                    <div style={{ height: "1.5rem" }}>
                      {currency === "$"
                        ? Formatter.formatCurrencyKH(settled?.khr || 0)
                        : `$${(Number(change) / exchangeRate).toFixed(2)}`}
                    </div>
                  </div>
                </td>
                <td style={{ textAlign: "right", border: "none", padding: 0 }}>
                  <div className="display_sub">
                    <div style={{ height: "1.5rem" }}>
                      {formatForDisplay(Number(receiveUsdDisplay))}
                    </div>
                    <div style={{ height: "1.5rem" }}>
                      {totalDiscount
                        ? `${formatForDisplay(Number(totalDiscount))}`
                        : formatForDisplay(0)}
                    </div>
                    {order?.payments.map((payment, pIdx) => {
                      const amount = settledReceived
                        ? settledReceived.lines[pIdx]
                        : paymentUsdLines[pIdx].usd;
                      return (
                        <div
                          style={{ height: "1.5rem" }}
                          key={payment.paymentId}
                        >
                          {formatForDisplay(amount)}
                        </div>
                      );
                    })}

                    <div style={{ height: "1.5rem" }}>
                      {formatForDisplay(Number(change))}
                    </div>
                  </div>
                </td>
              </tr>
              )}
            </tbody>
          </table>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
          <div style={{ marginTop: 5 }}>
            <div
              style={{
                fontWeight: "bold",
                border: "dotted 1px #666",
                textAlign: "center",
                width: "100%",
                fontSize: 12,
              }}
            >
              Payment Method:{" "}
              {isPaid
                ? order?.payments.map((x) => x.paymentMethod).join(", ")
                : "Not Paid"}
            </div>
          </div>
          <div
            style={{
              width: "100%",
              textAlign: "center",
              fontSize: 12,
              fontStyle: "italic",
            }}
          >
            Thanks, Please come again!
          </div>
          <ReceiptFeedbackQr
            order={order.orderInfo}
            isPaid={isPaid}
            settings={setting?.data?.result}
          />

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
      </div>
    </>
  );
}
