"""Money calculations. All maths uses Decimal, never float.

Amounts come in and go out as integer cents. Rounding rules:
- fees: ROUND_HALF_UP to the cent (customer-facing, the usual retail rule)
- interest: ROUND_HALF_EVEN to the cent (banker's rounding, avoids systematic bias over many accruals)
"""

from decimal import ROUND_HALF_EVEN, ROUND_HALF_UP, Decimal

CENT = Decimal("1")  # we work in cents, so "to the cent" means to a whole number

FEE_RATE = Decimal("0.003")  # 0.3% of the amount
FEE_MIN = Decimal("10")  # $0.10
FEE_MAX = Decimal("500")  # $5.00


def transfer_fee(amount_cents: int) -> int:
    """Fee for a transfer: 0.3% of the amount, at least $0.10 and at most $5.00."""
    if amount_cents <= 0:
        raise ValueError("amount must be positive")
    raw = (Decimal(amount_cents) * FEE_RATE).quantize(CENT, rounding=ROUND_HALF_UP)
    return int(min(max(raw, FEE_MIN), FEE_MAX))


def simple_interest(balance_cents: int, apy_percent: Decimal, days: int) -> int:
    """Simple daily interest: balance x (apy / 100) / 365 x days, banker's rounding."""
    if balance_cents < 0 or days < 0 or apy_percent < 0:
        raise ValueError("balance, days and apy must not be negative")
    raw = Decimal(balance_cents) * (apy_percent / Decimal(100)) / Decimal(365) * Decimal(days)
    return int(raw.quantize(CENT, rounding=ROUND_HALF_EVEN))


def statement_totals(opening_cents: int, amounts: list[int]) -> dict[str, int]:
    """Opening/closing balance and money in/out for a list of signed entry amounts."""
    total_in = sum(a for a in amounts if a > 0)
    total_out = -sum(a for a in amounts if a < 0)
    return {
        "opening": opening_cents,
        "total_in": total_in,
        "total_out": total_out,
        "closing": opening_cents + total_in - total_out,
        "count": len(amounts),
    }


def cents_to_str(cents: int) -> str:
    """1234 -> '12.34', -5 -> '-0.05' (exact, no float)."""
    return str((Decimal(cents) / Decimal(100)).quantize(Decimal("0.01")))
