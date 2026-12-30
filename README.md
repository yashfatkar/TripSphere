# TripSphere

A hotel booking site. Travelers search, compare rooms, book and pay in a sandbox. Hotels manage rooms and prices.

## Start it

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/).

```
cp .env.example .env
docker compose up -d --build
```

On Windows Command Prompt use `copy .env.example .env`. Then open **http://localhost:4902**.
If that port is taken, change `WEB_PORT` in `.env` and run `docker compose up -d` again.

Tables and sample data are added on the first start. All sample people use the password `Demo@1234`:

| Email | Role | Can do |
| --- | --- | --- |
| traveler@demo.test | Traveler | Search, book, pay, cancel, plan |
| manager@demo.test | Hotel manager | Two hotels in Goa: rooms, prices, calendar |
| manager2@demo.test | Hotel manager | All the other hotels |
| support@demo.test | Support agent | Find any booking, remove fees, fix refunds |
| admin@demo.test | Administrator | Approve hotels, people, coupons, numbers |

Stop with `docker compose down`. Add `-v` to delete the data too.

## Five-minute demo

1. **Visitor:** search `Goa`, open Palm Shore Resort, try the coupon `WELCOME5`, choose a room.
2. **Traveler:** sign in, fill in the phone number, **Hold this room**. Try *Test: card declined*, then **Pay now**.
3. **Traveler:** open **My plan**, then the booking. See the refund amount and cancel.
4. **Manager** (private window): open a hotel, see the calendar, close a night. Search again: the room is gone.
5. **Admin:** see the numbers and *Room count check: All correct*.

## Parts

| Folder | What it is |
| --- | --- |
| `apps/web` | Screens: Next.js, React, TypeScript, Tailwind, TanStack Query |
| `apps/api` | Main API: Express, TypeScript. Sign-in, bookings, payments, refunds |
| `services/pricing` | Python FastAPI: prices, cancellation fees, search and ranking |
| `apps/api/migrations` | PostgreSQL tables |
| `e2e` | Tests in a real browser |

More: [how it works](docs/architecture.md) and [running and fixing it](docs/operations.md). API pages are at `/docs` while it runs. For Postman, import `docs/postman_collection.json`.

## Work on it without Docker

You need Node 22, Python 3.13 and PostgreSQL 16 with a database named `tripsphere`
(user `postgres`, password `postgres`, or set `DATABASE_URL`).

```
npm install
python3 -m venv .venv && .venv/bin/pip install -r services/pricing/requirements-dev.txt
npm run migrate && npm run seed

# three terminals
cd services/pricing && ../../.venv/bin/uvicorn app.main:app --port 8001
npm run dev -w apps/api
npm run dev -w apps/web        # open http://localhost:3000
```

## Tests

Create a database named `tripsphere_test` first.

```
cd services/pricing && ../../.venv/bin/pytest         # Python
PYTHON=$PWD/.venv/bin/python npm test                 # API and screens, from the main folder
npm run build && npx playwright install chromium
PYTHON=$PWD/.venv/bin/python npm run e2e              # real browser
```

GitHub runs all of these on every push (`.github/workflows/ci.yml`).

## Put it online

1. Push this folder to GitHub.
2. In Render choose **New → Blueprint** and pick the repository. It reads `render.yaml`.
3. Paste a PostgreSQL address into `DATABASE_URL`. An existing database is fine, because all tables stay in their own `tripsphere` schema. Use the direct address, not a "pooled" one.

The free plan sleeps when unused, so the first page can take about a minute. The online copy uses sample passwords: do not put real data in it.

## What is only a sample

- Payments and refunds are pretend. No card number is asked for and no money moves.
- Emails are pretend. Messages show inside the app only.
- Place search is a fixed list of eight cities. The other hotel system is a signed test address (`/webhooks/inventory`).
- Hotels and guest scores are made up. Pictures are drawings, not photos.
- Sample hotels all use Indian time and rupees. The price rules also handle other time zones and currencies.
- Redis is only a short-term cache. Waiting messages and refunds are kept in PostgreSQL.
