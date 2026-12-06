from fastapi import APIRouter, Depends, Request, Response

from app.context import AuthUser
from app.core.auth import get_current_user, require_verified_user
from app.core.container import get_container
from app.core.limiter import limiter
from app.repositories.organization.onboarding_draft_repository import OnboardingDraftRepository
from app.schemas.onboarding import (
    AccountingOption,
    OnboardingAccountingOptions,
    OnboardingComplete,
    OnboardingCompleteResponse,
    OnboardingDraftResponse,
    OnboardingDraftUpdate,
)
from app.services.ap.provider.contracts import QUICKBOOKS, XERO

router = APIRouter(prefix="/onboarding", tags=["Onboarding"], dependencies=[Depends(require_verified_user)])


@router.get("/accounting-options", response_model=OnboardingAccountingOptions)
@limiter.limit("60/minute")
async def accounting_options(request: Request, response: Response):
    """Return selection capabilities without creating a connection or reading tenant data."""
    response.headers["Cache-Control"] = "no-store"
    return OnboardingAccountingOptions(options=[
        AccountingOption(selection="xero", connection="supported_provider",
                         provider_has_purchase_order_resource=XERO.supports_purchase_orders),
        AccountingOption(selection="quickbooks", connection="supported_provider",
                         provider_has_purchase_order_resource=QUICKBOOKS.supports_purchase_orders),
        AccountingOption(selection="sage", connection="deferred"),
        AccountingOption(selection="none", connection="manual_only"),
        AccountingOption(selection="not_sure", connection="manual_only"),
    ])


@router.get("/draft", response_model=OnboardingDraftResponse)
@limiter.limit("60/minute")
async def get_draft(request: Request, response: Response, user: AuthUser = Depends(get_current_user)):
    row = await OnboardingDraftRepository().get(user.id)
    if row is None:
        return OnboardingDraftResponse()
    return OnboardingDraftResponse(**row)


@router.put("/draft", response_model=OnboardingDraftResponse)
@limiter.limit("60/minute")
async def save_draft(request: Request, response: Response, body: OnboardingDraftUpdate, user: AuthUser = Depends(get_current_user)):
    row = await OnboardingDraftRepository().save(user.id, step=body.step, data=body.data)
    return OnboardingDraftResponse(**row)


@router.post("/complete", response_model=OnboardingCompleteResponse)
@limiter.limit("10/minute")
async def complete_onboarding(request: Request, response: Response, body: OnboardingComplete, user: AuthUser = Depends(get_current_user)):
    workspace = await get_container().organization_service.complete_onboarding(user=user, data=body)
    return OnboardingCompleteResponse(workspace=workspace)
