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
from app.core.security import get_current_user, hash_password
from app.models.models import AuditLog, Booking, Customer, FinancialTransaction, PushCampaign, StaffMember, Tenant, User
from app.routers.auth import _tenant_out
from app.schemas import (
    AdminCustomerCreateIn,
    AdminCustomerPatchIn,
    BookingStatusIn,
    CustomerFieldsConfigIn,
    CustomerStampAdjustIn,
    FinancialTxIn,
    FinancialTxPatchIn,
    LoyaltyConfigIn,
    ManualBookingIn,
    ParseTextIn,
    PushCreateIn,
    SettleCommissionsIn,
    StaffCreateIn,
    StaffPatchIn,
    TenantUpdateIn,
)
from app.services.loyalty import (
    award_loyalty_for_booking,
    customer_dict,
    get_customer_fields_cfg,
    get_loyalty_cfg,
    normalize_phone,
)
from app.services.slots import normalize_slug, validate_slug
from app.services.staff import ensure_staff_synced, resolve_staff_for_pro, staff_dict, sync_staff_to_config

router = APIRouter(prefix="/api/v1/me", tags=["tenant"])
ALLOWED_IMG_EXT = {".png", ".jpg", ".jpeg", ".webp"}


async def _get_tenant_context(user: User, db: AsyncSession) -> tuple[Tenant, StaffMember | None]:
    if user.role == "staff":
        s_res = await db.execute(select(StaffMember).where(StaffMember.user_id == user.id))
        sm = s_res.scalar_one_or_none()
        if not sm or not sm.is_active:
            raise HTTPException(status_code=403, detail="Conta de funcionário inativa.")
        t_res = await db.execute(select(Tenant).where(Tenant.id == sm.tenant_id))
        tenant = t_res.scalar_one_or_none()
        if not tenant:
            raise HTTPException(status_code=404, detail="Empresa não encontrada.")
        return tenant, sm

    res = await db.execute(
        select(Tenant).where(Tenant.owner_id == user.id).order_by(Tenant.created_at.asc())
    )
    tenant = res.scalars().first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Nenhuma empresa vinculada a este usuário.")
    return tenant, None


async def _get_my_tenant(user: User, db: AsyncSession) -> Tenant:
    tenant, staff = await _get_tenant_context(user, db)
    if staff is not None:
        raise HTTPException(status_code=403, detail="Ação restrita ao administrador da empresa.")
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
        "staff_id": str(b.staff_id) if b.staff_id else None,
        "commission_pct": float(b.commission_pct or 0),
        "commission_amount": float(b.commission_amount or 0),
        "commission_status": b.commission_status or "Pendente",
        "commission_paid_at": b.commission_paid_at.isoformat() if b.commission_paid_at else None,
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


def _tx_dict(t: FinancialTransaction) -> dict:
    return {
        "id": str(t.id),
        "tx_type": t.tx_type,
        "category": t.category,
        "description": t.description,
        "amount": float(t.amount or 0),
        "payment_method": t.payment_method,
        "status": t.status,
        "tx_date": t.tx_date,
        "booking_id": str(t.booking_id) if t.booking_id else None,
        "staff_id": str(t.staff_id) if t.staff_id else None,
        "staff_name": t.staff_name,
        "created_at": t.created_at.isoformat(),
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
    tenant, staff = await _get_tenant_context(user, db)
    stmt = select(Booking).where(Booking.tenant_id == tenant.id)
    if staff is not None:
        stmt = stmt.where(or_(Booking.staff_id == staff.id, Booking.pro_id == staff.team_key))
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

    staff_obj = await resolve_staff_for_pro(db, tenant, payload.pro_id, payload.staff_id)
    team_map = {str(t.get("id")): t for t in (cfg.get("team") or []) if t.get("id")}
    pro_id = staff_obj.team_key if staff_obj else payload.pro_id
    pro_name = payload.pro_name.strip()
    if staff_obj:
        pro_name = staff_obj.name
    elif not pro_name:
        if payload.pro_id != "any" and payload.pro_id in team_map:
            pro_name = str(team_map[payload.pro_id].get("name") or "Equipe")
        else:
            pro_name = "Sem preferência"

    comm_pct = (
        float(payload.commission_pct)
        if payload.commission_pct is not None
        else (float(staff_obj.commission_pct or 0) if staff_obj else 0.0)
    )
    comm_amount = round(total * comm_pct / 100.0, 2) if (staff_obj or comm_pct > 0) else 0.0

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
        pro_id=pro_id,
        pro_name=pro_name,
        staff_id=staff_obj.id if staff_obj else None,
        commission_pct=comm_pct,
        commission_amount=comm_amount,
        commission_status="Pendente",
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
    tenant, staff_user = await _get_tenant_context(user, db)
    try:
        bid = uuid.UUID(booking_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="ID inválido.") from exc

    res = await db.execute(select(Booking).where(Booking.id == bid, Booking.tenant_id == tenant.id))
    bk = res.scalar_one_or_none()
    if not bk:
        raise HTTPException(status_code=404, detail="Agendamento não encontrado.")
    if staff_user is not None and bk.staff_id != staff_user.id and bk.pro_id != staff_user.team_key:
        raise HTTPException(status_code=403, detail="Este atendimento pertence a outro profissional.")

    if payload.status is not None:
        bk.status = payload.status
    if payload.note is not None:
        bk.note = payload.note.strip()

    if staff_user is None:
        recalc_comm = False
        if payload.total is not None:
            bk.total = round(float(payload.total), 2)
            recalc_comm = True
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

        if payload.staff_id is not None or payload.pro_id is not None:
            target_pro = payload.pro_id if payload.pro_id is not None else bk.pro_id
            staff_obj = await resolve_staff_for_pro(db, tenant, target_pro, payload.staff_id)
            if staff_obj:
                bk.staff_id = staff_obj.id
                bk.pro_id = staff_obj.team_key
                bk.pro_name = staff_obj.name
                if payload.commission_pct is None:
                    bk.commission_pct = float(staff_obj.commission_pct or 0)
                recalc_comm = True
            elif target_pro == "any":
                bk.staff_id = None
                bk.pro_id = "any"
                bk.pro_name = "Sem preferência"
                if payload.commission_pct is None:
                    bk.commission_pct = 0.0
                recalc_comm = True
            else:
                bk.pro_id = target_pro
                if payload.pro_name is None:
                    cfg = tenant.draft_config or {}
                    team_map = {str(t.get("id")): t for t in (cfg.get("team") or []) if t.get("id")}
                    bk.pro_name = str(team_map[target_pro].get("name") or "Equipe") if target_pro in team_map else "Sem preferência"
        if payload.pro_name is not None:
            bk.pro_name = payload.pro_name.strip()

        if payload.commission_pct is not None:
            bk.commission_pct = float(payload.commission_pct)
            recalc_comm = True
        if payload.commission_amount is not None:
            bk.commission_amount = round(float(payload.commission_amount), 2)
        elif recalc_comm:
            bk.commission_amount = round(float(bk.total or 0) * float(bk.commission_pct or 0) / 100.0, 2)

        if payload.commission_status is not None:
            bk.commission_status = payload.commission_status
            bk.commission_paid_at = datetime.now(timezone.utc) if payload.commission_status == "Pago" else None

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
    tenant, staff = await _get_tenant_context(user, db)
    stmt = select(Booking).where(Booking.tenant_id == tenant.id)
    if staff is not None:
        stmt = stmt.where(or_(Booking.staff_id == staff.id, Booking.pro_id == staff.team_key))
    if date_from.strip():
        stmt = stmt.where(Booking.booking_date >= date_from.strip())
    if date_to.strip():
        stmt = stmt.where(Booking.booking_date <= date_to.strip())
    rows = (await db.execute(stmt)).scalars().all()

    today_iso = date.today().isoformat()
    all_stmt = select(Booking).where(Booking.tenant_id == tenant.id)
    if staff is not None:
        all_stmt = all_stmt.where(or_(Booking.staff_id == staff.id, Booking.pro_id == staff.team_key))
    all_rows = (await db.execute(all_stmt)).scalars().all()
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

    commissions_pending = round(
        sum(float(b.commission_amount or 0) for b in active_rows if b.commission_status != "Pago"),
        2,
    )
    commissions_paid = round(
        sum(float(b.commission_amount or 0) for b in active_rows if b.commission_status == "Pago"),
        2,
    )

    extra_inflows = 0.0
    total_outflows = 0.0
    if staff is None:
        tx_stmt = select(FinancialTransaction).where(
            FinancialTransaction.tenant_id == tenant.id,
            FinancialTransaction.status == "Pago",
        )
        if date_from.strip():
            tx_stmt = tx_stmt.where(FinancialTransaction.tx_date >= date_from.strip())
        if date_to.strip():
            tx_stmt = tx_stmt.where(FinancialTransaction.tx_date <= date_to.strip())
        for tx in (await db.execute(tx_stmt)).scalars().all():
            if tx.tx_type == "entrada":
                extra_inflows += float(tx.amount or 0)
            elif tx.tx_type == "saida":
                total_outflows += float(tx.amount or 0)
    extra_inflows = round(extra_inflows, 2)
    total_outflows = round(total_outflows, 2)
    net_profit = round((revenue_received + extra_inflows) - total_outflows, 2)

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

        pid = str(b.staff_id) if b.staff_id else (b.pro_id or "any")
        pr = by_pro_map.setdefault(
            pid,
            {
                "pro_id": b.pro_id or "any",
                "staff_id": str(b.staff_id) if b.staff_id else None,
                "pro_name": b.pro_name or "Equipe",
                "count": 0,
                "received": 0.0,
                "expected": 0.0,
                "commission_pending": 0.0,
                "commission_paid": 0.0,
                "commission_total": 0.0,
            },
        )
        pr["count"] += 1
        pr["expected"] = round(pr["expected"] + float(b.total or 0), 2)
        if b.payment_status == "Pago":
            pr["received"] = round(pr["received"] + float(b.paid_amount if b.paid_amount > 0 else b.total), 2)
        camt = float(b.commission_amount or 0)
        pr["commission_total"] = round(pr["commission_total"] + camt, 2)
        if b.commission_status == "Pago":
            pr["commission_paid"] = round(pr["commission_paid"] + camt, 2)
        else:
            pr["commission_pending"] = round(pr["commission_pending"] + camt, 2)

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
            "extra_inflows": extra_inflows,
            "total_outflows": total_outflows,
            "net_profit": net_profit,
            "commissions_pending": commissions_pending,
            "commissions_paid": commissions_paid,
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
        "customer_fields": get_customer_fields_cfg(cfg),
        "customers": [customer_dict(c) for c in res.scalars().all()],
    }


@router.post("/customers", status_code=201)
async def create_admin_customer(
    payload: AdminCustomerCreateIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    pnorm = normalize_phone(payload.phone)
    if len(pnorm) < 8:
        raise HTTPException(status_code=400, detail="Informe um WhatsApp válido com DDD.")
    exists = await db.execute(
        select(Customer).where(Customer.tenant_id == tenant.id, Customer.phone_norm == pnorm)
    )
    if exists.scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Já existe cliente cadastrado com este WhatsApp.")

    pwd = payload.password.strip() or uuid.uuid4().hex[:8]
    cust = Customer(
        tenant_id=tenant.id,
        name=payload.name.strip(),
        phone=payload.phone.strip(),
        phone_norm=pnorm,
        email=payload.email.strip(),
        password_hash=hash_password(pwd),
        birth_date=payload.birth_date.strip(),
        cpf=payload.cpf.strip(),
        instagram=payload.instagram.strip(),
        address=payload.address.strip(),
        referral_source=payload.referral_source.strip(),
        preferences=payload.preferences.strip(),
        allergies=payload.allergies.strip(),
        extra_answers=payload.extra_answers or {},
        notes=payload.notes.strip(),
        profile_requested=payload.profile_requested,
        profile_completed=bool(payload.birth_date or payload.preferences or payload.allergies or payload.instagram),
    )
    db.add(cust)
    await db.commit()
    await db.refresh(cust)
    return customer_dict(cust)


@router.patch("/customers/{customer_id}")
async def update_admin_customer(
    customer_id: str,
    payload: AdminCustomerPatchIn,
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

    if payload.name is not None:
        cust.name = payload.name.strip()
    if payload.phone is not None:
        pnorm = normalize_phone(payload.phone)
        if len(pnorm) < 8:
            raise HTTPException(status_code=400, detail="WhatsApp inválido.")
        dup = await db.execute(
            select(Customer).where(Customer.tenant_id == tenant.id, Customer.phone_norm == pnorm, Customer.id != cust.id)
        )
        if dup.scalar_one_or_none():
            raise HTTPException(status_code=409, detail="Outro cliente já usa este WhatsApp.")
        cust.phone = payload.phone.strip()
        cust.phone_norm = pnorm
    if payload.email is not None:
        cust.email = payload.email.strip()
    if payload.birth_date is not None:
        cust.birth_date = payload.birth_date.strip()
    if payload.cpf is not None:
        cust.cpf = payload.cpf.strip()
    if payload.instagram is not None:
        cust.instagram = payload.instagram.strip()
    if payload.address is not None:
        cust.address = payload.address.strip()
    if payload.referral_source is not None:
        cust.referral_source = payload.referral_source.strip()
    if payload.preferences is not None:
        cust.preferences = payload.preferences.strip()
    if payload.allergies is not None:
        cust.allergies = payload.allergies.strip()
    if payload.extra_answers is not None:
        cust.extra_answers = payload.extra_answers
    if payload.notes is not None:
        cust.notes = payload.notes.strip()
    if payload.profile_requested is not None:
        cust.profile_requested = payload.profile_requested
    if payload.profile_completed is not None:
        cust.profile_completed = payload.profile_completed
    if payload.is_active is not None:
        cust.is_active = payload.is_active
    if payload.new_password.strip():
        if len(payload.new_password.strip()) < 4:
            raise HTTPException(status_code=400, detail="Nova senha deve ter pelo menos 4 caracteres.")
        cust.password_hash = hash_password(payload.new_password.strip())

    await db.commit()
    await db.refresh(cust)
    return customer_dict(cust)


@router.put("/customer-fields")
async def update_customer_fields_config(
    payload: CustomerFieldsConfigIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    cf = {
        "askInApp": payload.askInApp,
        "fields": payload.fields,
        "customQuestions": [q.strip()[:120] for q in payload.customQuestions if q.strip()][:8],
    }
    draft = deepcopy(tenant.draft_config or {})
    draft["customerFields"] = cf
    tenant.draft_config = draft
    if tenant.published and tenant.published_config:
        pub = deepcopy(tenant.published_config)
        pub["customerFields"] = cf
        tenant.published_config = pub
    await db.commit()
    return get_customer_fields_cfg(draft)


@router.get("/staff")
async def list_staff(
    date_from: str = Query(default=""),
    date_to: str = Query(default=""),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    rows = await ensure_staff_synced(db, tenant)

    user_emails: dict[uuid.UUID, str] = {}
    uids = [s.user_id for s in rows if s.user_id]
    if uids:
        u_res = await db.execute(select(User).where(User.id.in_(uids)))
        user_emails = {u.id: u.email for u in u_res.scalars().all()}

    b_stmt = select(Booking).where(Booking.tenant_id == tenant.id, Booking.status != "Cancelado")
    if date_from.strip():
        b_stmt = b_stmt.where(Booking.booking_date >= date_from.strip())
    if date_to.strip():
        b_stmt = b_stmt.where(Booking.booking_date <= date_to.strip())
    bks = (await db.execute(b_stmt)).scalars().all()

    out = []
    for s in rows:
        item = staff_dict(s, user_emails.get(s.user_id, "") if s.user_id else "")
        my_bks = [b for b in bks if b.staff_id == s.id or b.pro_id == s.team_key]
        item["bookings_count"] = len(my_bks)
        item["revenue_total"] = round(sum(float(b.total or 0) for b in my_bks), 2)
        item["commission_pending"] = round(
            sum(float(b.commission_amount or 0) for b in my_bks if b.commission_status != "Pago"), 2
        )
        item["commission_paid"] = round(
            sum(float(b.commission_amount or 0) for b in my_bks if b.commission_status == "Pago"), 2
        )
        out.append(item)
    return out


@router.post("/staff", status_code=201)
async def create_staff_member(
    payload: StaffCreateIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    rows = await ensure_staff_synced(db, tenant)
    if len(rows) >= tenant.max_pros:
        raise HTTPException(status_code=400, detail=f"Seu plano permite até {tenant.max_pros} profissionais.")

    linked_user_id = None
    email = payload.email.strip().lower()
    if payload.create_login:
        if not email:
            raise HTTPException(status_code=400, detail="Informe o e-mail para criar o acesso do funcionário.")
        if len(payload.password.strip()) < 6:
            raise HTTPException(status_code=400, detail="A senha do funcionário deve ter pelo menos 6 caracteres.")
        dup = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
        if dup:
            raise HTTPException(status_code=409, detail="Este e-mail já está em uso por outro usuário.")
        u = User(
            email=email,
            name=payload.name.strip(),
            phone=payload.phone.strip(),
            password_hash=hash_password(payload.password.strip()),
            role="staff",
            is_active=payload.is_active,
        )
        db.add(u)
        await db.flush()
        linked_user_id = u.id

    sm = StaffMember(
        tenant_id=tenant.id,
        user_id=linked_user_id,
        team_key=f"t{uuid.uuid4().hex[:6]}",
        name=payload.name.strip(),
        role_title=payload.role_title.strip() or "Especialista",
        phone=payload.phone.strip(),
        email=email,
        color=payload.color.strip() or "#6c5ce7",
        commission_pct=payload.commission_pct,
        is_active=payload.is_active,
        notes=payload.notes.strip(),
    )
    db.add(sm)
    await db.flush()
    await sync_staff_to_config(db, tenant)
    await db.commit()
    await db.refresh(sm)
    return staff_dict(sm, email)


@router.patch("/staff/{staff_id}")
async def update_staff_member(
    staff_id: str,
    payload: StaffPatchIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    try:
        sid = uuid.UUID(staff_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="ID inválido.") from exc

    sm = (await db.execute(select(StaffMember).where(StaffMember.id == sid, StaffMember.tenant_id == tenant.id))).scalar_one_or_none()
    if not sm:
        raise HTTPException(status_code=404, detail="Funcionário não encontrado.")

    if payload.name is not None:
        sm.name = payload.name.strip()
    if payload.role_title is not None:
        sm.role_title = payload.role_title.strip()
    if payload.phone is not None:
        sm.phone = payload.phone.strip()
    if payload.email is not None:
        sm.email = payload.email.strip().lower()
    if payload.color is not None:
        sm.color = payload.color.strip()
    if payload.commission_pct is not None:
        sm.commission_pct = payload.commission_pct
    if payload.is_active is not None:
        sm.is_active = payload.is_active
    if payload.notes is not None:
        sm.notes = payload.notes.strip()

    if sm.user_id:
        u = (await db.execute(select(User).where(User.id == sm.user_id))).scalar_one_or_none()
        if u:
            u.name = sm.name
            u.is_active = sm.is_active
            if sm.email and sm.email != u.email:
                dup = (await db.execute(select(User).where(User.email == sm.email, User.id != u.id))).scalar_one_or_none()
                if dup:
                    raise HTTPException(status_code=409, detail="E-mail já utilizado.")
                u.email = sm.email
            if payload.new_password.strip():
                if len(payload.new_password.strip()) < 6:
                    raise HTTPException(status_code=400, detail="Senha deve ter pelo menos 6 caracteres.")
                u.password_hash = hash_password(payload.new_password.strip())
    elif payload.create_login:
        email = (payload.email or sm.email).strip().lower()
        if not email:
            raise HTTPException(status_code=400, detail="Informe um e-mail para o login.")
        if len(payload.new_password.strip()) < 6:
            raise HTTPException(status_code=400, detail="Senha deve ter pelo menos 6 caracteres.")
        dup = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
        if dup:
            raise HTTPException(status_code=409, detail="Este e-mail já está em uso.")
        u = User(
            email=email,
            name=sm.name,
            phone=sm.phone,
            password_hash=hash_password(payload.new_password.strip()),
            role="staff",
            is_active=sm.is_active,
        )
        db.add(u)
        await db.flush()
        sm.user_id = u.id
        sm.email = email

    await sync_staff_to_config(db, tenant)
    await db.commit()
    await db.refresh(sm)
    return staff_dict(sm)


@router.delete("/staff/{staff_id}")
async def delete_staff_member(
    staff_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    try:
        sid = uuid.UUID(staff_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="ID inválido.") from exc

    sm = (await db.execute(select(StaffMember).where(StaffMember.id == sid, StaffMember.tenant_id == tenant.id))).scalar_one_or_none()
    if not sm:
        raise HTTPException(status_code=404, detail="Funcionário não encontrado.")

    if sm.user_id:
        u = (await db.execute(select(User).where(User.id == sm.user_id))).scalar_one_or_none()
        if u:
            u.is_active = False

    await db.delete(sm)
    await db.flush()
    await sync_staff_to_config(db, tenant)
    await db.commit()
    return {"ok": True}


@router.post("/staff/{staff_id}/settle-commissions")
async def settle_staff_commissions(
    staff_id: str,
    payload: SettleCommissionsIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    try:
        sid = uuid.UUID(staff_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="ID inválido.") from exc

    sm = (await db.execute(select(StaffMember).where(StaffMember.id == sid, StaffMember.tenant_id == tenant.id))).scalar_one_or_none()
    if not sm:
        raise HTTPException(status_code=404, detail="Funcionário não encontrado.")

    stmt = select(Booking).where(
        Booking.tenant_id == tenant.id,
        Booking.status != "Cancelado",
        Booking.commission_status != "Pago",
        or_(Booking.staff_id == sm.id, Booking.pro_id == sm.team_key),
    )
    if payload.date_from.strip():
        stmt = stmt.where(Booking.booking_date >= payload.date_from.strip())
    if payload.date_to.strip():
        stmt = stmt.where(Booking.booking_date <= payload.date_to.strip())
    bks = (await db.execute(stmt)).scalars().all()

    now = datetime.now(timezone.utc)
    settled_amount = 0.0
    settled_count = 0
    for b in bks:
        amt = float(b.commission_amount or 0)
        b.commission_status = "Pago"
        b.commission_paid_at = now
        settled_amount += amt
        settled_count += 1

    settled_amount = round(settled_amount, 2)
    if payload.record_expense and settled_amount > 0:
        db.add(
            FinancialTransaction(
                tenant_id=tenant.id,
                tx_type="saida",
                category="Comissão",
                description=f"Repasse comissão {sm.name} ({settled_count} atendimentos)",
                amount=settled_amount,
                payment_method=payload.payment_method,
                status="Pago",
                tx_date=date.today().isoformat(),
                staff_id=sm.id,
                staff_name=sm.name,
            )
        )

    await db.commit()
    return {"settled_count": settled_count, "settled_amount": settled_amount}


@router.get("/finance")
async def list_financial_transactions(
    date_from: str = Query(default=""),
    date_to: str = Query(default=""),
    tx_type: str = Query(default="all"),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    stmt = select(FinancialTransaction).where(FinancialTransaction.tenant_id == tenant.id)
    if date_from.strip():
        stmt = stmt.where(FinancialTransaction.tx_date >= date_from.strip())
    if date_to.strip():
        stmt = stmt.where(FinancialTransaction.tx_date <= date_to.strip())
    if tx_type in {"entrada", "saida"}:
        stmt = stmt.where(FinancialTransaction.tx_type == tx_type)
    stmt = stmt.order_by(FinancialTransaction.tx_date.desc(), FinancialTransaction.created_at.desc())
    rows = (await db.execute(stmt)).scalars().all()
    return [_tx_dict(t) for t in rows]


@router.post("/finance", status_code=201)
async def create_financial_transaction(
    payload: FinancialTxIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    staff_uuid = None
    staff_name = ""
    if payload.staff_id.strip():
        try:
            suid = uuid.UUID(payload.staff_id.strip())
            sm = (await db.execute(select(StaffMember).where(StaffMember.id == suid, StaffMember.tenant_id == tenant.id))).scalar_one_or_none()
            if sm:
                staff_uuid = sm.id
                staff_name = sm.name
        except ValueError:
            pass

    tx = FinancialTransaction(
        tenant_id=tenant.id,
        tx_type=payload.tx_type,
        category=payload.category.strip() or "Outros",
        description=payload.description.strip(),
        amount=round(float(payload.amount), 2),
        payment_method=payload.payment_method,
        status=payload.status,
        tx_date=payload.tx_date,
        staff_id=staff_uuid,
        staff_name=staff_name,
    )
    db.add(tx)
    await db.commit()
    await db.refresh(tx)
    return _tx_dict(tx)


@router.patch("/finance/{tx_id}")
async def update_financial_transaction(
    tx_id: str,
    payload: FinancialTxPatchIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    try:
        tid = uuid.UUID(tx_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="ID inválido.") from exc

    tx = (await db.execute(select(FinancialTransaction).where(FinancialTransaction.id == tid, FinancialTransaction.tenant_id == tenant.id))).scalar_one_or_none()
    if not tx:
        raise HTTPException(status_code=404, detail="Lançamento não encontrado.")

    if payload.status is not None:
        tx.status = payload.status
    if payload.amount is not None:
        tx.amount = round(float(payload.amount), 2)
    if payload.category is not None:
        tx.category = payload.category.strip()
    if payload.description is not None:
        tx.description = payload.description.strip()
    if payload.payment_method is not None:
        tx.payment_method = payload.payment_method
    if payload.tx_date is not None:
        tx.tx_date = payload.tx_date

    await db.commit()
    await db.refresh(tx)
    return _tx_dict(tx)


@router.delete("/finance/{tx_id}")
async def delete_financial_transaction(
    tx_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_my_tenant(user, db)
    try:
        tid = uuid.UUID(tx_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="ID inválido.") from exc

    tx = (await db.execute(select(FinancialTransaction).where(FinancialTransaction.id == tid, FinancialTransaction.tenant_id == tenant.id))).scalar_one_or_none()
    if not tx:
        raise HTTPException(status_code=404, detail="Lançamento não encontrado.")
    await db.delete(tx)
    await db.commit()
    return {"ok": True}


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
