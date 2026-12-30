# Customer feedback

**Status:** Phases 1 and 2 are built on branch `feature/customer-feedback`. The migrations have not been run and nothing is deployed yet.

A customer scans a QR code on the bill or receipt and rates the visit on their phone. The shop sees the result in kh-pos.

## How it works

```
Bill is printed before payment, or receipt after it
  -> it has a QR code (if the branch has it turned on)
  -> customer opens /feedback?order=<order_id>
  -> server checks the order: not cancelled or refunded, not older than 7 days, not rated yet by this device
  -> feedback is saved
  -> managers see it under Order Management > Customer Feedback
```

### Why there is no signed token

The first version of this plan had a signed token, a secret per branch and a sync API, because it assumed a local server in each shop. kh-pos uses one online database, so none of that is needed:

- The sale is already on the server when its receipt prints.
- `customer_order.order_id` is a random UUID, so the link can't be guessed.

If the local server in `step-3-local-server-plan.md` is ever built, a receipt could be scanned before its sale has synced. Signed tokens would be worth adding then.

## Rules

- One response per device for each order, enforced by a unique key on `order_id` and `device_id`. Everyone at a table can rate the same bill from their own phone.
- The device is a random ID kept in the browser. Another browser, private mode or cleared site data counts as a new device, so an order takes at most 20 responses.
- Up to 3 photos are optional. The phone shrinks them to JPEG, which also removes the location, and they are sent with the form.
- An order can be rated before it is paid, and until 7 days after payment (7 days after ordering while unpaid). Cancelled and refunded orders can't be rated.
- The bill and the receipt carry the same QR code, so a device can rate only one of them.
- Rating is 1 to 5. Topics, comment (up to 1,000 characters) and phone number are optional.
- The branch comes from the order, never from the form.
- Rate limits per minute: 60 submissions per IP (customers on shop Wi-Fi share one) and 10 per order. They are kept in memory, so each app instance counts separately.

## Database

`20261228090000_create_customer_feedback.ts`

- Creates `customer_feedback`. Columns are listed in `.github/ai/DATABASE_SCHEMA.md`.
- Adds the setting `FEEDBACK_QR` to every branch, off by default. New branches get it too.

`20261228100000_add_follow_up_to_customer_feedback.ts`

- Adds `status`, `manager_note`, `handled_by` and `handled_at`.
- Adds the setting `FEEDBACK_TELEGRAM_CHAT` to every branch, empty (off) by default.

`20261229090000_add_device_and_photos_to_customer_feedback.ts`

- Adds `device_id` and `photos`, and replaces the unique key on `order_id` with one on `order_id` and `device_id`.
- Adds `tag_list`, a text copy of `tags` kept by the database, and the index `idx_customer_feedback_list`. Together they let the admin list count a period without reading the table.

`20261230090000_add_feedback_tags_setting.ts`

- Adds the setting `FEEDBACK_TAGS` to every branch, empty by default, which means the built-in topics.

`20261231090000_add_deleted_to_customer_feedback.ts`

- Adds `deleted_at` and `deleted_by`, and replaces the list index with `idx_customer_feedback_active`, which also holds `deleted_at`.
- Run it before deploying the code: the admin page filters on `deleted_at`.

## Topics

- Each branch edits its own list in Settings > Feedback Topics, with an English and a Khmer name. The limit is 15.
- Feedback stores the topic's id, so renaming a topic also changes it on older feedback.
- A removed topic is only marked `removed` in the setting, because older feedback and the summary still need its name.

## Performance

Tested on a local MySQL 8.0 with a 128 MB buffer pool, 1 million orders and 1 million responses (600,000 in one branch).

- Totals are counted in the database. Don't load a period's responses into the app: with that approach the year report did not finish and blocked every other request.
- Queries on `customer_feedback` by branch and date should only filter, group and count columns in `idx_customer_feedback_active`. Any other column makes MySQL read the whole table for long periods.
- The cashier report looks up one payment per response. It is cancelled after 10 seconds, and the page then asks for a shorter period. In the test that was roughly 37,000 responses.
- Each report uses one database connection at a time, because the app has only 10.
- The submit route refuses floods and requests over about 8 MB before reading them. Photo uploads give up after 20 seconds and the customer can send without photos.

## API

- `GET /api/public/feedback?order=<id>&device=<id>`: shop name, topics, and whether the form is open
- `POST /api/public/feedback`: save a response
- `GET /api/feedback`: admin list and summary for the current branch; needs `read` on the `feedback` permission
- `PUT /api/feedback/<id>`: status and manager note; needs `update`
- `DELETE /api/feedback/<id>`: soft delete; needs `delete`. The customer's device still can't rate that order again, and the photos stay in storage
- `GET /api/feedback/export`: the filtered list as an Excel file; needs `read`. Up to 2,000 responses and 40 MB of pictures (shrunk to 800 px), newest first. A photo past that, or one that can't be loaded, is a link
- `GET /api/feedback/report`: totals by cashier and by branch; needs `read`

## Screens

- **Receipt:** all four templates print the QR code, on the bill before payment and on the receipt. Reprints older than 7 days leave it out.
- **Customer page:** Khmer by default, with an English switch.
- **Admin summary:** average rating compared with the previous period, responses, paid orders, low ratings (1 or 2 stars), ratings chart and topics.
- **Admin list:** comment, topics, photos, phone, invoice, table, service type, items, staff, cashier and bill total. Filter by date, rating and status.
- **Follow-up:** each response is new, in progress or resolved, with an internal note and who changed it last.
- **Reports tab:** responses, average, low and unresolved ratings, by cashier for the current branch and by branch. Only Owners and main-branch users see the branch comparison. The cashier is whoever took the first payment.

There is no response-rate percentage: customers can rate days after paying, so a short date range could show more than 100%.

## Telegram alerts

- Ratings of 1 or 2 stars send a Khmer message to the branch's chat: rating, branch, invoice, topics, comment, number of photos and a link to the admin page. It says when the customer left a phone number, but not the number. Photos and text arrive as one post. The photo files are uploaded to Telegram, not linked. When the text is over Telegram's 1024-character caption limit, or Telegram refuses the post, the text goes first and the photos follow as replies.
- It is sent after the feedback is saved and the customer has their reply. If Telegram fails, the error goes to the server log and nothing is retried.
- The bot token is the environment variable `TELEGRAM_BOT_TOKEN`. Don't store it in the `setting` table: the public invoice API returns those settings to anyone with a valid invoice link.

To set it up:

1. Create a bot with @BotFather and set `TELEGRAM_BOT_TOKEN` on the server. With Docker Compose it must also be listed under `environment` in `docker-compose.yml`, then the stack redeployed.
2. Add the bot to the branch's Telegram group.
3. Put the group's chat ID in Settings > Feedback Telegram Alert, press **Test send** to check it, then save.
4. Send a 1-star test rating.

## Privacy

- Phone numbers are shown only to users with the `feedback` permission. The API checks this as well as the page.
- Photos are stored in the public `images` bucket under `feedback/` with a random name. Anyone who has a photo's link can open it.
- The public submit route doesn't use `withAuthApi`, because that wrapper copies the request body, including the phone number, into the activity log.

## Main files

- `src/classes/customer-feedback.ts`: rules and queries
- `src/classes/feedback-report.ts`, `src/classes/feedback-alert.ts`: reports and Telegram alerts
- `src/classes/feedback-photos.ts`, `src/lib/shrink-photo.ts`: checking, storing and shrinking photos
- `src/lib/feedback.ts`: topics, the 7-day limit and other constants
- `src/components/gui/feedback/`: customer page and admin page
- `src/components/gui/pos/print/receipt-feedback-qr.tsx`: QR code on the receipt

## Going live

- [ ] Check which database `DB_MAIN` points to, then run `npm run migrate`
- [ ] Set `NEXT_PUBLIC_BASE_URL` to the public address for the build, because the QR link uses it
- [ ] Deploy to stage, after the migration
- [ ] Give managers the `feedback` permission (`read`, plus `update` for follow-up and `delete` to remove feedback)
- [ ] Set up Telegram alerts (see above)
- [ ] Turn on Settings > Feedback QR for one branch
- [ ] Print a bill and a receipt on the real printer and scan them with an old and a new phone
- [ ] Repeat for production, one branch for a week or two before the others
