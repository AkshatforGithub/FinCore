from decimal import Decimal

import pytest

import calc


@pytest.mark.parametrize(
    "amount, fee",
    [
        (1, 10),  # tiny amounts hit the $0.10 minimum
        (3_333, 10),  # 0.3% = 9.999c -> rounds to 10c
        (40_000, 120),  # $400 -> $1.20
        (41_650, 125),  # 124.95c -> half-up -> 125c
        (41_649, 125),  # 124.947c -> 125c
        (41_483, 124),  # 124.449c -> 124c
        (166_666, 500),  # 499.998c -> 500c (cap boundary)
        (10_000_000, 500),  # capped at $5.00
    ],
)
def test_transfer_fee(amount, fee):
    assert calc.transfer_fee(amount) == fee


def test_fee_rejects_non_positive():
    with pytest.raises(ValueError):
        calc.transfer_fee(0)


def test_interest_bankers_rounding():
    # 365 days at 1% on $1.50 = 1.5c exactly -> rounds to even (2c)
    assert calc.simple_interest(150, Decimal("1"), 365) == 2
    # 2.5c -> rounds to even (2c), not up
    assert calc.simple_interest(250, Decimal("1"), 365) == 2
    assert calc.simple_interest(500_000, Decimal("2.5"), 30) == 1027  # $5,000 at 2.5% for 30 days
    assert calc.simple_interest(0, Decimal("5"), 30) == 0


def test_statement_totals():
    t = calc.statement_totals(10_000, [5_000, -2_500, -100])
    assert t == {"opening": 10_000, "total_in": 5_000, "total_out": 2_600, "closing": 12_400, "count": 3}


def test_cents_to_str_is_exact():
    assert calc.cents_to_str(1234) == "12.34"
    assert calc.cents_to_str(-5) == "-0.05"
    assert calc.cents_to_str(10**12 + 1) == "10000000000.01"
