# Running and fixing it

| Address | Shows |
| --- | --- |
| `/health` | The API is running |
| `/ready` | Database and pricing service |
| `/metrics` | Requests, errors, messages, failed refunds, payments to check |

Every reply has an `x-request-id`. Search for it in the logs of both services to follow one request.

## If something goes wrong

| Problem | Check | Fix |
| --- | --- | --- |
| Double booking feared, or wrong free rooms | Admin → **Room count check** compares counters with bookings | If it shows wrong rows, close those nights, then correct the counters from the bookings |
| Paid but not confirmed | The booking page; `docker compose logs worker` | The worker repairs it in 1 to 2 minutes. If not, `docker compose restart worker` |
| Payment with a wrong amount | **Problems** page | Compare with the provider, then mark as checked |
| Refund not done | **Problems** page shows the reason | Fix the provider, then **Try again** |
| "Prices are not available" | `docker compose logs pricing` | Restart it. Existing bookings still open, and nothing half-made is saved |
| Holds do not end | Is the worker running? | `docker compose restart worker` |

## Practise an outage

1. Set `PAYMENT_FAIL=true` in `.env`, then run `docker compose up -d`.
2. Cancel a paid booking. After 5 tries the refund shows under **Problems**.
3. Set it back to `false`, run `docker compose up -d`, and press **Try again** as support.

For the pricing service: `docker compose stop pricing`. Search gives a clear error, and bookings still open.

Write down what happened, the cause, who was affected, the fix and how to prevent it.

## Backup and restore

```
docker compose exec -T db pg_dump -U postgres -n tripsphere tripsphere > backup.sql
docker compose exec -T db psql -U postgres -c "CREATE DATABASE restored"
docker compose exec -T db psql -U postgres -d restored < backup.sql
```

Restore into a new database first and count the rows before you replace anything.

## Working together on Git

Work on a branch, open a pull request and merge only when checks are green. Turn on branch protection for `main`. Use clear commit names such as `feat: add coupon` or `fix: release rooms on cancel`. Tag releases, for example `git tag v1.0.0`. To go back online, redeploy an earlier commit in Render. Tables only move forward: fix them with a new migration file.
