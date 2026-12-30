# How it works

```mermaid
flowchart LR
  B[Browser] -->|HTTPS, one address| A[API and web pages: Express]
  A --> P[(PostgreSQL)]
  A -->|service key| T[Pricing and search: FastAPI]
  T -->|only reads| P
  W[Worker] --> P
  A -.-> R[(Redis cache)]
```

**Who owns what.** The API writes every table. The Python service only reads and calculates. The browser never talks to Python directly.

## Booking status

```mermaid
stateDiagram-v2
  [*] --> held: rooms kept for 10 minutes
  held --> confirmed: payment received
  held --> expired: not paid in time
  held --> cancelled
  confirmed --> cancelled: fee by rule
  confirmed --> completed: after check-out
```

`move` in `reservations.ts` is the only code that changes a status.

## Main tables

```mermaid
erDiagram
  users ||--o{ properties : manages
  properties ||--|{ room_types : has
  properties ||--o{ seasons : "price by date"
  room_types ||--|{ room_nights : "one row per night"
  room_types ||--|{ rate_plans : has
  cancellation_policies ||--o{ rate_plans : "rule of"
  users ||--o{ reservations : books
  room_types ||--o{ reservations : "is booked in"
  reservations ||--|{ guests : for
  reservations ||--o{ payments : "paid by"
  payments ||--o| refunds : "given back by"
  reservations ||--o{ reservation_events : history
  users ||--o{ itinerary_items : plans
```

## How double booking is stopped

`room_nights` has one row for each room type and night: `rooms_total`, `held`, `booked`.

1. **Lock.** A booking locks its nights in date order. A second traveler waits, then sees the new number.
2. **Check.** Every night must be open and have enough free rooms.
3. **Database rule.** `CHECK (held + booked <= rooms_total)` refuses overbooking even if the program has a mistake.

All code locks in the same order: the booking first, then its nights by date. So two people can never block each other forever. Check-out day is not a night, so another guest can arrive that day.

## One journey: from click to confirmed

1. The page shows prices from Python. The traveler chooses one and sends it with an `Idempotency-Key`.
2. The API asks Python for the price again. If it changed, the traveler sees the new price first.
3. In one transaction it locks the nights, adds the hold and saves the exact price lines.
4. The payment provider sends a **signed** message. The API checks the signature, the amount and the event id.
5. In one transaction the booking becomes confirmed, `held` becomes `booked`, and an email is queued.

## Payment problems

| Problem | What happens |
| --- | --- |
| Same message twice | The event id is saved, so the second one does nothing |
| Message lost | The worker asks the provider about payments older than 60 seconds |
| Paid after the hold ended | The full amount is refunded automatically |
| Wrong amount | The booking is not confirmed. Support sees it under **Problems** |
| Refund fails | 5 tries with longer waits, then support can press **Try again** |

## Price rules

One night = (manager's price, or base price × season) × plan % × 110% if 80% of the rooms are already sold.
Then: + extra guests − the **larger** of long-stay (7 nights, 10%) or coupon + tax.

Money uses `Decimal`, never float. Each line is rounded once (0.005 goes up) and the total is the sum of the lines. Numbers are in `services/pricing/app/rules.json`.

Cancellation time follows the **hotel's** clock: check-in day 14:00, minus the free days. The rule is copied into each booking, so later changes do not affect it.

## Search order

"Recommended" = 50% guest score + 35% price + 15% free cancellation. A hotel without a score counts as 3.5 of 5. Hotels cannot pay for a better place.

## Who sees what

| Role | Bookings |
| --- | --- |
| Traveler | Only their own |
| Manager | Only their hotels, with guest names but no phone, email or payments |
| Support, admin | All |

"Not yours" gives the same answer as "not found". Booking codes are random, and a code alone opens nothing.

## Choices and reasons

| Choice | Reason |
| --- | --- |
| One counter row per night | Simple to lock and check, and fast to search |
| A hold is a booking with a status | One table to keep correct instead of two |
| Plain SQL, no ORM | Row locks and CHECK rules are the heart of this app, and SQL shows them clearly |
| Messages and refunds wait in PostgreSQL | They are saved together with the change, so none is lost |
| Short token in memory, refresh token in an HttpOnly cookie | Page scripts cannot read the long-lived token |
