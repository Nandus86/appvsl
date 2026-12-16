import io
import os
import uuid
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pypdf import PdfReader
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.extractor import extract_services_from_text
from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import get_current_user
from app.models.models import AuditLog, Booking, PushCampaign, Tenant, User
from app.routers.auth import _tenant_out
from app.schemas import BookingStatusIn, ParseTextIn, PushCreateIn, TenantUpdateIn
from app.services.slots import normalize_slug, validate_slug

router = APIRouter(prefix="/api/v1/me", tags=["tenant"])
ALLOWED_IMG_EXT = {".png", ".jpg", ".jpeg", ".webp"}


async def _get_my_tenant(user: User, db: AsyncSession) -> Tenant:
    res = await db.execute(
        select(Tenant).where(Tenant.owner_id == user.id).order_by(Tenant.created_at.asc())
    )
    tenant = res.scalars().first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Nenhuma empresa vinculada a este usuário.")
    return tenant


@router.get("/tenant")
async def get_my_tenant(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    tenant = await _get_my_tenant(user, db)
    return _tenant_out(tenant)


@router.put("/tenant")
async def update_my_tenant(
    payload: TenantUpdateIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)

    if payload.slug is not None:
        new_slug = normalize_slug(payload.slug)
        ok, msg = validate_slug(new_slug)
        if not ok:
            raise HTTPException(status_code=400, detail=msg)
        if new_slug != tenant.slug:
            exists = await db.execute(select(Tenant).where(Tenant.slug == new_slug, Tenant.id != tenant.id))
            if exists.scalar_one_or_none():
                raise HTTPException(status_code=409, detail=f"O endereço '/{new_slug}' já está em uso.")
            tenant.slug = new_slug

    if payload.name is not None:
        tenant.name = payload.name.strip()

    if payload.niche is not None:
        tenant.niche = payload.niche.strip()

    if payload.draft_config is not None:
        cfg = payload.draft_config
        services = cfg.get("services") or []
        team = cfg.get("team") or []
        if len(services) > tenant.max_services:
            raise HTTPException(
                status_code=400,
                detail=f"Seu plano permite até {tenant.max_services} serviços.",
            )
        if len(team) > tenant.max_pros:
            raise HTTPException(
                status_code=400,
                detail=f"Seu plano permite até {tenant.max_pros} profissionais.",
            )
        tenant.draft_config = cfg
        if cfg.get("name"):
            tenant.name = str(cfg["name"]).strip()[:120]

    await db.commit()
    await db.refresh(tenant)
    return _tenant_out(tenant)


@router.post("/tenant/publish")
async def publish_my_tenant(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    tenant = await _get_my_tenant(user, db)
    if tenant.status == "blocked":
        raise HTTPException(
            status_code=403,
            detail=tenant.blocked_reason or "Esta empresa está bloqueada pela administração.",
        )

    tenant.published_config = deepcopy(tenant.draft_config or {})
    tenant.published = True
    tenant.published_at = datetime.now(timezone.utc)

    db.add(
        AuditLog(
            actor_id=str(user.id),
            actor_email=user.email,
            tenant_id=str(tenant.id),
            tenant_slug=tenant.slug,
            action="publish",
            details={"status": tenant.status},
        )
    )
    await db.commit()
    await db.refresh(tenant)
    return _tenant_out(tenant)


@router.post("/tenant/unpublish")
async def unpublish_my_tenant(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    tenant = await _get_my_tenant(user, db)
    tenant.published = False
    await db.commit()
    await db.refresh(tenant)
    return _tenant_out(tenant)


@router.post("/tenant/uploads")
async def upload_asset(
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_IMG_EXT:
        raise HTTPException(status_code=400, detail="Envie uma imagem PNG, JPG ou WEBP.")

    data = await file.read()
    if len(data) > 5 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Imagem maior que 5 MB.")

    settings = get_settings()
    folder = os.path.join(settings.UPLOAD_DIR, str(tenant.id))
    os.makedirs(folder, exist_ok=True)
    fname = f"{uuid.uuid4().hex}{ext}"
    fpath = os.path.join(folder, fname)
    with open(fpath, "wb") as out:
        out.write(data)

    return {"url": f"/uploads/{tenant.id}/{fname}"}


@router.post("/tenant/parse-pdf")
async def parse_pdf(
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _get_my_tenant(user, db)
    raw = await file.read()
    if len(raw) > 12 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="PDF maior que 12 MB.")

    try:
        reader = PdfReader(io.BytesIO(raw))
        pages = len(reader.pages)
        text = "\n".join((p.extract_text() or "") for p in reader.pages)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Não foi possível ler este PDF.") from exc

    if len(text.strip()) < 20:
        raise HTTPException(
            status_code=400,
            detail="Pouco texto encontrado no PDF. Se for imagem escaneada, cole a lista de serviços em texto.",
        )

    parsed = await extract_services_from_text(text)
    parsed["pages"] = pages
    parsed["raw_preview"] = text[:4000]
    return parsed


@router.post("/tenant/parse-text")
async def parse_text(
    payload: ParseTextIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _get_my_tenant(user, db)
    parsed = await extract_services_from_text(payload.text)
    parsed["pages"] = None
    parsed["raw_preview"] = payload.text[:4000]
    return parsed


@router.get("/bookings")
async def list_my_bookings(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    tenant = await _get_my_tenant(user, db)
    res = await db.execute(
        select(Booking).where(Booking.tenant_id == tenant.id).order_by(Booking.created_at.desc())
    )
    rows = res.scalars().all()
    return [
        {
            "id": str(b.id),
            "code": b.code,
            "customer_name": b.customer_name,
            "customer_phone": b.customer_phone,
            "note": b.note,
            "booking_date": b.booking_date,
            "booking_time": b.booking_time,
            "duration_min": b.duration_min,
            "pro_id": b.pro_id,
            "pro_name": b.pro_name,
            "services_snapshot": b.services_snapshot,
            "services_text": b.services_text,
            "total": b.total,
            "coupon_code": b.coupon_code,
            "payment_method": b.payment_method,
            "channel": b.channel,
            "status": b.status,
            "created_at": b.created_at.isoformat(),
        }
        for b in rows
    ]


@router.patch("/bookings/{booking_id}")
async def update_booking_status(
    booking_id: str,
    payload: BookingStatusIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    try:
        bid = uuid.UUID(booking_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="ID inválido.") from exc

    res = await db.execute(select(Booking).where(Booking.id == bid, Booking.tenant_id == tenant.id))
    bk = res.scalar_one_or_none()
    if not bk:
        raise HTTPException(status_code=404, detail="Agendamento não encontrado.")
    bk.status = payload.status
    await db.commit()
    return {"id": str(bk.id), "status": bk.status}


@router.delete("/bookings")
async def clear_bookings(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    tenant = await _get_my_tenant(user, db)
    await db.execute(delete(Booking).where(Booking.tenant_id == tenant.id))
    await db.commit()
    return {"ok": True}


@router.get("/push")
async def list_pushes(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    tenant = await _get_my_tenant(user, db)
    res = await db.execute(
        select(PushCampaign)
        .where(PushCampaign.tenant_id == tenant.id)
        .order_by(PushCampaign.created_at.desc())
        .limit(50)
    )
    rows = res.scalars().all()
    return [
        {
            "id": str(p.id),
            "title": p.title,
            "message": p.message,
            "audience": p.audience,
            "scheduled_for": p.scheduled_for.isoformat() if p.scheduled_for else None,
            "status": p.status,
            "created_at": p.created_at.isoformat(),
        }
        for p in rows
    ]


@router.post("/push", status_code=201)
async def create_push(
    payload: PushCreateIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    now = datetime.now(timezone.utc)
    is_sch = bool(payload.scheduled_for and payload.scheduled_for > now)
    camp = PushCampaign(
        tenant_id=tenant.id,
        title=payload.title.strip(),
        message=payload.message.strip(),
        audience=payload.audience,
        scheduled_for=payload.scheduled_for,
        status="Agendada" if is_sch else "Enviada",
    )
    db.add(camp)
    await db.commit()
    await db.refresh(camp)
    return {
        "id": str(camp.id),
        "title": camp.title,
        "message": camp.message,
        "audience": camp.audience,
        "scheduled_for": camp.scheduled_for.isoformat() if camp.scheduled_for else None,
        "status": camp.status,
        "created_at": camp.created_at.isoformat(),
    }
