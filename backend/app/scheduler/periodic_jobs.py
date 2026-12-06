from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime

from app.core.container import get_container
from app.core.config import settings
from app.core.observability import metrics
from app.services.ap.recovery_service import APRecoveryService
from app.workers.chart_of_accounts_sync_worker import ChartOfAccountsSyncWorker
from app.workers.scheduled_payment_worker import ScheduledPaymentWorker
from app.scheduler.cron import CronScheduler


cron = CronScheduler()
logger = logging.getLogger(__name__)


async def _ocr():
    return await get_container().ocr_worker.run_pending()


async def _vendor():
    return await get_container().vendor_worker.run_pending()


async def _analysis():
    return await get_container().analysis_worker.run_pending()


async def _embedding():
    return await get_container().embedding_worker.run_pending()


async def _memory():
    return await get_container().memory_worker.run_pending()


async def _quickbooks():
    return await get_container().quickbooks_worker.run_pending()


async def _xero():
    return await get_container().xero_worker.run_pending()


async def _notifications():
    return await get_container().notification_worker.run()


async def _reminders():
    return await get_container().reminder_worker.run_pending()


async def _escalations():
    return await get_container().escalation_worker.run_pending()


async def _insights():
    return await get_container().insight_worker.run_pending()


async def _token_refresh():
    return await get_container().token_refresh_worker.run()


async def _finance():
    return await get_container().finance_worker.run_pending()


async def _ap_recovery():
    return await APRecoveryService().run()


async def _processing_recovery():
    """Requeue documents left in a running state by a worker that died (Ticket 54)."""

    from app.services.document.document_processing_service import DocumentProcessingService

    return await DocumentProcessingService().requeue_stalled()


async def _ocr_recovery():
    """Re-dispatch extraction for documents whose run was lost (Workstream L)."""

    from app.services.document.ocr_recovery_service import OCRRecoveryService

    return await OCRRecoveryService().redispatch(limit=25)


async def _ap_dispatch():
    from app.workers.ap_dispatch_worker import APDispatchWorker
    await APDispatchWorker().run()



async def _coa_sync():
    return await ChartOfAccountsSyncWorker().run()


async def _scheduled_payments():
    return await ScheduledPaymentWorker().run()


async def _billing_observability() -> None:
    from app.core.supabase import get_supabase, request_uses_caller
    from app.services.billing.observability import collect_billing_gauges

    if settings.process_role != "worker" or request_uses_caller():
        raise RuntimeError("Billing metrics require a private worker context")
    observed_at = datetime.now(UTC)
    try:
        async with asyncio.timeout(30):
            gauges = await collect_billing_gauges(get_supabase(), now=observed_at)
        metrics.replace_billing(gauges, observed_at=observed_at.timestamp())
    except Exception as exc:
        logger.warning("billing_metrics_poll_failed (%s)", type(exc).__name__)
        metrics.increment("billing_poll_total", result="failed")
    else:
        metrics.increment("billing_poll_total", result="success")


async def _bill_sync_queue() -> dict[str, int]:
    """Execute approved invoices whose durable sync intent is still pending.

    Only a trusted worker may claim an intent, so this job — never the public API
    process — performs the provider call.
    """

    from app.core.supabase import request_uses_caller
    from app.workers.bill_sync_worker import BillSyncWorker

    if settings.process_role != "worker" or request_uses_caller():
        raise RuntimeError("Bill synchronization requires a private worker context")
    return await BillSyncWorker().run_pending(limit=25)


async def _erp_sync_readiness() -> dict[str, int]:
    """Grant payment readiness for settled syncs whose grant was interrupted."""

    from app.core.supabase import request_uses_caller
    from app.workers.bill_sync_worker import BillSyncWorker

    if settings.process_role != "worker" or request_uses_caller():
        raise RuntimeError("Payment readiness requires a private worker context")
    return await BillSyncWorker().grant_pending_readiness(limit=25)


async def _approval_ap_state_repair() -> dict[str, int]:
    """Replay an approval whose AP side effect was interrupted (INV-F32).

    `approvals.py` commits the workflow decision and then applies the AP side
    effects; a failure there leaves an approved workflow with an unapproved
    document. This sweep re-drives only the interrupted write for workflows the
    database already records as approved; it never creates an approval and never
    calls an accounting provider.
    """

    from app.core.supabase import request_uses_caller
    from app.workers.bill_sync_worker import BillSyncWorker

    if settings.process_role != "worker" or request_uses_caller():
        raise RuntimeError("Approval repair requires a private worker context")
    return await BillSyncWorker().repair_approved_without_ap_state(limit=25)


async def _allowance_reconciliation() -> dict[str, int]:
    """Repair interrupted document-allowance reservations (INV-F44).

    Bounded and idempotent: it settles a reservation whose document exists and
    refunds a reservation only when its lease expired *and* its document
    provably does not exist. It never deletes a document and never refunds an
    operation that still owns its lease. The metric name is shared with the
    Ticket 6 observability lane; binding it to a dashboard/alert is that lane's
    decision, not this job's.
    """

    from app.core.supabase import request_uses_caller

    if settings.process_role != "worker" or request_uses_caller():
        raise RuntimeError("Allowance reconciliation requires a private worker context")
    summary = await get_container().usage_service.reconcile_document_allowances(
        limit=100
    )
    settled = int(summary.get("settled") or 0)
    abandoned = int(summary.get("abandoned") or 0)
    if settled:
        metrics.increment("allowance_reconciliation_total", result="settled")
    if abandoned:
        metrics.increment("allowance_reconciliation_total", result="abandoned")
    return {
        "settled": settled,
        "abandoned": abandoned,
        "remaining": int(summary.get("remaining") or 0),
    }


async def _erp_sync_recovery() -> dict[str, int]:
    """Return abandoned ERP synchronization leases to the retry queue.

    Ticket 39: a worker that crashed between claim and settle must never leave an
    invoice permanently un-synchronizable. Recovery marks the abandoned attempt
    retryable; the next attempt reconciles against the provider before any POST.
    """

    from app.services.ap.erp_sync_service import ErpSyncService

    return await ErpSyncService().recover_stale(limit=25)


cron.register(name="erp-sync-recovery", expression="* * * * *", worker=_erp_sync_recovery)
cron.register(name="bill-sync-queue", expression="* * * * *", worker=_bill_sync_queue)
cron.register(name="erp-sync-readiness", expression="*/2 * * * *", worker=_erp_sync_readiness)
cron.register(
    name="approval-ap-state-repair",
    expression="*/2 * * * *",
    worker=_approval_ap_state_repair,
)
cron.register(name="ocr-processing", expression="* * * * *", worker=_ocr)
cron.register(name="vendor-matching", expression="*/5 * * * *", worker=_vendor)
cron.register(name="analysis", expression="*/10 * * * *", worker=_analysis)
cron.register(name="embedding", expression="*/15 * * * *", worker=_embedding)
cron.register(name="memory", expression="*/30 * * * *", worker=_memory)
cron.register(name="quickbooks-sync", expression="0 * * * *", worker=_quickbooks)
cron.register(name="xero-sync", expression="10 * * * *", worker=_xero)
cron.register(name="notification-delivery", expression="* * * * *", worker=_notifications)
cron.register(name="approval-reminders", expression="*/15 * * * *", worker=_reminders)
cron.register(name="approval-escalation", expression="*/15 * * * *", worker=_escalations)
cron.register(name="insights", expression="0 */6 * * *", worker=_insights)
cron.register(name="token-refresh", expression="0 * * * *", worker=_token_refresh)
cron.register(name="finance-maintenance", expression="5 0 * * *", worker=_finance)
cron.register(name="quickbooks-coa-sync", expression="17 */6 * * *", worker=_coa_sync)
cron.register(name="ap-recovery", expression="* * * * *", worker=_ap_recovery)
cron.register(name="ap-dispatch", expression="* * * * *", worker=_ap_dispatch)
cron.register(name="ocr-recovery", expression="*/10 * * * *", worker=_ocr_recovery)
cron.register(name="processing-recovery", expression="*/5 * * * *", worker=_processing_recovery)
cron.register(name="billing-observability", expression="*/5 * * * *", worker=_billing_observability)


async def _delegation_expiry():
    from app.workers.delegation_expiry_worker import DelegationExpiryWorker
    return await DelegationExpiryWorker().run()


cron.register(name="delegation-expiry-audit", expression="*/5 * * * *", worker=_delegation_expiry)
cron.register(name="allowance-reconciliation", expression="*/5 * * * *", worker=_allowance_reconciliation)
cron.register(name="scheduled-payment-release", expression="*/5 * * * *", worker=_scheduled_payments)
