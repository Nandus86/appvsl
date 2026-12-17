import asyncio
import os
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select, text

from app.core.config import get_settings
from app.core.database import Base, SessionLocal, engine
from app.core.security import hash_password
from app.models.models import User
from app.routers import admin, auth, public, tenant

settings = get_settings()


async def _init_db() -> None:
    last_err: Exception | None = None
    for attempt in range(1, 12):
        try:
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)
                await conn.execute(
                    text("ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_status VARCHAR(24) NOT NULL DEFAULT 'Pendente'")
                )
                await conn.execute(
                    text("ALTER TABLE bookings ADD COLUMN IF NOT EXISTS paid_amount DOUBLE PRECISION NOT NULL DEFAULT 0")
                )
                await conn.execute(
                    text("ALTER TABLE bookings ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES customers(id) ON DELETE SET NULL")
                )
                await conn.execute(
                    text("ALTER TABLE bookings ADD COLUMN IF NOT EXISTS loyalty_awarded BOOLEAN NOT NULL DEFAULT FALSE")
                )
                await conn.execute(
                    text("ALTER TABLE bookings ADD COLUMN IF NOT EXISTS loyalty_redeemed BOOLEAN NOT NULL DEFAULT FALSE")
                )
            async with SessionLocal() as db:
                email = settings.ADMIN_EMAIL.strip().lower()
                res = await db.execute(select(User).where(User.email == email))
                if not res.scalar_one_or_none():
                    db.add(
                        User(
                            email=email,
                            name="Administrador",
                            phone="",
                            password_hash=hash_password(settings.ADMIN_PASSWORD),
                            role="superadmin",
                            is_active=True,
                        )
                    )
                    await db.commit()
            return
        except Exception as exc:
            last_err = exc
            await asyncio.sleep(2)
    if last_err:
        raise last_err


@asynccontextmanager
async def lifespan(_: FastAPI):
    os.makedirs(settings.UPLOAD_DIR, exist_ok=True)
    await _init_db()
    yield


app = FastAPI(title="AgendApp Multi-tenant API", version="1.0.0", lifespan=lifespan)

origins = [o.strip() for o in settings.CORS_ORIGINS.split(",") if o.strip()] or ["*"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

os.makedirs(settings.UPLOAD_DIR, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=settings.UPLOAD_DIR, check_dir=False), name="uploads")

app.include_router(auth.router)
app.include_router(tenant.router)
app.include_router(public.router)
app.include_router(admin.router)


@app.get("/health")
@app.get("/api/health")
async def health():
    async with SessionLocal() as db:
        await db.execute(text("SELECT 1"))
    return {"status": "ok", "db": "ok"}
