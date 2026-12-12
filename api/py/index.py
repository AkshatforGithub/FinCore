"""FinCore calculation and risk service (FastAPI).

Stateless: Next.js sends the data in and owns all writes to Postgres.
Served at /api/py/* (a Vercel Python function in production, uvicorn locally).
"""

import csv
import io
import logging
import os
import sys
import time
import uuid
from datetime import datetime
from decimal import Decimal
from typing import Annotated

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

sys.path.insert(0, os.path.dirname(__file__))
import calc  # noqa: E402
import risk  # noqa: E402

log = logging.getLogger("fincore.py")
logging.basicConfig(level=logging.INFO, format="%(message)s")

app = FastAPI(title="FinCore calculations", version="1.0.0", docs_url="/api/py/docs", openapi_url="/api/py/openapi.json")

MAX_CENTS = 100_000_000_000  # $1bn: far above anything the demo produces
Cents = Annotated[int, Field(ge=0, le=MAX_CENTS)]
SignedCents = Annotated[int, Field(ge=-MAX_CENTS, le=MAX_CENTS)]


def error(code: str, message: str, request_id: str, status: int) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message, "requestId": request_id}}, status_code=status)


@app.middleware("http")
async def request_log(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    request.state.request_id = request_id
    started = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:  # never leak internals
        log.exception('{"level":"error","msg":"unhandled","requestId":"%s"}', request_id)
        response = error("INTERNAL_ERROR", "Something went wrong", request_id, 500)
    response.headers["x-request-id"] = request_id
    ms = round((time.perf_counter() - started) * 1000)
    log.info('{"level":"info","msg":"request","requestId":"%s","path":"%s","status":%d,"ms":%d}',
             request_id, request.url.path, response.status_code, ms)
    return response


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    msg = "; ".join(f"{'.'.join(str(p) for p in e['loc'][1:]) or 'body'}: {e['msg']}" for e in exc.errors())
    return error("VALIDATION_ERROR", msg, getattr(request.state, "request_id", ""), 422)


@app.exception_handler(ValueError)
async def value_error(request: Request, exc: ValueError):
    return error("INVALID_INPUT", str(exc), getattr(request.state, "request_id", ""), 422)


@app.get("/api/py/health")
def health():
    return {"status": "ok", "service": "fincore-py"}


class FeeIn(BaseModel):
    amount: Annotated[int, Field(gt=0, le=MAX_CENTS, description="transfer amount in cents")]


@app.post("/api/py/fees")
def fees(body: FeeIn):
    fee = calc.transfer_fee(body.amount)
    return {"amount": body.amount, "fee": fee, "total": body.amount + fee,
            "rule": "0.3% of amount, min $0.10, max $5.00, rounded half-up to the cent"}


class InterestIn(BaseModel):
    balance: Cents
    apy: Annotated[Decimal, Field(ge=0, le=100, description="annual rate in percent, e.g. 2.5")]
    days: Annotated[int, Field(ge=0, le=3660)]


@app.post("/api/py/interest")
def interest(body: InterestIn):
    return {"interest": calc.simple_interest(body.balance, body.apy, body.days),
            "rule": "simple daily interest, banker's rounding to the cent"}


class StatementEntry(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    date: datetime
    description: str = Field(max_length=200)
    amount: SignedCents


class StatementIn(BaseModel):
    wallet_id: str = Field(min_length=1, max_length=64)
    period: str = Field(pattern=r"^\d{4}-\d{2}$", description="YYYY-MM")
    opening_balance: SignedCents
    entries: list[StatementEntry] = Field(max_length=10_000)


@app.post("/api/py/statement")
def statement(body: StatementIn):
    entries = sorted(body.entries, key=lambda e: (e.date, e.id))
    totals = calc.statement_totals(body.opening_balance, [e.amount for e in entries])
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["date", "transaction_id", "description", "amount", "running_balance"])
    running = body.opening_balance
    rows = []
    for e in entries:
        running += e.amount
        w.writerow([e.date.isoformat(), e.id, e.description, calc.cents_to_str(e.amount), calc.cents_to_str(running)])
        rows.append({"date": e.date.isoformat(), "id": e.id, "description": e.description,
                     "amount": e.amount, "balance": running})
    return {"wallet_id": body.wallet_id, "period": body.period, **totals, "rows": rows, "csv": out.getvalue()}


class RecentTransfer(BaseModel):
    amount: Cents
    at: datetime


class RiskIn(BaseModel):
    amount: Annotated[int, Field(gt=0, le=MAX_CENTS)]
    at: datetime
    recent: list[RecentTransfer] = Field(default_factory=list, max_length=1000)
    average_amount: Cents | None = None
    beneficiary_added_at: datetime | None = None


@app.post("/api/py/risk/score")
def risk_score(body: RiskIn):
    result = risk.score(
        amount=body.amount,
        now=body.at,
        recent=[(r.amount, r.at) for r in body.recent],
        average_amount=body.average_amount or None,
        beneficiary_added_at=body.beneficiary_added_at,
    )
    return {**result, "note": "Decision support only, not proof of fraud."}
