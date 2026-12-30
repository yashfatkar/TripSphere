import json
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

RULES = json.loads((Path(__file__).parent / "rules.json").read_text(), parse_float=Decimal)


def money(value: Decimal, currency: str) -> Decimal:
    """Rounds to the smallest unit of the currency. 0.005 goes up."""
    places = RULES["currency_decimals"].get(currency)
    if places is None:
        raise ValueError(f"Currency {currency} is not supported")
    return value.quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)


def part(value: Decimal, percent: Decimal | int) -> Decimal:
    return value * Decimal(percent) / 100
