import re
from datetime import datetime, timezone
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.models import Booking, Customer, Tenant


def normalize_phone(phone: str) -> str:
    digits = re.sub(r"\D", "", phone or "")
    if len(digits) > 11 and digits.startswith("55"):
        digits = digits[2:]
    return digits[:20]


def get_loyalty_cfg(config: dict | None) -> dict:
    raw = (config or {}).get("loyalty") or {}
    return {
        "enabled": raw.get("enabled", True) is not False,
        "stampsNeeded": max(2, min(20, int(raw.get("stampsNeeded") or 5))),
        "rewardTitle": str(raw.get("rewardTitle") or "50% OFF no próximo serviço").strip()[:100],
        "rewardPct": max(5, min(100, int(raw.get("rewardPct") or 50))),
    }


def get_customer_fields_cfg(config: dict | None) -> dict:
    raw = (config or {}).get("customerFields") or {}
    default_fields = {
        "birth_date": True,
        "cpf": False,
        "instagram": True,
        "address": False,
        "referral_source": True,
        "preferences": True,
        "allergies": True,
    }
    raw_fields = raw.get("fields") if isinstance(raw.get("fields"), dict) else {}
    fields = {k: bool(raw_fields.get(k, v)) for k, v in default_fields.items()}
    raw_q = raw.get("customQuestions")
    questions = (
        [str(q).strip()[:120] for q in raw_q if str(q).strip()][:8]
        if isinstance(raw_q, list)
        else [
            "Qual bebida prefere durante o atendimento?",
            "Alguma preferência especial de corte, estilo ou produto?",
        ]
    )
    return {
        "askInApp": raw.get("askInApp", True) is not False,
        "fields": fields,
        "customQuestions": questions,
    }


def customer_dict(c: Customer) -> dict:
    return {
        "id": str(c.id),
        "name": c.name,
        "phone": c.phone,
        "email": c.email,
        "stamps": c.stamps,
        "total_visits": c.total_visits,
        "rewards_available": c.rewards_available,
        "rewards_redeemed": c.rewards_redeemed,
        "birth_date": c.birth_date,
        "cpf": c.cpf,
        "instagram": c.instagram,
        "address": c.address,
        "referral_source": c.referral_source,
        "preferences": c.preferences,
        "allergies": c.allergies,
        "extra_answers": c.extra_answers or {},
        "profile_requested": c.profile_requested,
        "profile_completed": c.profile_completed,
        "is_active": c.is_active,
        "notes": c.notes,
        "last_visit_at": c.last_visit_at.isoformat() if c.last_visit_at else None,
        "created_at": c.created_at.isoformat(),
    }


async def award_loyalty_for_booking(db: AsyncSession, tenant: Tenant, bk: Booking) -> None:
    if bk.status != "Concluído" or bk.loyalty_awarded:
        return

    cfg = tenant.published_config or tenant.draft_config or {}
    loy = get_loyalty_cfg(cfg)
    if not loy["enabled"]:
        return

    cust: Customer | None = None
    if bk.customer_id:
        res = await db.execute(select(Customer).where(Customer.id == bk.customer_id, Customer.tenant_id == tenant.id))
        cust = res.scalar_one_or_none()
    if not cust and bk.customer_phone:
        pnorm = normalize_phone(bk.customer_phone)
        if len(pnorm) >= 8:
            res = await db.execute(
                select(Customer).where(Customer.tenant_id == tenant.id, Customer.phone_norm == pnorm)
            )
            cust = res.scalar_one_or_none()

    if not cust:
        return

    bk.customer_id = cust.id
    bk.loyalty_awarded = True
    cust.total_visits += 1
    cust.last_visit_at = datetime.now(timezone.utc)
    cust.stamps += 1
    needed = loy["stampsNeeded"]
    while cust.stamps >= needed:
        cust.stamps -= needed
        cust.rewards_available += 1
