"""Tenant-scoped vendor statement read model.

Corrections in this file (INV-F46…F49, see the findings register):

* the invoice projection is filtered by supplier **in the database** — a
  keyword the repository did not accept, so the endpoint raised ``TypeError``
  and, had it been filtered in Python after a truncated fetch, would have
  reported other suppliers' invoices in this supplier's statement;
* invoices and payments are paginated explicitly instead of silently truncated
  at the provider's default page size, and truncation is reported;
* a payment counts as successful only for an explicit allow-list of statuses;
  an unknown status is excluded from money totals and surfaced instead of being
  accepted because it is non-empty;
* the 12-month trend is oldest → newest (it was newest → oldest despite the
  comment) and is built from exactly the rows that feed the totals, so the
  statement and the trend reconcile;
* the outstanding balance is the sum of the invoices' remaining balance, not
  ``purchases - payments`` (which is wrong across periods and with credits);
* monetary output honours the reporting currency's minor-unit exponent instead
  of assuming two decimal places, and exact Decimal strings are exposed
  alongside the legacy numeric fields;
* supplier priority is derived from evidence (remaining balance and overdue
  days), not hardcoded.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from uuid import UUID

from app.core.db import execute
from app.core.supabase import get_supabase
from app.repositories.ap.dashboard_repository import APDashboardRepository
from app.services.fx.fx_service import FXService

# Statuses that mean the money has left (or been settled) — an allow-list, so a
# new or misspelled status can never inflate paid totals.
SUCCESSFUL_PAYMENT_STATUSES = frozenset(
    {
        "completed",
        "paid",
        "settled",
        "cleared",
        "processed",
        "succeeded",
        "reconciled",
    }
)

# ISO 4217 minor-unit exponents that are not 2. Anything absent uses 2.
CURRENCY_EXPONENTS: dict[str, int] = {
    **dict.fromkeys(
        (
            "BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG",
            "RWF", "UGX", "UYI", "VND", "VUV", "XAF", "XOF", "XPF",
        ),
        0,
    ),
    **dict.fromkeys(("BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"), 3),
    "CLF": 4,
}

PAGE_SIZE = 500
MAX_PAGES = 40  # hard bound: 20 000 rows per collection per request


def currency_exponent(currency: str | None) -> int:
    return CURRENCY_EXPONENTS.get(str(currency or "").upper(), 2)


def _quantum(currency: str | None) -> Decimal:
    exponent = currency_exponent(currency)
    return Decimal(1).scaleb(-exponent)


def _money(value: Decimal, currency: str | None) -> Decimal:
    return value.quantize(_quantum(currency), rounding=ROUND_HALF_UP)


def _number(value: Decimal, currency: str | None) -> float:
    """Legacy numeric field: the correctly quantised value, never raw float math."""

    return float(_money(value, currency))


def _as_decimal(value) -> Decimal:
    if value in (None, ""):
        return Decimal("0")
    return Decimal(str(value))


def _as_date(value) -> date | None:
    if not value:
        return None
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


class VendorStatementService:
    """Builds the tenant-scoped vendor statement read model used by the UI."""

    def __init__(
        self,
        db=None,
        dashboard: APDashboardRepository | None = None,
        fx: FXService | None = None,
    ):
        self.db = db or get_supabase()
        self.dashboard = dashboard or APDashboardRepository(self.db)
        self.fx = fx or FXService()

    # ---------------------------------------------------------------- paging

    async def _paged(self, build_query) -> tuple[list[dict], bool]:
        """Read every page of a query with an explicit, reported bound."""

        rows: list[dict] = []
        for page in range(MAX_PAGES):
            start = page * PAGE_SIZE
            query = build_query().range(start, start + PAGE_SIZE - 1)
            batch = (await execute(query)).data or []
            rows.extend(batch)
            if len(batch) < PAGE_SIZE:
                return rows, False
        return rows, True

    async def _invoices(self, org_id: UUID, vendor_id: UUID) -> tuple[list[dict], bool]:
        # A stable total order is what makes page-by-page reads deterministic: the
        # primary sort keys are not unique, so the primary key breaks ties.
        return await self._paged(
            lambda: self.dashboard.invoice_query(org_id)
            .eq("vendor_id", str(vendor_id))
            .order("document_date", desc=False)
            .order("created_at", desc=False)
            .order("id", desc=False)
        )

    async def _payments(self, org_id: UUID, vendor_id: UUID) -> tuple[list[dict], bool]:
        return await self._paged(
            lambda: self.db.table("payments")
            .select("id,payment_number,amount,currency,payment_date,status,document_id")
            .eq("org_id", str(org_id))
            .eq("vendor_id", str(vendor_id))
            .order("payment_date", desc=False)
            .order("id", desc=False)  # deterministic tiebreak for pagination
        )

    # ------------------------------------------------------------- aggregate

    async def _aggregate(self, org_id: UUID, vendor_id: UUID) -> dict | None:
        """Server-side buckets for this supplier, or ``None`` when unavailable.

        The buckets are grouped by exactly the dimensions the reporting conversion
        depends on (currency and each row's own date), so converting a bucket total is
        the same arithmetic as converting every row and summing. The conversion itself
        stays in :class:`FXService` — one implementation, one rounding policy.

        A deployment without the function (an older schema) falls back to the paged
        read, which is slower but produces the same figures.
        """

        if not hasattr(self.db, "rpc"):
            return None
        try:
            response = await execute(
                self.db.rpc(
                    "ticket41_vendor_statement_aggregate",
                    {
                        "p_org_id": str(org_id),
                        "p_vendor_id": str(vendor_id),
                        "p_success_statuses": sorted(SUCCESSFUL_PAYMENT_STATUSES),
                    },
                )
            )
        except Exception as exc:  # noqa: BLE001 - only a missing function is softened
            if not _is_missing_rpc(exc):
                raise
            return None
        data = response.data
        if isinstance(data, list):
            data = data[0] if data else None
        if not isinstance(data, dict):
            return None
        return data

    async def _recent_invoices(self, org_id: UUID, vendor_id: UUID) -> list[dict]:
        """The ten most recent invoices, read directly instead of sorted in memory."""

        return (
            (
                await execute(
                    self.dashboard.invoice_query(org_id)
                    .eq("vendor_id", str(vendor_id))
                    .order("document_date", desc=True)
                    .order("created_at", desc=True)
                    .order("id", desc=True)
                    .limit(10)
                )
            ).data
            or []
        )

    # ------------------------------------------------------------------ read

    async def get(self, org_id: UUID, vendor_id: UUID) -> dict:
        vendor_rows = (
            (
                await execute(
                    self.db.table("vendors")
                    .select(
                        "id,name,risk_score,risk_level,fraud_flags,"
                        "currencies_used,typical_currency"
                    )
                    .eq("org_id", str(org_id))
                    .eq("id", str(vendor_id))
                    .limit(1)
                )
            ).data
            or []
        )
        if not vendor_rows:
            raise ValueError("Vendor not found.")
        vendor = vendor_rows[0]

        aggregate = await self._aggregate(org_id, vendor_id)
        invoices_truncated = False
        payments_truncated = False
        if aggregate is None:
            invoices, invoices_truncated = await self._invoices(org_id, vendor_id)
            payments, payments_truncated = await self._payments(org_id, vendor_id)
        else:
            invoices = _rows_from_buckets(aggregate.get("invoices") or [], "due_date")
            payments = [
                {
                    "currency": bucket.get("currency"),
                    "payment_date": bucket.get("payment_date"),
                    "amount": bucket.get("total"),
                }
                for bucket in aggregate.get("payments") or []
            ]
            # The aggregate already applied the allow-list; unclassified payments are
            # returned as rows so the statement can still name every one of them.
            for excluded in aggregate.get("unclassified") or []:
                payments.append(
                    {
                        "id": excluded.get("id"),
                        "status": excluded.get("status"),
                        "amount": excluded.get("amount"),
                        "currency": excluded.get("currency"),
                        "payment_date": excluded.get("payment_date"),
                    }
                )

        reporting_currency = str(
            vendor.get("typical_currency")
            or (vendor.get("currencies_used") or [None])[0]
            or await self.dashboard.get_organization_currency(org_id)
            or "USD"
        ).upper()
        precision = currency_exponent(reporting_currency)

        today = date.today()

        # Success classification is explicit. Unknown statuses are reported, not
        # silently counted as paid.
        successful_payments: list[dict] = []
        unclassified_payments: list[dict] = []
        for payment in payments:
            status = str(payment.get("status") or "").strip().lower()
            if aggregate is not None and "status" not in payment:
                # The aggregate already applied the allow-list in the database.
                successful_payments.append(payment)
                continue
            if status in SUCCESSFUL_PAYMENT_STATUSES:
                successful_payments.append(payment)
            else:
                unclassified_payments.append(
                    {"id": str(payment.get("id")), "status": status or None,
                     "amount": str(payment.get("amount") or 0)}
                )

        date_candidates: list[date] = []
        for row in invoices:
            candidate = _as_date(row.get("document_date")) or _as_date(
                row.get("created_at")
            )
            if candidate:
                date_candidates.append(candidate)
        for row in successful_payments:
            candidate = _as_date(row.get("payment_date"))
            if candidate:
                date_candidates.append(candidate)
        date_from = min(date_candidates) if date_candidates else today
        date_to = today

        # FX conversion is per row (or per bucket) at that row's own date.
        if invoices:
            invoices = await self.fx.convert_rows(
                invoices,
                reporting_currency,
                date_from=date_from,
                date_to=date_to,
            )
        payment_rows: list[dict] = []
        for payment in successful_payments:
            amount = _as_decimal(payment.get("amount"))
            payment_date = _as_date(payment.get("payment_date"))
            payment_rows.append(
                {
                    "id": payment.get("id"),
                    "document_date": (
                        payment_date.isoformat() if payment_date else today.isoformat()
                    ),
                    "created_at": (
                        payment_date.isoformat() if payment_date else today.isoformat()
                    ),
                    "currency": payment.get("currency") or reporting_currency,
                    "total_amount": amount,
                    "amount_paid": amount,
                    "amount_due": Decimal("0"),
                    "n": payment.get("n", 1),
                }
            )
        if payment_rows:
            payment_rows = await self.fx.convert_rows(
                payment_rows,
                reporting_currency,
                date_from=date_from,
                date_to=date_to,
            )

        # ── Totals: one row set feeds both the header figures and the trend ──
        total_purchases = sum(
            (_as_decimal(r.get("reporting_total_amount")) for r in invoices),
            Decimal("0"),
        )
        total_payments = sum(
            (_as_decimal(r.get("reporting_paid_amount")) for r in payment_rows),
            Decimal("0"),
        )

        outstanding = Decimal("0")
        open_invoices = 0
        balance_by_status: dict[str, Decimal] = defaultdict(lambda: Decimal("0"))
        trend: dict[str, dict[str, Decimal]] = defaultdict(
            lambda: {"billed": Decimal("0"), "paid": Decimal("0")}
        )
        overdue_days: list[int] = []

        for row in invoices:
            count = int(row.get("n") or 1)
            amount = _as_decimal(row.get("reporting_total_amount"))
            balance = max(_as_decimal(row.get("reporting_balance_due")), Decimal("0"))
            due = _as_date(row.get("due_date"))
            status = str(row.get("ap_status") or "").strip().lower() or "open"
            days_late: int | None = None
            if balance <= 0 and amount > 0:
                status = "paid"
            elif due is not None and due < today:
                status = "overdue"
                days_late = (today - due).days
                overdue_days.extend([days_late] * count)
            if balance > 0:
                open_invoices += count
                outstanding += balance
            balance_by_status[status] += balance
            month = str(row.get("document_date") or row.get("created_at") or today)[:7]
            trend[month]["billed"] += amount

        for row in payment_rows:
            month = str(row.get("document_date") or today)[:7]
            trend[month]["paid"] += _as_decimal(row.get("reporting_paid_amount"))

        # ── Twelve months, oldest first ──
        months: list[dict] = []
        first_this_month = today.replace(day=1)
        cursor = first_this_month
        window: list[date] = []
        for _ in range(12):
            window.append(cursor)
            cursor = (cursor - timedelta(days=1)).replace(day=1)
        for month_start in reversed(window):
            key = month_start.strftime("%Y-%m")
            billed = _money(trend[key]["billed"], reporting_currency)
            paid = _money(trend[key]["paid"], reporting_currency)
            months.append(
                {
                    "month": key,
                    "billed": float(billed),
                    "paid": float(paid),
                    "billed_exact": str(billed),
                    "paid_exact": str(paid),
                }
            )

        if aggregate is not None:
            # Prefer the rows the aggregate statement already produced: they are from the
            # same snapshot as the totals, so the summary cannot disagree with its own list.
            recent = aggregate.get("recent_invoices")
            if not isinstance(recent, list):
                recent = await self._recent_invoices(org_id, vendor_id)
        else:
            recent = sorted(
                invoices,
                key=lambda r: str(r.get("document_date") or r.get("created_at") or ""),
                reverse=True,
            )[:10]
        recent_invoices = []
        for row in recent:
            amount = _as_decimal(row.get("total_amount"))
            remaining = max(_as_decimal(row.get("amount_due")), Decimal("0"))
            due = _as_date(row.get("due_date"))
            days_late = (today - due).days if due and due < today else 0
            recent_invoices.append(
                {
                    "id": str(row["id"]),
                    "vendor_id": str(row.get("vendor_id") or vendor_id),
                    "vendor_name": vendor.get("name") or "Unknown vendor",
                    "invoice_number": row.get("document_number"),
                    "amount": _number(amount, str(row.get("currency") or reporting_currency)),
                    "currency": str(row.get("currency") or reporting_currency).upper(),
                    "status": row.get("ap_status")
                    or ("paid" if remaining <= 0 else "open"),
                    "priority": _priority(remaining, days_late if remaining > 0 else 0),
                    "tags": [],
                    "issue_date": row.get("document_date"),
                    "due_date": row.get("due_date"),
                    "document_id": str(row["id"]),
                }
            )

        issues: list[str] = []
        if invoices_truncated or payments_truncated:
            issues.append(
                "Statement truncated at the reporting page bound; totals cover the rows read."
            )
        if unclassified_payments:
            issues.append(
                f"{len(unclassified_payments)} payment(s) have an unrecognised status and are "
                "excluded from paid totals."
            )

        return {
            "vendor_id": str(vendor_id),
            "vendor_name": vendor.get("name") or "Unknown vendor",
            "currency": reporting_currency,
            "currency_precision": precision,
            "credit_limit": None,
            "total_purchases": _number(total_purchases, reporting_currency),
            "total_payments": _number(total_payments, reporting_currency),
            "total_balance": _number(outstanding, reporting_currency),
            "totals_exact": {
                "total_purchases": str(_money(total_purchases, reporting_currency)),
                "total_payments": str(_money(total_payments, reporting_currency)),
                "total_balance": str(_money(outstanding, reporting_currency)),
            },
            "open_invoices": open_invoices,
            "avg_overdue_days": (
                round(sum(overdue_days) / len(overdue_days)) if overdue_days else 0
            ),
            "risk_score": int(vendor.get("risk_score") or 0),
            "risk_level": vendor.get("risk_level") or "low",
            "fraud_flags": int(vendor.get("fraud_flags") or 0),
            "trend": months,
            "balance_by_status": [
                {
                    "status": key,
                    "amount": _number(value, reporting_currency),
                    "amount_exact": str(_money(value, reporting_currency)),
                }
                for key, value in sorted(balance_by_status.items())
            ],
            "recent_invoices": recent_invoices,
            "unclassified_payments": unclassified_payments,
            "issues": issues,
        }


def _is_missing_rpc(exc: Exception) -> bool:
    """True only when the database says the aggregate function does not exist."""

    message = str(getattr(exc, "message", None) or exc).lower()
    return "could not find the function" in message or (
        "function" in message and "does not exist" in message
    )


def _rows_from_buckets(buckets: list[dict], due_field: str) -> list[dict]:
    """Normalise aggregate buckets into the row shape the totals already consume."""

    rows: list[dict] = []
    for bucket in buckets:
        rows.append(
            {
                "currency": bucket.get("currency"),
                "document_date": bucket.get("document_date"),
                "due_date": bucket.get(due_field),
                "ap_status": bucket.get("ap_status"),
                "total_amount": bucket.get("total"),
                "amount_paid": bucket.get("paid"),
                "amount_due": bucket.get("due"),
                "n": int(bucket.get("n") or 1),
            }
        )
    return rows


def _priority(remaining_balance: Decimal, overdue_days: int) -> str:
    """Evidence-based priority: only unpaid, past-due money is urgent.

    ``high`` — more than 30 days overdue (or an unpaid invoice with no due date
    whose balance is non-zero inside an overdue bucket is never reported here);
    ``medium`` — overdue by 0–30 days; ``low`` — not overdue, or settled.
    """

    if remaining_balance <= 0:
        return "low"
    if overdue_days > 30:
        return "high"
    if overdue_days > 0:
        return "medium"
    return "low"
