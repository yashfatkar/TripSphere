"""Works out the price of a stay and the refund after a cancellation.

Money is always Decimal, never float. Each line is rounded once, and the total is
the sum of the rounded lines, so what the traveler sees always adds up.

Order for one room night:
  1. price set by the manager for that night, or base price x season
  2. x rate plan percent
  3. x busy-night percent, when most rooms are already sold
Then: + extra guests, - the larger discount (long stay or coupon), + tax.
"""

from datetime import date, datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from pydantic import AwareDatetime, BaseModel, Field

from .money import RULES, money, part

CHECK_IN_TIME = time(14, 0)


class Night(BaseModel):
    night: date
    price: Decimal | None = None
    sold: int = 0
    total: int = 1


class Season(BaseModel):
    start_on: date
    end_on: date
    percent: Decimal


class StayPrice(BaseModel):
    currency: str
    base_price: Decimal
    extra_guest_price: Decimal
    included_guests: int
    plan_percent: Decimal
    tax_percent: Decimal
    rooms: int = Field(ge=1)
    guests: int = Field(ge=1)
    nights: list[Night] = Field(min_length=1)
    seasons: list[Season] = []
    coupon_percent: Decimal | None = None


class PricedNight(BaseModel):
    night: date
    price: Decimal


class Quote(BaseModel):
    currency: str
    nights: list[PricedNight]
    rooms_total: Decimal
    extra_guests: Decimal
    discount: Decimal
    discount_reason: str | None
    tax: Decimal
    total: Decimal


def night_price(stay: StayPrice, n: Night) -> Decimal:
    if n.price is not None:
        price = n.price
    else:
        price = stay.base_price
        # If seasons overlap, the highest one counts.
        found = [s.percent for s in stay.seasons if s.start_on <= n.night <= s.end_on]
        if found:
            price = part(price, max(found))
    price = part(price, stay.plan_percent)
    busy = RULES["busy_night"]
    if n.total and n.sold * 100 >= busy["sold_percent"] * n.total:
        price = part(price, 100 + busy["extra_percent"])
    return money(price, stay.currency)


def quote(stay: StayPrice) -> Quote:
    cur = stay.currency
    nights = [PricedNight(night=n.night, price=night_price(stay, n)) for n in stay.nights]
    rooms_total = sum((n.price for n in nights), Decimal(0)) * stay.rooms
    extra = max(0, stay.guests - stay.included_guests * stay.rooms)
    extra_guests = money(stay.extra_guest_price * extra * len(nights), cur)

    long = RULES["long_stay"]
    offers = []
    if len(nights) >= long["nights"]:
        offers.append((Decimal(long["percent"]), "Long stay"))
    if stay.coupon_percent:
        offers.append((stay.coupon_percent, "Coupon"))
    percent, reason = max(offers, key=lambda o: o[0], default=(Decimal(0), None))
    before = rooms_total + extra_guests
    discount = money(part(before, percent), cur)
    tax = money(part(before - discount, stay.tax_percent), cur)
    return Quote(
        currency=cur, nights=nights, rooms_total=money(rooms_total, cur), extra_guests=extra_guests,
        discount=discount, discount_reason=reason, tax=tax, total=before - discount + tax,
    )  # fmt: skip


class CancelRequest(BaseModel):
    paid: Decimal = Field(ge=0)
    currency: str
    check_in: date
    timezone: str
    free_days: int | None
    fee_percent: Decimal = Field(ge=0, le=100)
    now: AwareDatetime


class CancelResult(BaseModel):
    started: bool
    free_until: datetime | None
    fee: Decimal
    refund: Decimal


def free_until(check_in: date, timezone: str, free_days: int | None) -> datetime | None:
    if free_days is None:
        return None
    # The hotel's own clock decides, wherever the traveler is.
    return datetime.combine(check_in - timedelta(days=free_days), CHECK_IN_TIME, ZoneInfo(timezone))


def cancel(req: CancelRequest) -> CancelResult:
    limit = free_until(req.check_in, req.timezone, req.free_days)
    started = req.now >= datetime.combine(req.check_in, CHECK_IN_TIME, ZoneInfo(req.timezone))
    if started:
        fee = req.paid
    elif limit and req.now < limit:
        fee = Decimal(0)
    else:
        fee = money(part(req.paid, req.fee_percent), req.currency)
    return CancelResult(started=started, free_until=limit, fee=fee, refund=req.paid - fee)
