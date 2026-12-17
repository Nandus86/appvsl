import random
import urllib.parse
from datetime import datetime
from fastapi import APIRouter, Depends, Header, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import (
    create_customer_token,
    decode_customer_token_optional,
    hash_password,
    verify_password,
)
from app.models.models import Booking, Customer, Tenant
from app.schemas import (
    CustomerLoginIn,
    CustomerProfileSelfIn,
    CustomerRegisterIn,
    CustomerRescheduleIn,
    PublicBookingIn,
)
from app.services.loyalty import customer_dict, get_customer_fields_cfg, get_loyalty_cfg, normalize_phone
from app.services.slots import compute_slots, wa_clean
from app.services.staff import resolve_staff_for_pro

router = APIRouter(prefix="/api/v1/public", tags=["public"])


async def _get_live_tenant(slug: str, db: AsyncSession) -> Tenant:
    res = await db.execute(select(Tenant).where(Tenant.slug == slug.strip().lower()))
    tenant = res.scalar_one_or_none()
    if not tenant:
        raise HTTPException(
            status_code=404,
            detail={"code": "NOT_FOUND", "message": "Empresa não encontrada."},
        )
    if tenant.status == "blocked":
        raise HTTPException(
            status_code=403,
            detail={
                "code": "TENANT_BLOCKED",
                "message": tenant.blocked_reason or "Aplicativo temporariamente suspenso pela administração.",
            },
        )
    if tenant.status == "pending":
        raise HTTPException(
            status_code=403,
            detail={
                "code": "TENANT_PENDING",
                "message": "Aplicativo aguardando liberação da administração.",
            },
        )
    if not tenant.published or not tenant.published_config:
        raise HTTPException(
            status_code=404,
            detail={
                "code": "NOT_PUBLISHED",
                "message": "Esta empresa ainda não publicou o aplicativo.",
            },
        )
    return tenant


def _fmt_date_br(iso: str) -> str:
    try:
        d = datetime.strptime(iso, "%Y-%m-%d")
        w = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"][d.weekday()]
        return f"{w}., {d.strftime('%d/%m')}"
    except ValueError:
        return iso


def _money_br(v: float) -> str:
    s = f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"R$ {s}"


def _build_wa_msg(cfg: dict, bk_data: dict) -> str:
    channels = cfg.get("channels") or {}
    tpl = channels.get("waTpl") or (
        "Olá! Gostaria de confirmar meu agendamento:\n"
        "• Serviços: {servicos}\n"
        "• Profissional: {profissional}\n"
        "• Data: {data} às {hora}\n"
        "• Nome: {cliente}\n"
        "• Valor estimado: {valor}"
    )
    return (
        tpl.replace("{cliente}", bk_data["customer_name"])
        .replace("{servicos}", bk_data["services_text"])
        .replace("{profissional}", bk_data["pro_name"])
        .replace("{data}", _fmt_date_br(bk_data["booking_date"]))
        .replace("{hora}", bk_data["booking_time"])
        .replace("{valor}", _money_br(bk_data["total"]) if bk_data["total"] else "Sob consulta")
    )


@router.get("/{slug}")
async def get_public_app(slug: str, db: AsyncSession = Depends(get_db)):
    tenant = await _get_live_tenant(slug, db)
    return {
        "id": str(tenant.id),
        "slug": tenant.slug,
        "name": tenant.name,
        "niche": tenant.niche,
        "config": tenant.published_config,
        "customer_fields": get_customer_fields_cfg(tenant.published_config),
    }


@router.get("/{slug}/slots")
async def get_public_slots(
    slug: str,
    date: str = Query(..., pattern=r"^\d{4}-\d{2}-\d{2}$"),
    pro_id: str = Query(default="any"),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_live_tenant(slug, db)
    res = await db.execute(
        select(Booking.pro_id, Booking.booking_time).where(
            Booking.tenant_id == tenant.id,
            Booking.booking_date == date,
            Booking.status != "Cancelado",
        )
    )
    taken = [(r[0], r[1]) for r in res.all()]
    slots = compute_slots(tenant.published_config, date, pro_id, taken)
    return {"date": date, "pro_id": pro_id, "slots": slots}


@router.post("/{slug}/customers/register", status_code=201)
async def register_customer(
    slug: str,
    payload: CustomerRegisterIn,
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_live_tenant(slug, db)
    pnorm = normalize_phone(payload.phone)
    if len(pnorm) < 8:
        raise HTTPException(status_code=400, detail="Informe um número de WhatsApp válido com DDD.")

    exists = await db.execute(
        select(Customer).where(Customer.tenant_id == tenant.id, Customer.phone_norm == pnorm)
    )
    if exists.scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Este WhatsApp já tem cadastro. Faça login para entrar.")

    cust = Customer(
        tenant_id=tenant.id,
        name=payload.name.strip(),
        phone=payload.phone.strip(),
        phone_norm=pnorm,
        email=payload.email.strip(),
        password_hash=hash_password(payload.password),
    )
    db.add(cust)
    await db.flush()

    # Link any previous bookings from this phone
    prev_res = await db.execute(
        select(Booking).where(Booking.tenant_id == tenant.id, Booking.customer_id.is_(None))
    )
    for b in prev_res.scalars().all():
        if normalize_phone(b.customer_phone) == pnorm:
            b.customer_id = cust.id

    await db.commit()
    await db.refresh(cust)
    tok = create_customer_token(cust.id, tenant.id)
    return {
        "access_token": tok,
        "customer": customer_dict(cust),
        "loyalty": get_loyalty_cfg(tenant.published_config),
    }


@router.post("/{slug}/customers/login")
async def login_customer(
    slug: str,
    payload: CustomerLoginIn,
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_live_tenant(slug, db)
    pnorm = normalize_phone(payload.phone)
    res = await db.execute(
        select(Customer).where(Customer.tenant_id == tenant.id, Customer.phone_norm == pnorm)
    )
    cust = res.scalar_one_or_none()
    if not cust or not verify_password(payload.password, cust.password_hash):
        raise HTTPException(status_code=401, detail="WhatsApp ou senha incorretos.")
    if not cust.is_active:
        raise HTTPException(status_code=403, detail="Cadastro temporariamente bloqueado pelo estabelecimento.")

    tok = create_customer_token(cust.id, tenant.id)
    return {
        "access_token": tok,
        "customer": customer_dict(cust),
        "loyalty": get_loyalty_cfg(tenant.published_config),
        "customer_fields": get_customer_fields_cfg(tenant.published_config),
    }


async def _require_customer(slug: str, authorization: str | None, db: AsyncSession) -> tuple[Tenant, Customer]:
    tenant = await _get_live_tenant(slug, db)
    parsed = decode_customer_token_optional(authorization)
    if not parsed or parsed[1] != tenant.id:
        raise HTTPException(status_code=401, detail="Faça login com seu WhatsApp para acessar.")
    res = await db.execute(
        select(Customer).where(Customer.id == parsed[0], Customer.tenant_id == tenant.id)
    )
    cust = res.scalar_one_or_none()
    if not cust:
        raise HTTPException(status_code=401, detail="Cliente não encontrado.")
    if not cust.is_active:
        raise HTTPException(status_code=403, detail="Cadastro temporariamente bloqueado pelo estabelecimento.")
    return tenant, cust


@router.get("/{slug}/customers/me")
async def get_customer_me(
    slug: str,
    authorization: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    tenant, cust = await _require_customer(slug, authorization, db)
    res = await db.execute(
        select(Booking)
        .where(Booking.tenant_id == tenant.id, Booking.customer_id == cust.id)
        .order_by(Booking.booking_date.desc(), Booking.booking_time.desc(), Booking.created_at.desc())
    )
    rows = res.scalars().all()
    return {
        "customer": customer_dict(cust),
        "loyalty": get_loyalty_cfg(tenant.published_config),
        "customer_fields": get_customer_fields_cfg(tenant.published_config),
        "bookings": [
            {
                "id": str(b.id),
                "code": b.code,
                "customer_name": b.customer_name,
                "booking_date": b.booking_date,
                "booking_time": b.booking_time,
                "duration_min": b.duration_min,
                "pro_id": b.pro_id,
                "pro_name": b.pro_name,
                "services_text": b.services_text,
                "total": float(b.total or 0),
                "channel": b.channel,
                "status": b.status,
                "loyalty_awarded": b.loyalty_awarded,
                "loyalty_redeemed": b.loyalty_redeemed,
            }
            for b in rows
        ],
    }


@router.put("/{slug}/customers/profile")
async def update_customer_self_profile(
    slug: str,
    payload: CustomerProfileSelfIn,
    authorization: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    _, cust = await _require_customer(slug, authorization, db)
    if payload.name is not None:
        cust.name = payload.name.strip()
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
    cust.profile_completed = True
    cust.profile_requested = False
    await db.commit()
    await db.refresh(cust)
    return {"customer": customer_dict(cust)}


@router.post("/{slug}/bookings", status_code=201)
async def create_public_booking(
    slug: str,
    payload: PublicBookingIn,
    authorization: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_live_tenant(slug, db)
    cfg = tenant.published_config or {}
    services_map = {str(s.get("id")): s for s in (cfg.get("services") or []) if s.get("id")}
    chosen = [services_map[sid] for sid in payload.service_ids if sid in services_map]
    if not chosen:
        raise HTTPException(status_code=400, detail="Selecione ao menos um serviço válido.")

    res = await db.execute(
        select(Booking.pro_id, Booking.booking_time).where(
            Booking.tenant_id == tenant.id,
            Booking.booking_date == payload.booking_date,
            Booking.status != "Cancelado",
        )
    )
    taken = [(r[0], r[1]) for r in res.all()]
    slots = compute_slots(cfg, payload.booking_date, payload.pro_id, taken)
    slot_entry = next((s for s in slots if s["time"] == payload.booking_time), None)
    if not slot_entry or slot_entry["busy"]:
        raise HTTPException(status_code=409, detail="Este horário acabou de ser ocupado. Escolha outro.")

    # Resolve or auto-register/login customer
    cust: Customer | None = None
    issued_token: str | None = None
    parsed = decode_customer_token_optional(authorization)
    if parsed and parsed[1] == tenant.id:
        cust = (
            await db.execute(select(Customer).where(Customer.id == parsed[0], Customer.tenant_id == tenant.id))
        ).scalar_one_or_none()

    pnorm = normalize_phone(payload.customer_phone)
    if not cust and len(pnorm) >= 8:
        existing_c = (
            await db.execute(select(Customer).where(Customer.tenant_id == tenant.id, Customer.phone_norm == pnorm))
        ).scalar_one_or_none()
        if payload.customer_password.strip():
            if existing_c:
                if not verify_password(payload.customer_password, existing_c.password_hash):
                    raise HTTPException(
                        status_code=401,
                        detail="Este WhatsApp já tem cadastro. Senha incorreta.",
                    )
                cust = existing_c
                issued_token = create_customer_token(cust.id, tenant.id)
            else:
                if len(payload.customer_password.strip()) < 4:
                    raise HTTPException(status_code=400, detail="A senha de acesso deve ter pelo menos 4 caracteres.")
                cust = Customer(
                    tenant_id=tenant.id,
                    name=payload.customer_name.strip(),
                    phone=payload.customer_phone.strip(),
                    phone_norm=pnorm,
                    password_hash=hash_password(payload.customer_password.strip()),
                )
                db.add(cust)
                await db.flush()
                issued_token = create_customer_token(cust.id, tenant.id)
        elif existing_c:
            cust = existing_c

    subtotal = sum(float(s.get("price") or 0) for s in chosen)
    dur = sum(int(s.get("dur") or 30) for s in chosen)
    coupon_code = payload.coupon_code.strip().upper()
    discount = 0.0
    applied_coupon = ""
    loyalty_redeemed = False
    loy = get_loyalty_cfg(cfg)

    if payload.use_loyalty_reward and cust and loy["enabled"] and cust.rewards_available > 0:
        cust.rewards_available -= 1
        cust.rewards_redeemed += 1
        discount = subtotal * (loy["rewardPct"] / 100.0)
        applied_coupon = "FIDELIDADE"
        loyalty_redeemed = True
    elif coupon_code:
        cpn = next((c for c in (cfg.get("coupons") or []) if str(c.get("code", "")).upper() == coupon_code), None)
        if cpn:
            applied_coupon = coupon_code
            discount = subtotal * (float(cpn.get("off") or 0) / 100.0)
    total = round(max(0.0, subtotal - discount), 2)

    staff_obj = await resolve_staff_for_pro(db, tenant, payload.pro_id)
    team_map = {str(t.get("id")): t for t in (cfg.get("team") or []) if t.get("id")}
    pro_name = "Sem preferência"
    if staff_obj:
        pro_name = staff_obj.name
    elif payload.pro_id != "any" and payload.pro_id in team_map:
        pro_name = str(team_map[payload.pro_id].get("name") or "Equipe")

    comm_pct = float(staff_obj.commission_pct or 0) if staff_obj else 0.0
    comm_amount = round(total * comm_pct / 100.0, 2) if staff_obj else 0.0

    code = f"#AG{random.randint(1000, 9999)}"
    channel = "WhatsApp" if payload.channel == "WhatsApp" else "App"
    status_val = "Pendente" if channel == "WhatsApp" else "Confirmado"
    services_text = ", ".join(str(s.get("name") or "") for s in chosen)
    snapshot = [
        {"id": s.get("id"), "n": s.get("name"), "p": float(s.get("price") or 0), "d": int(s.get("dur") or 30)}
        for s in chosen
    ]

    bk = Booking(
        code=code,
        tenant_id=tenant.id,
        customer_id=cust.id if cust else None,
        customer_name=payload.customer_name.strip(),
        customer_phone=payload.customer_phone.strip(),
        note=payload.note.strip(),
        booking_date=payload.booking_date,
        booking_time=payload.booking_time,
        duration_min=dur,
        pro_id=payload.pro_id,
        pro_name=pro_name,
        staff_id=staff_obj.id if staff_obj else None,
        commission_pct=comm_pct,
        commission_amount=comm_amount,
        commission_status="Pendente",
        services_snapshot=snapshot,
        services_text=services_text,
        total=total,
        coupon_code=applied_coupon,
        payment_method=payload.payment_method,
        loyalty_redeemed=loyalty_redeemed,
        channel=channel,
        status=status_val,
    )
    db.add(bk)
    await db.commit()
    await db.refresh(bk)
    if cust:
        await db.refresh(cust)

    wa_msg = _build_wa_msg(
        cfg,
        {
            "customer_name": bk.customer_name,
            "services_text": bk.services_text,
            "pro_name": bk.pro_name,
            "booking_date": bk.booking_date,
            "booking_time": bk.booking_time,
            "total": bk.total,
        },
    )
    wa_digits = wa_clean(cfg.get("whatsapp") or "")
    wa_url = f"https://wa.me/{wa_digits}?text={urllib.parse.quote(wa_msg)}" if wa_digits else ""

    return {
        "id": str(bk.id),
        "code": bk.code,
        "customer_name": bk.customer_name,
        "customer_phone": bk.customer_phone,
        "booking_date": bk.booking_date,
        "booking_time": bk.booking_time,
        "duration_min": bk.duration_min,
        "pro_id": bk.pro_id,
        "pro_name": bk.pro_name,
        "services_text": bk.services_text,
        "total": bk.total,
        "coupon_code": bk.coupon_code,
        "loyalty_redeemed": bk.loyalty_redeemed,
        "payment_method": bk.payment_method,
        "channel": bk.channel,
        "status": bk.status,
        "wa_message": wa_msg,
        "wa_url": wa_url,
        "customer_token": issued_token,
        "customer": customer_dict(cust) if cust else None,
    }


@router.post("/{slug}/bookings/{code}/reschedule")
async def reschedule_customer_booking(
    slug: str,
    code: str,
    payload: CustomerRescheduleIn,
    authorization: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    tenant, cust = await _require_customer(slug, authorization, db)
    clean_code = code if code.startswith("#") else f"#{code}"
    res = await db.execute(
        select(Booking).where(Booking.tenant_id == tenant.id, Booking.code == clean_code)
    )
    bk = res.scalar_one_or_none()
    if not bk:
        raise HTTPException(status_code=404, detail="Agendamento não encontrado.")
    if bk.customer_id != cust.id and normalize_phone(bk.customer_phone) != cust.phone_norm:
        raise HTTPException(status_code=403, detail="Este agendamento não pertence à sua conta.")
    if bk.status in {"Concluído", "Cancelado"}:
        raise HTTPException(status_code=400, detail="Não é possível reagendar um horário já concluído ou cancelado.")

    cfg = tenant.published_config or {}
    new_pro_id = payload.pro_id if payload.pro_id is not None else bk.pro_id
    taken_res = await db.execute(
        select(Booking.pro_id, Booking.booking_time).where(
            Booking.tenant_id == tenant.id,
            Booking.booking_date == payload.booking_date,
            Booking.status != "Cancelado",
            Booking.id != bk.id,
        )
    )
    taken = [(r[0], r[1]) for r in taken_res.all()]
    slots = compute_slots(cfg, payload.booking_date, new_pro_id, taken)
    slot_entry = next((s for s in slots if s["time"] == payload.booking_time), None)
    if not slot_entry or slot_entry["busy"]:
        raise HTTPException(status_code=409, detail="Novo horário indisponível. Escolha outro.")

    bk.booking_date = payload.booking_date
    bk.booking_time = payload.booking_time
    bk.pro_id = new_pro_id
    staff_obj = await resolve_staff_for_pro(db, tenant, new_pro_id)
    team_map = {str(t.get("id")): t for t in (cfg.get("team") or []) if t.get("id")}
    if staff_obj:
        bk.staff_id = staff_obj.id
        bk.pro_name = staff_obj.name
        bk.commission_pct = float(staff_obj.commission_pct or 0)
        bk.commission_amount = round(float(bk.total or 0) * bk.commission_pct / 100.0, 2)
    elif new_pro_id != "any" and new_pro_id in team_map:
        bk.staff_id = None
        bk.pro_name = str(team_map[new_pro_id].get("name") or "Equipe")
    elif new_pro_id == "any":
        bk.staff_id = None
        bk.pro_name = "Sem preferência"
        bk.commission_pct = 0.0
        bk.commission_amount = 0.0
    bk.customer_id = cust.id

    await db.commit()
    await db.refresh(bk)
    return {
        "id": str(bk.id),
        "code": bk.code,
        "booking_date": bk.booking_date,
        "booking_time": bk.booking_time,
        "pro_id": bk.pro_id,
        "pro_name": bk.pro_name,
        "status": bk.status,
    }


@router.get("/{slug}/bookings")
async def get_public_bookings_by_codes(
    slug: str,
    codes: str = Query(default=""),
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_live_tenant(slug, db)
    code_list = [c.strip() for c in codes.split(",") if c.strip()][:20]
    if not code_list:
        return []
    res = await db.execute(
        select(Booking)
        .where(Booking.tenant_id == tenant.id, Booking.code.in_(code_list))
        .order_by(Booking.created_at.desc())
    )
    rows = res.scalars().all()
    return [
        {
            "id": str(b.id),
            "code": b.code,
            "customer_name": b.customer_name,
            "booking_date": b.booking_date,
            "booking_time": b.booking_time,
            "duration_min": b.duration_min,
            "pro_name": b.pro_name,
            "services_text": b.services_text,
            "total": b.total,
            "channel": b.channel,
            "status": b.status,
        }
        for b in rows
    ]


@router.post("/{slug}/bookings/{code}/cancel")
async def cancel_public_booking(
    slug: str,
    code: str,
    db: AsyncSession = Depends(get_db),
):
    tenant = await _get_live_tenant(slug, db)
    clean_code = code if code.startswith("#") else f"#{code}"
    res = await db.execute(
        select(Booking).where(Booking.tenant_id == tenant.id, Booking.code == clean_code)
    )
    bk = res.scalar_one_or_none()
    if not bk:
        raise HTTPException(status_code=404, detail="Agendamento não encontrado.")
    bk.status = "Cancelado"
    await db.commit()
    return {"code": bk.code, "status": bk.status}
