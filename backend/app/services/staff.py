from copy import deepcopy
import uuid
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.models import StaffMember, Tenant, User


def staff_dict(s: StaffMember, user_email: str = "") -> dict:
    return {
        "id": str(s.id),
        "tenant_id": str(s.tenant_id),
        "user_id": str(s.user_id) if s.user_id else None,
        "team_key": s.team_key,
        "name": s.name,
        "role_title": s.role_title,
        "phone": s.phone,
        "email": s.email or user_email,
        "color": s.color,
        "commission_pct": float(s.commission_pct or 0),
        "is_active": s.is_active,
        "notes": s.notes,
        "has_login": bool(s.user_id),
        "created_at": s.created_at.isoformat(),
    }


async def ensure_staff_synced(db: AsyncSession, tenant: Tenant) -> list[StaffMember]:
    res = await db.execute(
        select(StaffMember).where(StaffMember.tenant_id == tenant.id).order_by(StaffMember.created_at.asc())
    )
    rows = list(res.scalars().all())
    if rows:
        return rows

    team_cfg = (tenant.draft_config or {}).get("team") or []
    created: list[StaffMember] = []
    for item in team_cfg:
        name = str(item.get("name") or "").strip()
        if not name:
            continue
        tkey = str(item.get("id") or f"t{uuid.uuid4().hex[:6]}")
        sm = StaffMember(
            tenant_id=tenant.id,
            team_key=tkey,
            name=name[:120],
            role_title=str(item.get("role") or "Especialista")[:120],
            color=str(item.get("color") or "#6c5ce7")[:16],
            commission_pct=40.0,
            is_active=True,
        )
        db.add(sm)
        created.append(sm)
    if created:
        await db.commit()
        for s in created:
            await db.refresh(s)
    return created


async def sync_staff_to_config(db: AsyncSession, tenant: Tenant) -> None:
    res = await db.execute(
        select(StaffMember).where(StaffMember.tenant_id == tenant.id).order_by(StaffMember.created_at.asc())
    )
    rows = [s for s in res.scalars().all() if s.is_active]

    def _merge(cfg: dict) -> dict:
        out = deepcopy(cfg or {})
        old_map = {str(t.get("id")): t for t in (out.get("team") or []) if t.get("id")}
        new_team = []
        for s in rows:
            prev = old_map.get(s.team_key, {})
            entry = {
                "id": s.team_key,
                "name": s.name,
                "role": s.role_title,
                "rate": prev.get("rate") or "5.0",
                "color": s.color,
            }
            if prev.get("img"):
                entry["img"] = prev["img"]
            new_team.append(entry)
        out["team"] = new_team
        return out

    tenant.draft_config = _merge(tenant.draft_config or {})
    if tenant.published and tenant.published_config:
        tenant.published_config = _merge(tenant.published_config)


async def resolve_staff_for_pro(
    db: AsyncSession,
    tenant: Tenant,
    pro_id: str | None,
    staff_id: str | None = None,
) -> StaffMember | None:
    rows = await ensure_staff_synced(db, tenant)
    if staff_id:
        try:
            sid = uuid.UUID(str(staff_id))
            found = next((s for s in rows if s.id == sid), None)
            if found:
                return found
        except ValueError:
            pass
    if pro_id and pro_id != "any":
        found = next((s for s in rows if s.team_key == pro_id), None)
        if found:
            return found
    return None
