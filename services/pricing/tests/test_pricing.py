from datetime import date, datetime, timedelta, timezone
from decimal import Decimal as D

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.main import app
from app.money import money
from app.pricing import CancelRequest, Night, Season, StayPrice, cancel, quote
from app.search import SearchQuery

client = TestClient(app)  # used without "with", so no database is needed
KEY = {"x-service-key": settings.service_key}
DAY = date(2027, 3, 1)


def stay(nights=2, night=None, **over):
    base = dict(
        currency="INR", base_price="1000", extra_guest_price="300", included_guests=2, plan_percent=100,
        tax_percent=12, rooms=1, guests=2,
        nights=[Night(night=DAY + timedelta(days=i), **(night or {})) for i in range(nights)],
    )  # fmt: skip
    return StayPrice(**{**base, **over})


def test_simple_stay():
    q = quote(stay())
    assert (q.rooms_total, q.tax, q.total) == (D("2000.00"), D("240.00"), D("2240.00"))


def test_season_changes_only_its_own_nights():
    q = quote(stay(3, seasons=[Season(start_on=DAY + timedelta(days=1), end_on=DAY + timedelta(days=1), percent=150)]))
    assert [n.price for n in q.nights] == [D("1000.00"), D("1500.00"), D("1000.00")]


def test_manager_price_beats_the_season():
    q = quote(stay(1, {"price": "777"}, seasons=[Season(start_on=DAY, end_on=DAY, percent=200)]))
    assert q.rooms_total == D("777.00")


def test_busy_nights_cost_more():
    assert quote(stay(1, {"sold": 8, "total": 10})).rooms_total == D("1100.00")
    assert quote(stay(1, {"sold": 7, "total": 10})).rooms_total == D("1000.00")


def test_extra_guests_are_counted_over_all_rooms():
    assert quote(stay(2, guests=3)).extra_guests == D("600.00")
    assert quote(stay(2, guests=4, rooms=2)).extra_guests == 0


def test_only_the_larger_discount_counts():
    assert quote(stay(7, coupon_percent=5)).discount_reason == "Long stay"
    q = quote(stay(7, coupon_percent=20))
    assert (q.discount_reason, q.discount) == ("Coupon", D("1400.00"))


def test_lines_always_add_up():
    q = quote(stay(3, base_price="333.33", plan_percent="87.5", tax_percent="12.35", coupon_percent="7.5"))
    assert q.rooms_total + q.extra_guests - q.discount + q.tax == q.total
    assert q.rooms_total == sum(n.price for n in q.nights)


def test_rounding_and_currency_decimals():
    assert money(D("10.005"), "INR") == D("10.01")
    assert money(D("10.5"), "JPY") == D("11")
    with pytest.raises(ValueError):
        money(D(1), "XXX")


def ask(now, **over):
    base = dict(paid="1000.01", currency="INR", check_in=DAY, timezone="Asia/Kolkata", free_days=2, fee_percent=50, now=now)
    return cancel(CancelRequest(**{**base, **over}))


def test_free_cancellation_ends_on_the_hotel_clock():
    # Free until 27 Feb 14:00 in India, which is 08:30 UTC.
    limit = datetime(2027, 2, 27, 8, 30, tzinfo=timezone.utc)
    assert ask(limit - timedelta(seconds=1)).refund == D("1000.01")
    late = ask(limit)
    assert (late.fee, late.refund) == (D("500.01"), D("500.00"))
    # The same moment is still early enough for a hotel in New York.
    assert ask(limit, timezone="America/New_York").refund == D("1000.01")


def test_no_refund_plan_and_started_stay():
    assert ask(datetime(2027, 1, 1, tzinfo=timezone.utc), free_days=None, fee_percent=100).refund == 0
    started = ask(datetime(2027, 3, 1, 9, tzinfo=timezone.utc))
    assert started.started and started.refund == 0


def test_bad_input_and_missing_key():
    assert client.post("/search", json={}).status_code == 401
    assert client.post("/cancellation", json={}, headers=KEY).status_code == 422
    with pytest.raises(ValueError, match="1 to 30 nights"):
        SearchQuery(check_in=DAY, check_out=DAY, guests=1)
