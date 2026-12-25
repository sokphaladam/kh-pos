# Step 3: Cashier PC as local server

**Status:** proposal, not started. Build it only if the restaurant's internet really disconnects.

If the problem is only slowness at busy hours, Steps 1 and 2 should fix most of it:

- **Step 1:** faster "Send to kitchen" and pricing on the server (branch `perf/send-to-kitchen`).
- **Step 2:** instant taps, with a save queue on each device. Staff can keep adding items during a short disconnection, but kitchen and payment still need the connection.

## How it works

```
Staff devices --Wi-Fi--> Cashier PC (this app + MySQL) --internet, in background--> Cloud
```

The branch keeps working without internet. The cashier PC sends its data to the cloud when the connection is back.

## Who owns the data

Each type of data is changed in one place only, to avoid conflicts.

| Data | Owner | Other side |
|---|---|---|
| Orders, payments, shifts, invoice numbers | Cashier PC | Read-only in the cloud |
| Products, prices, promotions, users, settings | Cloud | Read-only at the branch |
| Stock | Both | Sync movements (+/-), never the final quantity |
| QR `/menu` orders | Arrive in the cloud | Collected by the cashier PC |

## Plan

### 1. Measure first (1-2 weeks)
- [ ] Log failed and slow requests per branch.
- [ ] Count how often the internet goes down, and for how long.
- [ ] Compare with the cost of a backup 4G router, which may be enough.
- [ ] **Decide:** if there are few disconnections, stop here.

### 2. Set up the cashier PC
- [ ] Run the app and MySQL as services that start automatically.
- [ ] Fixed local IP, UPS and daily backups.
- [ ] A real domain with HTTPS that points to the local IP.

### 3. Send data up
- [ ] Add an `outbox` table. Save each change and its `outbox` row in the same transaction.
- [ ] A worker sends rows to the cloud in order, and retries when offline.
- [ ] The cloud saves the same row only once, even if it arrives twice (reuse Step 2's unique action IDs).

### 4. Bring data down
- [ ] Pull products, prices, promotions, users and settings regularly.
- [ ] Make them read-only at the branch.

### 5. Handle the difficult parts
- [ ] **Stock:** sync movements in both directions.
- [ ] **QR `/menu` orders:** the cashier PC collects them from the cloud. They stop while the internet is down.
- [ ] **Invoice numbers:** only the cashier PC creates them for its branch.
- [ ] **Cloud screens:** the branch's open orders are read-only, and reports show the last sync time.

### 6. Add monitoring
- [ ] Show the last sync time and unsent count for each branch.
- [ ] Send an alert when sync stops.

### 7. Test at one branch
- [ ] Unplug the internet during service and keep working.
- [ ] Reconnect, then compare orders, payments and stock with the cloud.
- [ ] Practise switching back to the cloud version.
- [ ] Practise replacing the cashier PC with the spare.

## Risks

- **The cashier PC breaks:** the whole branch stops, and unsynced orders can be lost. Needs a spare PC and a practised recovery.
- **More support work:** every branch becomes a server to update and look after.
- **Different versions:** a branch may run an older app version than the cloud, so sync must accept both.

## Questions to answer

1. How often does the internet go down at the restaurant, and for how long?
2. Which branch would test it first?
3. Who looks after the cashier PC (updates, backups, repairs)?
4. Is it acceptable that QR `/menu` orders stop while the internet is down?

## Recommended order

1. Test Step 1 on stage.
2. Build Step 2, and add the measuring from item 1 at the same time.
3. Use the measurements to decide on Step 3.
