from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import (
    create_access_token,
    get_current_user,
    hash_password,
    verify_password,
)
from app.models.models import AuditLog, StaffMember, Tenant, User
from app.schemas import LoginIn, RegisterIn, TenantOut, UserOut
from app.services.presets import build_initial_config
from app.services.slots import normalize_slug, validate_slug
from app.services.staff import staff_dict

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


def _user_out(u: User) -> UserOut:
    return UserOut(
        id=u.id,
        email=u.email,
        name=u.name,
        phone=u.phone,
        role=u.role,
        is_active=u.is_active,
        created_at=u.created_at,
    )


def _tenant_out(t: Tenant) -> TenantOut:
    return TenantOut(
        id=t.id,
        owner_id=t.owner_id,
        slug=t.slug,
        name=t.name,
        niche=t.niche,
        status=t.status,
        blocked_reason=t.blocked_reason,
        plan=t.plan,
        max_services=t.max_services,
        max_pros=t.max_pros,
        published=t.published,
        published_at=t.published_at,
        approved_at=t.approved_at,
        draft_config=t.draft_config or {},
        published_config=t.published_config or {},
        created_at=t.created_at,
        updated_at=t.updated_at,
    )


@router.post("/register", status_code=status.HTTP_201_CREATED)
async def register(payload: RegisterIn, db: AsyncSession = Depends(get_db)):
    email = payload.email.strip().lower()
    existing = await db.execute(select(User).where(User.email == email))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Este e-mail já está cadastrado.")

    raw_slug = payload.slug.strip() or payload.business_name
    slug = normalize_slug(raw_slug)
    ok, msg = validate_slug(slug)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)

    slug_exists = await db.execute(select(Tenant).where(Tenant.slug == slug))
    if slug_exists.scalar_one_or_none():
        raise HTTPException(status_code=409, detail=f"O endereço '/{slug}' já está em uso. Escolha outro.")

    user = User(
        email=email,
        name=payload.name.strip(),
        phone=payload.phone.strip(),
        password_hash=hash_password(payload.password),
        role="owner",
        is_active=True,
    )
    db.add(user)
    await db.flush()

    niche = payload.niche if payload.niche in {"barbearia", "salao", "estetica", "servicos"} else "barbearia"
    cfg = build_initial_config(payload.business_name, niche, payload.phone)

    tenant = Tenant(
        owner_id=user.id,
        slug=slug,
        name=payload.business_name.strip(),
        niche=niche,
        status="active",
        approved_at=datetime.now(timezone.utc),
        approved_by="auto",
        draft_config=cfg,
        published_config={},
    )
    db.add(tenant)
    await db.flush()

    db.add(
        AuditLog(
            actor_id=str(user.id),
            actor_email=user.email,
            tenant_id=str(tenant.id),
            tenant_slug=tenant.slug,
            action="register",
            details={"niche": niche, "status": "active"},
        )
    )
    await db.commit()
    await db.refresh(user)
    await db.refresh(tenant)

    token = create_access_token(user.id, user.role)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": _user_out(user),
        "tenant": _tenant_out(tenant),
    }


@router.post("/login")
async def login(payload: LoginIn, db: AsyncSession = Depends(get_db)):
    email = payload.email.strip().lower()
    res = await db.execute(select(User).where(User.email == email))
    user = res.scalar_one_or_none()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="E-mail ou senha inválidos.")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="Conta desativada.")

    staff_obj = None
    if user.role == "staff":
        s_res = await db.execute(select(StaffMember).where(StaffMember.user_id == user.id))
        staff_obj = s_res.scalar_one_or_none()
        if not staff_obj or not staff_obj.is_active:
            raise HTTPException(status_code=403, detail="Acesso do funcionário desativado.")
        t_res = await db.execute(select(Tenant).where(Tenant.id == staff_obj.tenant_id))
        tenant = t_res.scalar_one_or_none()
    else:
        t_res = await db.execute(
            select(Tenant).where(Tenant.owner_id == user.id).order_by(Tenant.created_at.asc())
        )
        tenant = t_res.scalars().first()
    token = create_access_token(user.id, user.role)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": _user_out(user),
        "tenant": _tenant_out(tenant) if tenant else None,
        "staff": staff_dict(staff_obj, user.email) if staff_obj else None,
    }


@router.get("/me")
async def me(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    staff_obj = None
    if user.role == "staff":
        s_res = await db.execute(select(StaffMember).where(StaffMember.user_id == user.id))
        staff_obj = s_res.scalar_one_or_none()
        if not staff_obj or not staff_obj.is_active:
            raise HTTPException(status_code=403, detail="Acesso do funcionário desativado.")
        t_res = await db.execute(select(Tenant).where(Tenant.id == staff_obj.tenant_id))
        tenant = t_res.scalar_one_or_none()
    else:
        t_res = await db.execute(
            select(Tenant).where(Tenant.owner_id == user.id).order_by(Tenant.created_at.asc())
        )
        tenant = t_res.scalars().first()
    return {
        "user": _user_out(user),
        "tenant": _tenant_out(tenant) if tenant else None,
        "staff": staff_dict(staff_obj, user.email) if staff_obj else None,
    }
