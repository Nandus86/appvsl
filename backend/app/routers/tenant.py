import io
import os
import random
import uuid
from copy import deepcopy
from datetime import date, datetime, timezone
from pathlib import Path
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from pypdf import PdfReader
from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.extractor import extract_services_from_text
from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import get_current_user
from app.models.models import AuditLog, Booking, Customer, PushCampaign, Tenant, User
from app.routers.auth import _tenant_out
from app.schemas import (
    BookingStatusIn,
    CustomerStampAdjustIn,
    LoyaltyConfigIn,
    ManualBookingIn,
    ParseTextIn,
    PushCreateIn,
    TenantUpdateIn,
)
from app.services.loyalty import award_loyalty_for_booking, customer_dict, get_loyalty_cfg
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


def _booking_dict(b: Booking) -> dict:
    return {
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
        "total": float(b.total or 0),
        "coupon_code": b.coupon_code,
        "payment_method": b.payment_method,
        "payment_status": b.payment_status,
        "paid_amount": float(b.paid_amount or 0),
        "channel": b.channel,
        "status": b.status,
        "created_at": b.created_at.isoformat(),
    }


@router.get("/bookings")
async def list_my_bookings(
    date_from: str = Query(default=""),
    date_to: str = Query(default=""),
    status: str = Query(default=""),
    payment_status: str = Query(default=""),
    pro_id: str = Query(default=""),
    channel: str = Query(default=""),
    q: str = Query(default=""),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    stmt = select(Booking).where(Booking.tenant_id == tenant.id)
    if date_from.strip():
        stmt = stmt.where(Booking.booking_date >= date_from.strip())
    if date_to.strip():
        stmt = stmt.where(Booking.booking_date <= date_to.strip())
    if status.strip() and status != "Todos":
        stmt = stmt.where(Booking.status == status.strip())
    if payment_status.strip() and payment_status != "Todos":
        stmt = stmt.where(Booking.payment_status == payment_status.strip())
    if pro_id.strip() and pro_id != "all":
        stmt = stmt.where(Booking.pro_id == pro_id.strip())
    if channel.strip() and channel != "Todos":
        stmt = stmt.where(Booking.channel == channel.strip())
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Booking.customer_name.ilike(like),
                Booking.customer_phone.ilike(like),
                Booking.code.ilike(like),
                Booking.services_text.ilike(like),
            )
        )
    stmt = stmt.order_by(Booking.booking_date.desc(), Booking.booking_time.desc(), Booking.created_at.desc())
    res = await db.execute(stmt)
    return [_booking_dict(b) for b in res.scalars().all()]


@router.post("/bookings", status_code=201)
async def create_manual_booking(
    payload: ManualBookingIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    cfg = tenant.draft_config or {}
    services_map = {str(s.get("id")): s for s in (cfg.get("services") or []) if s.get("id")}
    chosen = [services_map[sid] for sid in payload.service_ids if sid in services_map]

    snapshot = [
        {"id": s.get("id"), "n": s.get("name"), "p": float(s.get("price") or 0), "d": int(s.get("dur") or 30)}
        for s in chosen
    ]
    services_text = ", ".join(str(s.get("name") or "") for s in chosen)
    if payload.custom_service.strip():
        services_text = f"{services_text}, {payload.custom_service.strip()}".strip(", ")
    if not services_text:
        services_text = "Atendimento avulso"

    calc_total = sum(float(s.get("price") or 0) for s in chosen)
    calc_dur = sum(int(s.get("dur") or 30) for s in chosen) or 30
    total = round(float(payload.total if payload.total is not None else calc_total), 2)
    dur = int(payload.duration_min if payload.duration_min is not None else calc_dur)

    team_map = {str(t.get("id")): t for t in (cfg.get("team") or []) if t.get("id")}
    pro_name = payload.pro_name.strip()
    if not pro_name:
        if payload.pro_id != "any" and payload.pro_id in team_map:
            pro_name = str(team_map[payload.pro_id].get("name") or "Equipe")
        else:
            pro_name = "Sem preferência"

    paid_amount = (
        float(payload.paid_amount)
        if payload.paid_amount is not None
        else (total if payload.payment_status == "Pago" else 0.0)
    )

    bk = Booking(
        code=f"#AG{random.randint(1000, 9999)}",
        tenant_id=tenant.id,
        customer_name=payload.customer_name.strip(),
        customer_phone=payload.customer_phone.strip(),
        note=payload.note.strip(),
        booking_date=payload.booking_date,
        booking_time=payload.booking_time,
        duration_min=dur,
        pro_id=payload.pro_id,
        pro_name=pro_name,
        services_snapshot=snapshot,
        services_text=services_text,
        total=total,
        coupon_code="",
        payment_method=payload.payment_method,
        payment_status=payload.payment_status,
        paid_amount=paid_amount,
        channel=payload.channel.strip() or "Balcão",
        status=payload.status,
    )
    db.add(bk)
    await db.flush()
    await award_loyalty_for_booking(db, tenant, bk)
    await db.commit()
    await db.refresh(bk)
    return _booking_dict(bk)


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

    if payload.status is not None:
        bk.status = payload.status
    if payload.total is not None:
        bk.total = round(float(payload.total), 2)
    if payload.payment_method is not None:
        bk.payment_method = payload.payment_method
    if payload.payment_status is not None:
        bk.payment_status = payload.payment_status
        if payload.paid_amount is None:
            bk.paid_amount = float(bk.total or 0) if payload.payment_status == "Pago" else 0.0
    if payload.paid_amount is not None:
        bk.paid_amount = round(float(payload.paid_amount), 2)
    if payload.booking_date is not None:
        bk.booking_date = payload.booking_date
    if payload.booking_time is not None:
        bk.booking_time = payload.booking_time
    if payload.pro_id is not None:
        bk.pro_id = payload.pro_id
        if payload.pro_name is None:
            cfg = tenant.draft_config or {}
            team_map = {str(t.get("id")): t for t in (cfg.get("team") or []) if t.get("id")}
            bk.pro_name = str(team_map[payload.pro_id].get("name") or "Equipe") if payload.pro_id in team_map else "Sem preferência"
    if payload.pro_name is not None:
        bk.pro_name = payload.pro_name.strip()
    if payload.note is not None:
        bk.note = payload.note.strip()

    await award_loyalty_for_booking(db, tenant, bk)
    await db.commit()
    await db.refresh(bk)
    return _booking_dict(bk)


@router.delete("/bookings/{booking_id}")
async def delete_single_booking(
    booking_id: str,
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
    await db.delete(bk)
    await db.commit()
    return {"ok": True}


@router.delete("/bookings")
async def clear_bookings(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    tenant = await _get_my_tenant(user, db)
    await db.execute(delete(Booking).where(Booking.tenant_id == tenant.id))
    await db.commit()
    return {"ok": True}


@router.get("/summary")
async def get_my_summary(
    date_from: str = Query(default=""),
    date_to: str = Query(default=""),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    stmt = select(Booking).where(Booking.tenant_id == tenant.id)
    if date_from.strip():
        stmt = stmt.where(Booking.booking_date >= date_from.strip())
    if date_to.strip():
        stmt = stmt.where(Booking.booking_date <= date_to.strip())
    rows = (await db.execute(stmt)).scalars().all()

    today_iso = date.today().isoformat()
    all_rows = (await db.execute(select(Booking).where(Booking.tenant_id == tenant.id))).scalars().all()
    today_count = sum(1 for b in all_rows if b.booking_date == today_iso and b.status != "Cancelado")

    active_rows = [b for b in rows if b.status != "Cancelado"]
    revenue_received = round(
        sum(
            float(b.paid_amount if b.paid_amount > 0 else b.total)
            for b in active_rows
            if b.payment_status == "Pago"
        ),
        2,
    )
    revenue_expected = round(sum(float(b.total or 0) for b in active_rows), 2)
    paid_count = sum(1 for b in active_rows if b.payment_status == "Pago")

    by_payment_map: dict[str, dict] = {}
    by_pro_map: dict[str, dict] = {}
    by_service_map: dict[str, dict] = {}

    for b in active_rows:
        m = b.payment_method or "local"
        pm = by_payment_map.setdefault(m, {"method": m, "count": 0, "received": 0.0, "expected": 0.0})
        pm["count"] += 1
        pm["expected"] = round(pm["expected"] + float(b.total or 0), 2)
        if b.payment_status == "Pago":
            pm["received"] = round(pm["received"] + float(b.paid_amount if b.paid_amount > 0 else b.total), 2)

        pid = b.pro_id or "any"
        pr = by_pro_map.setdefault(pid, {"pro_id": pid, "pro_name": b.pro_name or "Equipe", "count": 0, "received": 0.0, "expected": 0.0})
        pr["count"] += 1
        pr["expected"] = round(pr["expected"] + float(b.total or 0), 2)
        if b.payment_status == "Pago":
            pr["received"] = round(pr["received"] + float(b.paid_amount if b.paid_amount > 0 else b.total), 2)

        snap = b.services_snapshot or []
        if snap:
            for item in snap:
                sname = str(item.get("n") or "Serviço")
                sv = by_service_map.setdefault(sname, {"name": sname, "count": 0, "revenue": 0.0})
                sv["count"] += 1
                sv["revenue"] = round(sv["revenue"] + float(item.get("p") or 0), 2)
        elif b.services_text:
            sv = by_service_map.setdefault(b.services_text, {"name": b.services_text, "count": 0, "revenue": 0.0})
            sv["count"] += 1
            sv["revenue"] = round(sv["revenue"] + float(b.total or 0), 2)

    cust_map: dict[str, dict] = {}
    for b in sorted(all_rows, key=lambda x: (x.booking_date, x.booking_time), reverse=True):
        if b.status == "Cancelado":
            continue
        key = (b.customer_phone.strip() or b.customer_name.strip().lower())
        if not key:
            continue
        c = cust_map.get(key)
        if not c:
            cust_map[key] = {
                "name": b.customer_name,
                "phone": b.customer_phone,
                "visits": 1,
                "total_spent": round(float(b.total or 0), 2),
                "last_date": b.booking_date,
                "last_service": b.services_text,
            }
        else:
            c["visits"] += 1
            c["total_spent"] = round(c["total_spent"] + float(b.total or 0), 2)
            if not c["phone"] and b.customer_phone:
                c["phone"] = b.customer_phone

    return {
        "kpis": {
            "total_bookings": len(rows),
            "today_count": today_count,
            "confirmed_count": sum(1 for b in rows if b.status == "Confirmado"),
            "pending_count": sum(1 for b in rows if b.status == "Pendente"),
            "done_count": sum(1 for b in rows if b.status == "Concluído"),
            "canceled_count": sum(1 for b in rows if b.status == "Cancelado"),
            "paid_count": paid_count,
            "revenue_received": revenue_received,
            "revenue_expected": revenue_expected,
            "ticket_avg": round(revenue_expected / len(active_rows), 2) if active_rows else 0.0,
        },
        "by_payment": sorted(by_payment_map.values(), key=lambda x: x["expected"], reverse=True),
        "by_pro": sorted(by_pro_map.values(), key=lambda x: x["expected"], reverse=True),
        "by_service": sorted(by_service_map.values(), key=lambda x: x["count"], reverse=True)[:10],
        "customers": sorted(cust_map.values(), key=lambda x: x["last_date"], reverse=True),
    }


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


@router.get("/customers")
async def list_registered_customers(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    res = await db.execute(
        select(Customer)
        .where(Customer.tenant_id == tenant.id)
        .order_by(Customer.rewards_available.desc(), Customer.stamps.desc(), Customer.created_at.desc())
    )
    cfg = tenant.draft_config or {}
    return {
        "loyalty": get_loyalty_cfg(cfg),
        "customers": [customer_dict(c) for c in res.scalars().all()],
    }


@router.post("/customers/{customer_id}/adjust")
async def adjust_customer_loyalty(
    customer_id: str,
    payload: CustomerStampAdjustIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    try:
        cid = uuid.UUID(customer_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="ID inválido.") from exc

    res = await db.execute(select(Customer).where(Customer.id == cid, Customer.tenant_id == tenant.id))
    cust = res.scalar_one_or_none()
    if not cust:
        raise HTTPException(status_code=404, detail="Cliente não encontrado.")

    loy = get_loyalty_cfg(tenant.draft_config)
    needed = loy["stampsNeeded"]
    cust.stamps = max(0, cust.stamps + payload.delta_stamps)
    cust.rewards_available = max(0, cust.rewards_available + payload.delta_rewards)
    while cust.stamps >= needed:
        cust.stamps -= needed
        cust.rewards_available += 1

    await db.commit()
    await db.refresh(cust)
    return customer_dict(cust)


@router.put("/loyalty")
async def update_loyalty_config(
    payload: LoyaltyConfigIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    loy_dict = {
        "enabled": payload.enabled,
        "stampsNeeded": payload.stampsNeeded,
        "rewardTitle": payload.rewardTitle.strip(),
        "rewardPct": payload.rewardPct,
    }
    draft = deepcopy(tenant.draft_config or {})
    draft["loyalty"] = loy_dict
    tenant.draft_config = draft

    if tenant.published and tenant.published_config:
        pub = deepcopy(tenant.published_config)
        pub["loyalty"] = loy_dict
        tenant.published_config = pub

    await db.commit()
    return loy_dict
