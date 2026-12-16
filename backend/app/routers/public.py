import random
import urllib.parse
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.models.models import Booking, Tenant
from app.schemas import PublicBookingIn
from app.services.slots import compute_slots, wa_clean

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


@router.post("/{slug}/bookings", status_code=201)
async def create_public_booking(
    slug: str,
    payload: PublicBookingIn,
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

    subtotal = sum(float(s.get("price") or 0) for s in chosen)
    dur = sum(int(s.get("dur") or 30) for s in chosen)
    coupon_code = payload.coupon_code.strip().upper()
    discount = 0.0
    applied_coupon = ""
    if coupon_code:
        cpn = next((c for c in (cfg.get("coupons") or []) if str(c.get("code", "")).upper() == coupon_code), None)
        if cpn:
            applied_coupon = coupon_code
            discount = subtotal * (float(cpn.get("off") or 0) / 100.0)
    total = round(max(0.0, subtotal - discount), 2)

    team_map = {str(t.get("id")): t for t in (cfg.get("team") or []) if t.get("id")}
    pro_name = "Sem preferência"
    if payload.pro_id != "any" and payload.pro_id in team_map:
        pro_name = str(team_map[payload.pro_id].get("name") or "Equipe")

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
        coupon_code=applied_coupon,
        payment_method=payload.payment_method,
        channel=channel,
        status=status_val,
    )
    db.add(bk)
    await db.commit()
    await db.refresh(bk)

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
        "payment_method": bk.payment_method,
        "channel": bk.channel,
        "status": bk.status,
        "wa_message": wa_msg,
        "wa_url": wa_url,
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
