"""Rule-based transaction risk scoring on synthetic data.

The score is decision support for the ops team, NOT proof of fraud.
Each rule adds points and a plain-language reason; 50+ raises an alert.
"""

from datetime import datetime, timedelta

ALERT_THRESHOLD = 50

VELOCITY_COUNT = 5  # this many transfers ...
VELOCITY_WINDOW = timedelta(minutes=10)  # ... within this window
SPIKE_MULTIPLIER = 5  # amount at least 5x the customer's average
SPIKE_MIN_CENTS = 10_000  # and over $100
NEW_BENEFICIARY_WINDOW = timedelta(hours=1)
NEW_BENEFICIARY_MIN_CENTS = 50_000  # $500
LARGE_CENTS = 500_000  # $5,000


def score(
    amount: int,
    now: datetime,
    recent: list[tuple[int, datetime]],
    average_amount: int | None,
    beneficiary_added_at: datetime | None,
) -> dict:
    points = 0
    reasons: list[str] = []

    in_window = [t for _, t in recent if now - t <= VELOCITY_WINDOW]
    if len(in_window) + 1 >= VELOCITY_COUNT:
        points += 40
        reasons.append(f"{len(in_window) + 1} transfers within 10 minutes")

    if average_amount and amount >= SPIKE_MIN_CENTS and amount >= SPIKE_MULTIPLIER * average_amount:
        points += 35
        reasons.append(f"amount is {amount / average_amount:.1f}x this customer's average")

    if (
        beneficiary_added_at is not None
        and now - beneficiary_added_at <= NEW_BENEFICIARY_WINDOW
        and amount >= NEW_BENEFICIARY_MIN_CENTS
    ):
        points += 30
        reasons.append("large transfer to a beneficiary added within the last hour")

    if amount >= LARGE_CENTS:
        points += 20
        reasons.append("transfer of $5,000 or more")

    points = min(points, 100)
    return {"score": points, "reasons": reasons, "flagged": points >= ALERT_THRESHOLD}
