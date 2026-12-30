"""Finds rooms that are free for every night, prices them and ranks the hotels.

Ranking ("recommended"), each part from 0 to 1, weights in rules.json:
  guest score  = score / 5 (3.5 is used for a hotel without a score)
  price        = cheapest price in the results / this price
  free cancel  = 1 if the traveler can still cancel for free, else 0
Nobody can pay for a higher place. Equal scores are ordered by name.
"""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Literal
from uuid import UUID

from psycopg import AsyncConnection
from pydantic import BaseModel, Field, model_validator

from .money import RULES
from .pricing import Night, Quote, Season, StayPrice, free_until, quote

MAX_NIGHTS = 30


class StayQuery(BaseModel):
    check_in: date
    check_out: date
    guests: int = Field(ge=1, le=20)
    rooms: int = Field(1, ge=1, le=5)
    coupon: str | None = Field(None, max_length=30)
    property_id: UUID | None = None
    rate_plan_id: UUID | None = None

    @model_validator(mode="after")
    def dates(self):
        if not 1 <= (self.check_out - self.check_in).days <= MAX_NIGHTS:
            raise ValueError(f"A stay must be 1 to {MAX_NIGHTS} nights")
        return self


class SearchQuery(StayQuery):
    destination: str = Field("", max_length=100)
    max_price: Decimal | None = Field(None, gt=0)
    min_stars: int | None = Field(None, ge=1, le=5)
    amenities: list[str] = Field([], max_length=10)
    sort: Literal["recommended", "price", "score"] = "recommended"


class Option(BaseModel):
    property_id: UUID
    room_type_id: UUID
    room_name: str
    beds: str
    max_guests: int
    rooms_left: int
    rate_plan_id: UUID
    plan_name: str
    breakfast: bool
    policy: str
    free_days: int | None
    fee_percent: Decimal
    free_until: datetime | None
    quote: Quote


class Found(BaseModel):
    id: UUID
    name: str
    city: str
    description: str
    scene: str
    stars: int
    guest_score: Decimal | None
    amenities: list[str]
    lat: float
    lng: float
    rank_score: float
    best: Option


async def coupon_percent(conn: AsyncConnection, code: str | None) -> Decimal | None:
    if not code:
        return None
    cur = await conn.execute(
        "SELECT percent FROM coupons WHERE code = %s AND active AND valid_until >= current_date",
        (code.strip().upper(),),
    )
    row = await cur.fetchone()
    if not row:
        raise ValueError("This coupon is not valid")
    return row["percent"]


async def find_options(conn: AsyncConnection, q: StayQuery, where: str = "TRUE", params: dict | None = None):
    """Every free room type with every active rate plan, cheapest first."""
    discount = await coupon_percent(conn, q.coupon)
    cur = await conn.execute(
        f"""SELECT p.id AS property_id, p.name, p.city, p.description, p.scene, p.stars, p.guest_score, p.amenities,
              p.lat, p.lng, p.timezone, p.currency, p.tax_percent, r.id AS room_type_id, r.name AS room_name, r.beds,
              r.base_price, r.extra_guest_price, r.included_guests, r.max_guests,
              min(n.rooms_total - n.held - n.booked) AS rooms_left,
              json_agg(json_build_object('night', n.night, 'price', n.price::text, 'sold', n.held + n.booked,
                'total', n.rooms_total) ORDER BY n.night) AS nights
            FROM properties p JOIN room_types r ON r.property_id = p.id
            JOIN room_nights n ON n.room_type_id = r.id AND n.night >= %(check_in)s AND n.night < %(check_out)s
            WHERE p.status = 'published' AND r.max_guests * %(rooms)s >= %(guests)s
              AND %(check_in)s::date >= (now() AT TIME ZONE p.timezone)::date
              AND (%(property_id)s::uuid IS NULL OR p.id = %(property_id)s) AND {where}
            GROUP BY p.id, r.id
            HAVING count(*) = %(nights)s AND NOT bool_or(n.closed)
              AND min(n.rooms_total - n.held - n.booked) >= %(rooms)s""",
        {**q.model_dump(), "nights": (q.check_out - q.check_in).days, **(params or {})},
    )
    rooms = await cur.fetchall()
    cur = await conn.execute(
        """SELECT rp.*, c.name AS policy, c.free_days, c.fee_percent FROM rate_plans rp
           JOIN cancellation_policies c ON c.id = rp.policy_id
           WHERE rp.active AND rp.room_type_id = ANY(%s) AND (%s::uuid IS NULL OR rp.id = %s)""",
        ([r["room_type_id"] for r in rooms], q.rate_plan_id, q.rate_plan_id),
    )
    plans = await cur.fetchall()
    cur = await conn.execute(
        "SELECT * FROM seasons WHERE property_id = ANY(%s) AND start_on < %s AND end_on >= %s",
        ([r["property_id"] for r in rooms], q.check_out, q.check_in),
    )
    seasons = await cur.fetchall()

    found = []
    for r in rooms:
        for plan in (x for x in plans if x["room_type_id"] == r["room_type_id"]):
            price = quote(
                StayPrice(
                    **{k: r[k] for k in ("currency", "base_price", "extra_guest_price", "included_guests", "tax_percent")},
                    plan_percent=plan["price_percent"],
                    rooms=q.rooms,
                    guests=q.guests,
                    nights=[Night(**n) for n in r["nights"]],
                    seasons=[Season(**s) for s in seasons if s["property_id"] == r["property_id"]],
                    coupon_percent=discount,
                )
            )
            option = Option(
                **{k: r[k] for k in ("property_id", "room_type_id", "room_name", "beds", "max_guests", "rooms_left")},
                **{k: plan[k] for k in ("breakfast", "policy", "free_days", "fee_percent")},
                rate_plan_id=plan["id"],
                plan_name=plan["name"],
                free_until=free_until(q.check_in, r["timezone"], plan["free_days"]),
                quote=price,
            )
            found.append((r, option))
    return sorted(found, key=lambda f: f[1].quote.total)


def rank(best: list[tuple[dict, Option]], sort: str) -> list[Found]:
    if not best:
        return []
    weights = RULES["ranking"]
    cheapest = min(o.quote.total for _, o in best)
    now = datetime.now(timezone.utc)
    out = []
    for r, o in best:
        score = (
            weights["guest_score"] * (r["guest_score"] or Decimal("3.5")) / 5
            + weights["price"] * cheapest / o.quote.total
            + weights["free_cancellation"] * (1 if o.free_until and o.free_until > now else 0)
        )
        shown = {k: r[k] for k in Found.model_fields if k in r}
        out.append(Found(**shown, id=r["property_id"], rank_score=round(float(score), 4), best=o))
    keys = {
        "recommended": lambda f: (-f.rank_score, f.name),
        "price": lambda f: (f.best.quote.total, f.name),
        "score": lambda f: (-(f.guest_score or 0), f.name),
    }
    return sorted(out, key=keys[sort])


async def search(conn: AsyncConnection, q: SearchQuery) -> list[Found]:
    text = q.destination.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    options = await find_options(
        conn,
        q,
        """(p.city ILIKE %(text)s OR p.name ILIKE %(text)s)
           AND (%(min_stars)s::int IS NULL OR p.stars >= %(min_stars)s) AND p.amenities @> %(amenities)s::text[]""",
        {"text": f"%{text}%"},
    )
    best: dict[UUID, tuple[dict, Option]] = {}
    for r, o in options:  # cheapest first, so the first one per hotel is its best price
        best.setdefault(o.property_id, (r, o))
    kept = [b for b in best.values() if q.max_price is None or b[1].quote.total <= q.max_price]
    return rank(kept, q.sort)


async def destinations(conn: AsyncConnection, days: int = 30) -> list[dict]:
    """Per city: bookings and money from the last days, and how full the next days are."""
    since = timedelta(days=days)
    cur = await conn.execute(
        """SELECT p.city, count(DISTINCT p.id)::int AS hotels,
             (SELECT count(*)::int FROM reservations v JOIN properties x ON x.id = v.property_id
               WHERE x.city = p.city AND v.status IN ('confirmed','completed') AND v.created_at > now() - %(since)s) AS bookings,
             (SELECT coalesce(sum(v.total), 0) FROM reservations v JOIN properties x ON x.id = v.property_id
               WHERE x.city = p.city AND v.status IN ('confirmed','completed') AND v.created_at > now() - %(since)s) AS revenue,
             coalesce(round(100.0 * sum(n.booked) / nullif(sum(n.rooms_total), 0), 1), 0) AS filled_percent
           FROM properties p LEFT JOIN room_types r ON r.property_id = p.id
           LEFT JOIN room_nights n ON n.room_type_id = r.id AND n.night >= current_date AND n.night < current_date + %(days)s
           WHERE p.status = 'published' GROUP BY p.city ORDER BY revenue DESC, p.city""",
        {"since": since, "days": days},
    )
    return await cur.fetchall()
