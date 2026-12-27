import { Order } from "@/classes/order";
import { FEEDBACK_DAYS, FEEDBACK_QR_OPTION } from "@/lib/feedback";
import moment from "moment-timezone";
import QRCode from "react-qr-code";

/**
 * QR code inviting the customer to rate the visit, on the bill printed before
 * payment as well as on the receipt. Nothing is printed when the branch has it
 * off, or when a reprint is too old to be rated.
 */
export function ReceiptFeedbackQr({
  order,
  settings,
}: {
  order: Order;
  settings?: { option: string | null; value: string | null }[];
}) {
  const enabled =
    settings?.find((s) => s.option === FEEDBACK_QR_OPTION)?.value === "1";
  if (!enabled || !order.orderId) return null;
  if (
    order.paidAt &&
    moment(order.paidAt).isBefore(moment().subtract(FEEDBACK_DAYS, "days"))
  ) {
    return null;
  }

  const baseUrl = (
    process.env.NEXT_PUBLIC_BASE_URL || window.location.origin
  ).replace(/\/$/, "");
  const link = `${baseUrl}/feedback?order=${encodeURIComponent(order.orderId)}`;

  // Receipts are printed from an iframe, so inline styles only.
  return (
    <div style={{ textAlign: "center", fontSize: 12, marginTop: 5 }}>
      <div>សូមស្កេនដើម្បីវាយតម្លៃសេវាកម្មរបស់យើង</div>
      <div style={{ marginBottom: 5 }}>Scan to rate your visit</div>
      <QRCode
        value={link}
        size={256}
        style={{
          display: "block",
          margin: "0 auto",
          width: "30mm",
          height: "30mm",
        }}
      />
    </div>
  );
}
