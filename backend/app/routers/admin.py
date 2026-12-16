import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import hash_password, require_superadmin
from app.models.models import AuditLog, Booking, Tenant, User
from app.schemas import AdminBlockIn, AdminCreateTenantIn, AdminTenantPatchIn
from app.services.presets import build_initial_config
from app.services.slots import normalize_slug, validate_slug

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


@router.get("/dashboard")
async def admin_dashboard(
    admin: User = Depends(require_superadmin),
    db: AsyncSession = Depends(get_db),
):
    total_tenants = (await db.execute(select(func.count(Tenant.id)))).scalar() or 0
    active_tenants = (
        await db.execute(select(func.count(Tenant.id)).where(Tenant.status == "active"))
    ).scalar() or 0
    pending_tenants = (
        await db.execute(select(func.count(Tenant.id)).where(Tenant.status == "pending"))
    ).scalar() or 0
    blocked_tenants = (
        await db.execute(select(func.count(Tenant.id)).where(Tenant.status == "blocked"))
    ).scalar() or 0
    published_tenants = (
        await db.execute(select(func.count(Tenant.id)).where(Tenant.published.is_(True)))
    ).scalar() or 0
    total_bookings = (await db.execute(select(func.count(Booking.id)))).scalar() or 0
    total_revenue = (
        await db.execute(
            select(func.coalesce(func.sum(Booking.total), 0.0)).where(
                Booking.status.in_(["Confirmado", "Concluído"])
            )
        )
    ).scalar() or 0.0

    logs_res = await db.execute(select(AuditLog).order_by(AuditLog.created_at.desc()).limit(15))
    logs = logs_res.scalars().all()

    return {
        "kpis": {
            "total_tenants": total_tenants,
            "active_tenants": active_tenants,
            "pending_tenants": pending_tenants,
            "blocked_tenants": blocked_tenants,
            "published_tenants": published_tenants,
            "total_bookings": total_bookings,
            "total_revenue": float(total_revenue),
        },
        "recent_logs": [
            {
                "id": str(l.id),
                "actor_email": l.actor_email,
                "tenant_slug": l.tenant_slug,
                "action": l.action,
                "details": l.details,
                "created_at": l.created_at.isoformat(),
            }
            for l in logs
        ],
    }


@router.get("/tenants")
async def list_tenants(
    q: str = Query(default=""),
    status: str = Query(default="all"),
    admin: User = Depends(require_superadmin),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(Tenant, User)
        .join(User, Tenant.owner_id == User.id)
        .order_by(Tenant.created_at.desc())
    )
    if status != "all":
        stmt = stmt.where(Tenant.status == status)
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(
            Tenant.name.ilike(like) | Tenant.slug.ilike(like) | User.email.ilike(like)
        )

    rows = (await db.execute(stmt)).all()
    counts_res = await db.execute(
        select(Booking.tenant_id, func.count(Booking.id)).group_by(Booking.tenant_id)
    )
    counts = {r[0]: r[1] for r in counts_res.all()}

    return [
        {
            "id": str(t.id),
            "slug": t.slug,
            "name": t.name,
            "niche": t.niche,
            "status": t.status,
            "blocked_reason": t.blocked_reason,
            "plan": t.plan,
            "max_services": t.max_services,
            "max_pros": t.max_pros,
            "published": t.published,
            "published_at": t.published_at.isoformat() if t.published_at else None,
            "approved_at": t.approved_at.isoformat() if t.approved_at else None,
            "created_at": t.created_at.isoformat(),
            "bookings_count": counts.get(t.id, 0),
            "services_count": len((t.draft_config or {}).get("services") or []),
            "owner": {
                "id": str(u.id),
                "name": u.name,
                "email": u.email,
                "phone": u.phone,
            },
        }
        for t, u in rows
    ]


@router.post("/tenants", status_code=201)
async def admin_create_tenant(
    payload: AdminCreateTenantIn,
    admin: User = Depends(require_superadmin),
    db: AsyncSession = Depends(get_db),
):
    email = payload.owner_email.strip().lower()
    if (await db.execute(select(User).where(User.email == email))).scalar_one_or_none():
        raise HTTPException(status_code=409, detail="E-mail do proprietário já existe.")

    slug = normalize_slug(payload.slug.strip() or payload.business_name)
    ok, msg = validate_slug(slug)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    if (await db.execute(select(Tenant).where(Tenant.slug == slug))).scalar_one_or_none():
        raise HTTPException(status_code=409, detail=f"O endereço '/{slug}' já está em uso.")

    user = User(
        email=email,
        name=payload.owner_name.strip(),
        phone=payload.owner_phone.strip(),
        password_hash=hash_password(payload.owner_password),
        role="owner",
        is_active=True,
    )
    db.add(user)
    await db.flush()

    niche = payload.niche if payload.niche in {"barbearia", "salao", "estetica", "servicos"} else "barbearia"
    cfg = build_initial_config(payload.business_name, niche, payload.owner_phone)

    tenant = Tenant(
        owner_id=user.id,
        slug=slug,
        name=payload.business_name.strip(),
        niche=niche,
        status=payload.status,
        plan=payload.plan,
        approved_at=datetime.now(timezone.utc) if payload.status == "active" else None,
        approved_by=admin.email if payload.status == "active" else None,
        draft_config=cfg,
        published_config={},
    )
    db.add(tenant)
    await db.flush()

    db.add(
        AuditLog(
            actor_id=str(admin.id),
            actor_email=admin.email,
            tenant_id=str(tenant.id),
            tenant_slug=tenant.slug,
            action="admin_create",
            details={"status": payload.status, "plan": payload.plan},
        )
    )
    await db.commit()
    return {"id": str(tenant.id), "slug": tenant.slug, "status": tenant.status}


async def _get_tenant_by_id(tenant_id: str, db: AsyncSession) -> Tenant:
    try:
        tid = uuid.UUID(tenant_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="ID de empresa inválido.") from exc
    res = await db.execute(select(Tenant).where(Tenant.id == tid))
    t = res.scalar_one_or_none()
    if not t:
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    return t


@router.post("/tenants/{tenant_id}/approve")
async def approve_tenant(
    tenant_id: str,
    admin: User = Depends(require_superadmin),
    db: AsyncSession = Depends(get_db),
):
    t = await _get_tenant_by_id(tenant_id, db)
    t.status = "active"
    t.blocked_reason = ""
    t.approved_at = datetime.now(timezone.utc)
    t.approved_by = admin.email
    db.add(
        AuditLog(
            actor_id=str(admin.id),
            actor_email=admin.email,
            tenant_id=str(t.id),
            tenant_slug=t.slug,
            action="approve",
            details={},
        )
    )
    await db.commit()
    return {"id": str(t.id), "status": t.status}


@router.post("/tenants/{tenant_id}/block")
async def block_tenant(
    tenant_id: str,
    payload: AdminBlockIn,
    admin: User = Depends(require_superadmin),
    db: AsyncSession = Depends(get_db),
):
    t = await _get_tenant_by_id(tenant_id, db)
    t.status = "blocked"
    t.blocked_reason = payload.reason.strip() or "Acesso suspenso pela administração."
    db.add(
        AuditLog(
            actor_id=str(admin.id),
            actor_email=admin.email,
            tenant_id=str(t.id),
            tenant_slug=t.slug,
            action="block",
            details={"reason": t.blocked_reason},
        )
    )
    await db.commit()
    return {"id": str(t.id), "status": t.status, "blocked_reason": t.blocked_reason}


@router.post("/tenants/{tenant_id}/pending")
async def set_pending_tenant(
    tenant_id: str,
    admin: User = Depends(require_superadmin),
    db: AsyncSession = Depends(get_db),
):
    t = await _get_tenant_by_id(tenant_id, db)
    t.status = "pending"
    db.add(
        AuditLog(
            actor_id=str(admin.id),
            actor_email=admin.email,
            tenant_id=str(t.id),
            tenant_slug=t.slug,
            action="set_pending",
            details={},
        )
    )
    await db.commit()
    return {"id": str(t.id), "status": t.status}


@router.patch("/tenants/{tenant_id}")
async def patch_tenant(
    tenant_id: str,
    payload: AdminTenantPatchIn,
    admin: User = Depends(require_superadmin),
    db: AsyncSession = Depends(get_db),
):
    t = await _get_tenant_by_id(tenant_id, db)
    changes: dict = {}

    if payload.slug is not None:
        ns = normalize_slug(payload.slug)
        ok, msg = validate_slug(ns)
        if not ok:
            raise HTTPException(status_code=400, detail=msg)
        if ns != t.slug:
            if (await db.execute(select(Tenant).where(Tenant.slug == ns, Tenant.id != t.id))).scalar_one_or_none():
                raise HTTPException(status_code=409, detail=f"Slug '/{ns}' já existe.")
            t.slug = ns
            changes["slug"] = ns

    if payload.name is not None:
        t.name = payload.name.strip()
        changes["name"] = t.name
    if payload.plan is not None:
        t.plan = payload.plan.strip()
        changes["plan"] = t.plan
    if payload.max_services is not None:
        t.max_services = payload.max_services
        changes["max_services"] = t.max_services
    if payload.max_pros is not None:
        t.max_pros = payload.max_pros
        changes["max_pros"] = t.max_pros
    if payload.published is not None:
        t.published = payload.published
        changes["published"] = t.published

    db.add(
        AuditLog(
            actor_id=str(admin.id),
            actor_email=admin.email,
            tenant_id=str(t.id),
            tenant_slug=t.slug,
            action="patch_tenant",
            details=changes,
        )
    )
    await db.commit()
    return {"id": str(t.id), "slug": t.slug, "plan": t.plan, "published": t.published}


@router.delete("/tenants/{tenant_id}")
async def delete_tenant(
    tenant_id: str,
    admin: User = Depends(require_superadmin),
    db: AsyncSession = Depends(get_db),
):
    t = await _get_tenant_by_id(tenant_id, db)
    slug = t.slug
    tid = str(t.id)
    await db.delete(t)
    db.add(
        AuditLog(
            actor_id=str(admin.id),
            actor_email=admin.email,
            tenant_id=tid,
            tenant_slug=slug,
            action="delete_tenant",
            details={},
        )
    )
    await db.commit()
    return {"ok": True}


@router.get("/audit-logs")
async def list_audit_logs(
    admin: User = Depends(require_superadmin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(AuditLog).order_by(AuditLog.created_at.desc()).limit(100))
    rows = res.scalars().all()
    return [
        {
            "id": str(l.id),
            "actor_email": l.actor_email,
            "tenant_id": l.tenant_id,
            "tenant_slug": l.tenant_slug,
            "action": l.action,
            "details": l.details,
            "created_at": l.created_at.isoformat(),
        }
        for l in rows
    ]
