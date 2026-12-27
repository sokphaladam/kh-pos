# kh-pos: Customer Feedback Implementation Plan

## 1. Goal

A customer scans a QR code on the receipt, rates the visit on their phone, and the shop sees the result in kh-pos. It must work when the shop's local server is offline.

**Assumptions to confirm** (written without seeing the kh-pos code):

- The database is MySQL.
- Sales already sync from the local server to the online server.
- The online server has a public HTTPS domain.

## 2. Main design decision

The **online server** receives and stores all feedback. The **local server** only prints the QR code and, if wanted, downloads results.

The QR code holds a **signed token**, not a token saved in the database first. This matters because a customer may scan the receipt before the sale has synced. With a signed token, the online server can check that the receipt is genuine without having the sale yet.

```
LOCAL SERVER                       ONLINE SERVER
Sale completed
  -> sign token (no internet)
  -> print QR on receipt
                    customer scans on own phone
                                -> open feedback page
                                -> check signature and expiry
                                -> save feedback
                                -> Telegram alert if 1-2 stars
Sale syncs (now or later) ----> feedback matched by sale_uuid
Local pulls feedback <--------- GET /api/sync/feedback (optional)
```

The local server always starts the connection, so the shop needs no public IP or open port.

## 3. Database changes

### Sales table (local and online)

Each sale needs a `sale_uuid` created at the time of sale and kept the same on both servers. Do not use the auto-increment ID: two shops can both have sale number 100.

```sql
-- Change "sales" to your real table name.
ALTER TABLE sales ADD COLUMN sale_uuid CHAR(32) NULL UNIQUE;
```

If kh-pos already has a UUID for syncing sales, use that instead.

### Online server

```sql
CREATE TABLE feedback_branch_keys (
  branch_id INT UNSIGNED PRIMARY KEY,
  secret_encrypted VARBINARY(255) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE customer_feedback (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  branch_id INT UNSIGNED NOT NULL,
  sale_uuid CHAR(32) NOT NULL,
  rating TINYINT UNSIGNED NOT NULL,
  tags JSON NULL,
  comment VARCHAR(1000) NULL,
  phone VARCHAR(20) NULL,
  status ENUM('new','in_progress','resolved') NOT NULL DEFAULT 'new',
  manager_note VARCHAR(1000) NULL,
  submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_feedback_sale (branch_id, sale_uuid),
  KEY idx_feedback_report (branch_id, submitted_at),
  KEY idx_feedback_sync (branch_id, updated_at)
);
```

- `branch_id` must be unique across all shops.
- Use `utf8mb4` so Khmer text saves correctly.
- Do not add a foreign key to sales, because feedback can arrive before the sale does.
- Get the cashier and invoice number by joining on `branch_id` and `sale_uuid`.

## 4. QR token

Contents: branch ID, sale UUID, issue time and an HMAC-SHA256 signature. The result is 54 characters, short enough for a receipt QR code.

Each branch has its own random 32-byte secret. If one shop's secret leaks, only that branch is affected.

Node.js example (the same logic works in PHP, C# and others):

```js
const crypto = require("crypto");

function sign(body, secret) {
  return crypto
    .createHmac("sha256", secret)
    .update(body)
    .digest()
    .subarray(0, 16);
}

// LOCAL SERVER: runs when the sale completes
function createToken({ branchId, saleUuid, secret, now = Date.now() }) {
  const body = Buffer.alloc(24);
  body.writeUInt32BE(branchId, 0);
  Buffer.from(saleUuid, "hex").copy(body, 4); // 32 hex characters
  body.writeUInt32BE(Math.floor(now / 1000), 20);
  return Buffer.concat([body, sign(body, secret)]).toString("base64url");
}

// ONLINE SERVER: getSecret(branchId) returns a Buffer or null
function verifyToken(token, getSecret, now = Date.now()) {
  if (!/^[A-Za-z0-9_-]{54}$/.test(token))
    return { ok: false, reason: "invalid" };
  const raw = Buffer.from(token, "base64url");
  if (raw.toString("base64url") !== token)
    return { ok: false, reason: "invalid" };
  const body = raw.subarray(0, 24);
  const branchId = body.readUInt32BE(0);
  const secret = getSecret(branchId);
  if (
    !secret ||
    !crypto.timingSafeEqual(raw.subarray(24), sign(body, secret))
  ) {
    return { ok: false, reason: "invalid" };
  }
  const age = Math.floor(now / 1000) - body.readUInt32BE(20);
  if (age < -86400) return { ok: false, reason: "invalid" }; // allows 1 day clock error
  if (age > 7 * 86400) return { ok: false, reason: "expired" };
  return { ok: true, branchId, saleUuid: body.subarray(4, 20).toString("hex") };
}

module.exports = { createToken, verifyToken };
```

QR link: `https://YOUR-DOMAIN/f/{token}`

## 5. API (online server)

| Method and path             | Used by          | Purpose                                             |
| --------------------------- | ---------------- | --------------------------------------------------- |
| `GET /f/{token}`            | Customer         | Show the form, or an expired / already sent message |
| `POST /api/public/feedback` | Customer         | Check the token again and save                      |
| `GET /api/feedback`         | Manager login    | List with date, branch and rating filters           |
| `PATCH /api/feedback/{id}`  | Manager login    | Change status, add a note                           |
| `GET /api/sync/feedback`    | Local server key | Download changes for its own branch (optional)      |

Rules for the public POST:

- Rating must be 1 to 5. Accept only known tags. Limit the comment to 1,000 characters.
- Take the branch and sale from the token, never from form fields.
- If feedback already exists for the sale, show "already received" and do not overwrite it.
- Rate limit by token and IP. Keep the IP limit generous, because customers on shop Wi-Fi share one IP.

## 6. Screens

**Customer page** (mobile, Khmer first, English switch)

1. Shop name and 1 to 5 stars
2. Tags: service, price, quality, cleanliness, waiting time
3. Optional comment
4. Optional phone number, with the text "only if you want us to contact you"
5. Thank-you message

**kh-pos admin**

- Average rating and number of responses, by branch, cashier and date
- Response rate: feedback received / receipts printed with a QR code
- List of low ratings with status and manager note
- Show "Sale not synced yet" when the sale is missing online

**Receipt**

- QR code under the total, with a short Khmer invitation
- On/off setting per branch

## 7. Telegram alert

Send an alert for ratings of 1 or 2 with branch, rating, comment and a link to the admin page. Leave out the customer's phone number. Save the feedback first and send the alert afterwards, so a Telegram failure never loses feedback.

## 8. Security checklist

- [ ] The public page never connects to the local server
- [ ] Branch secrets are encrypted online and never sent to the browser
- [ ] Each local server's sync key can read only its own branch
- [ ] Comments are escaped when shown in admin (prevents script injection)
- [ ] Database queries use parameters
- [ ] Phone numbers are visible to managers only

## 9. Build order

**Phase 1: working version**

- [ ] Add or confirm `sale_uuid` on both servers
- [ ] Create the online tables and branch secrets
- [ ] Add token signing to the local server and QR printing to the receipt
- [ ] Build the customer page and submit API
- [ ] Build a simple admin list

**Phase 2: useful for managers**

- [ ] Telegram alerts
- [ ] Reports by branch, cashier and date
- [ ] Status and manager notes

**Phase 3: only if needed**

- [ ] Download feedback to the local server for offline viewing

For Phase 3, pull by `updated_at` with a few minutes of overlap, and update existing rows by `branch_id` and `sale_uuid`. Managers can use the online admin until then.

## 10. Tests before launch

| Test                                                 | Expected result                         |
| ---------------------------------------------------- | --------------------------------------- |
| Shop offline, print a receipt, scan with mobile data | Feedback saves                          |
| Sale syncs after the feedback                        | Invoice and cashier appear              |
| Change one character of the token                    | Rejected                                |
| Submit twice, or tap Send twice quickly              | Only one record                         |
| Open a receipt older than 7 days                     | Expired message                         |
| Two shops with the same invoice number               | Feedback stays separate                 |
| Khmer comment                                        | Displays correctly                      |
| Telegram unavailable                                 | Feedback still saves                    |
| Print on the real receipt printer                    | QR scans on both an old and a new phone |

Start with **one branch** for a week or two, then turn it on for the others.
