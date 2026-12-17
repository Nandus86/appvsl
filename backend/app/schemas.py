from datetime import datetime
from typing import Any
from uuid import UUID
from pydantic import BaseModel, EmailStr, Field


class RegisterIn(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(..., min_length=6, max_length=100)
    phone: str = Field(default="", max_length=40)
    business_name: str = Field(..., min_length=2, max_length=120)
    slug: str = Field(default="", max_length=64)
    niche: str = Field(default="barbearia", max_length=32)


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1, max_length=100)


class UserOut(BaseModel):
    id: UUID
    email: str
    name: str
    phone: str
    role: str
    is_active: bool
    created_at: datetime


class TenantOut(BaseModel):
    id: UUID
    owner_id: UUID
    slug: str
    name: str
    niche: str
    status: str
    blocked_reason: str
    plan: str
    max_services: int
    max_pros: int
    published: bool
    published_at: datetime | None
    approved_at: datetime | None
    draft_config: dict[str, Any]
    published_config: dict[str, Any]
    created_at: datetime
    updated_at: datetime


class TenantUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    slug: str | None = Field(default=None, max_length=64)
    niche: str | None = Field(default=None, max_length=32)
    draft_config: dict[str, Any] | None = None


class ParseTextIn(BaseModel):
    text: str = Field(..., min_length=10)


class PublicBookingIn(BaseModel):
    customer_name: str = Field(..., min_length=2, max_length=120)
    customer_phone: str = Field(default="", max_length=40)
    customer_password: str = Field(default="", max_length=100)
    use_loyalty_reward: bool = False
    note: str = Field(default="", max_length=500)
    booking_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    booking_time: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    pro_id: str = Field(default="any", max_length=64)
    service_ids: list[str] = Field(..., min_length=1)
    coupon_code: str = Field(default="", max_length=32)
    payment_method: str = Field(default="local", max_length=32)
    channel: str = Field(default="App", max_length=24)


class CustomerRegisterIn(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    phone: str = Field(..., min_length=8, max_length=40)
    password: str = Field(..., min_length=4, max_length=100)
    email: str = Field(default="", max_length=255)


class CustomerLoginIn(BaseModel):
    phone: str = Field(..., min_length=6, max_length=40)
    password: str = Field(..., min_length=1, max_length=100)


class CustomerRescheduleIn(BaseModel):
    booking_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    booking_time: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    pro_id: str | None = Field(default=None, max_length=64)


class LoyaltyConfigIn(BaseModel):
    enabled: bool = True
    stampsNeeded: int = Field(default=5, ge=2, le=20)
    rewardTitle: str = Field(default="50% OFF no próximo serviço", min_length=2, max_length=100)
    rewardPct: int = Field(default=50, ge=5, le=100)


class CustomerStampAdjustIn(BaseModel):
    delta_stamps: int = Field(default=0, ge=-10, le=20)
    delta_rewards: int = Field(default=0, ge=-5, le=10)


class StaffCreateIn(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    role_title: str = Field(default="Especialista", max_length=120)
    phone: str = Field(default="", max_length=40)
    email: str = Field(default="", max_length=255)
    color: str = Field(default="#6c5ce7", max_length=16)
    commission_pct: float = Field(default=40.0, ge=0, le=100)
    is_active: bool = True
    notes: str = Field(default="", max_length=500)
    create_login: bool = False
    password: str = Field(default="", max_length=100)


class StaffPatchIn(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    role_title: str | None = Field(default=None, max_length=120)
    phone: str | None = Field(default=None, max_length=40)
    email: str | None = Field(default=None, max_length=255)
    color: str | None = Field(default=None, max_length=16)
    commission_pct: float | None = Field(default=None, ge=0, le=100)
    is_active: bool | None = None
    notes: str | None = Field(default=None, max_length=500)
    create_login: bool = False
    new_password: str = Field(default="", max_length=100)


class SettleCommissionsIn(BaseModel):
    date_from: str = Field(default="", max_length=10)
    date_to: str = Field(default="", max_length=10)
    record_expense: bool = True
    payment_method: str = Field(default="pix", max_length=32)


class FinancialTxIn(BaseModel):
    tx_type: str = Field(..., pattern=r"^(entrada|saida)$")
    category: str = Field(default="Outros", max_length=64)
    description: str = Field(..., min_length=2, max_length=255)
    amount: float = Field(..., gt=0)
    payment_method: str = Field(default="pix", max_length=32)
    status: str = Field(default="Pago", pattern=r"^(Pago|Pendente)$")
    tx_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    staff_id: str = Field(default="", max_length=64)


class FinancialTxPatchIn(BaseModel):
    status: str | None = Field(default=None, pattern=r"^(Pago|Pendente)$")
    amount: float | None = Field(default=None, gt=0)
    category: str | None = Field(default=None, max_length=64)
    description: str | None = Field(default=None, max_length=255)
    payment_method: str | None = Field(default=None, max_length=32)
    tx_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class CustomerFieldsConfigIn(BaseModel):
    askInApp: bool = True
    fields: dict[str, bool] = Field(default_factory=dict)
    customQuestions: list[str] = Field(default_factory=list)


class AdminCustomerCreateIn(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    phone: str = Field(..., min_length=8, max_length=40)
    email: str = Field(default="", max_length=255)
    password: str = Field(default="", max_length=100)
    birth_date: str = Field(default="", max_length=10)
    cpf: str = Field(default="", max_length=20)
    instagram: str = Field(default="", max_length=80)
    address: str = Field(default="", max_length=255)
    referral_source: str = Field(default="", max_length=80)
    preferences: str = Field(default="", max_length=1000)
    allergies: str = Field(default="", max_length=1000)
    extra_answers: dict[str, str] = Field(default_factory=dict)
    notes: str = Field(default="", max_length=1000)
    profile_requested: bool = False


class AdminCustomerPatchIn(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    phone: str | None = Field(default=None, min_length=8, max_length=40)
    email: str | None = Field(default=None, max_length=255)
    birth_date: str | None = Field(default=None, max_length=10)
    cpf: str | None = Field(default=None, max_length=20)
    instagram: str | None = Field(default=None, max_length=80)
    address: str | None = Field(default=None, max_length=255)
    referral_source: str | None = Field(default=None, max_length=80)
    preferences: str | None = Field(default=None, max_length=1000)
    allergies: str | None = Field(default=None, max_length=1000)
    extra_answers: dict[str, str] | None = None
    notes: str | None = Field(default=None, max_length=1000)
    profile_requested: bool | None = None
    profile_completed: bool | None = None
    is_active: bool | None = None
    new_password: str = Field(default="", max_length=100)


class CustomerProfileSelfIn(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    email: str | None = Field(default=None, max_length=255)
    birth_date: str | None = Field(default=None, max_length=10)
    cpf: str | None = Field(default=None, max_length=20)
    instagram: str | None = Field(default=None, max_length=80)
    address: str | None = Field(default=None, max_length=255)
    referral_source: str | None = Field(default=None, max_length=80)
    preferences: str | None = Field(default=None, max_length=1000)
    allergies: str | None = Field(default=None, max_length=1000)
    extra_answers: dict[str, str] | None = None


class BookingStatusIn(BaseModel):
    status: str | None = Field(default=None, pattern=r"^(Confirmado|Pendente|Concluído|Cancelado)$")
    payment_status: str | None = Field(default=None, pattern=r"^(Pendente|Pago)$")
    payment_method: str | None = Field(default=None, max_length=32)
    paid_amount: float | None = Field(default=None, ge=0)
    total: float | None = Field(default=None, ge=0)
    booking_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    booking_time: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    pro_id: str | None = Field(default=None, max_length=64)
    pro_name: str | None = Field(default=None, max_length=120)
    staff_id: str | None = Field(default=None, max_length=64)
    commission_pct: float | None = Field(default=None, ge=0, le=100)
    commission_amount: float | None = Field(default=None, ge=0)
    commission_status: str | None = Field(default=None, pattern=r"^(Pendente|Pago)$")
    note: str | None = Field(default=None, max_length=500)


class ManualBookingIn(BaseModel):
    customer_name: str = Field(..., min_length=2, max_length=120)
    customer_phone: str = Field(default="", max_length=40)
    note: str = Field(default="", max_length=500)
    booking_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    booking_time: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    pro_id: str = Field(default="any", max_length=64)
    pro_name: str = Field(default="", max_length=120)
    staff_id: str | None = Field(default=None, max_length=64)
    commission_pct: float | None = Field(default=None, ge=0, le=100)
    service_ids: list[str] = Field(default_factory=list)
    custom_service: str = Field(default="", max_length=200)
    duration_min: int | None = Field(default=None, ge=5, le=720)
    total: float | None = Field(default=None, ge=0)
    payment_method: str = Field(default="local", max_length=32)
    payment_status: str = Field(default="Pendente", pattern=r"^(Pendente|Pago)$")
    paid_amount: float | None = Field(default=None, ge=0)
    channel: str = Field(default="Balcão", max_length=24)
    status: str = Field(default="Confirmado", pattern=r"^(Confirmado|Pendente|Concluído|Cancelado)$")


class PushCreateIn(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    message: str = Field(default="", max_length=500)
    audience: str = Field(default="Todos os clientes", max_length=64)
    scheduled_for: datetime | None = None


class AdminBlockIn(BaseModel):
    reason: str = Field(default="Acesso suspenso pela administração.", max_length=500)


class AdminTenantPatchIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    slug: str | None = Field(default=None, max_length=64)
    plan: str | None = Field(default=None, max_length=32)
    max_services: int | None = Field(default=None, ge=1, le=500)
    max_pros: int | None = Field(default=None, ge=1, le=200)
    published: bool | None = None


class AdminCreateTenantIn(BaseModel):
    owner_name: str = Field(..., min_length=2, max_length=120)
    owner_email: EmailStr
    owner_password: str = Field(..., min_length=6, max_length=100)
    owner_phone: str = Field(default="", max_length=40)
    business_name: str = Field(..., min_length=2, max_length=120)
    slug: str = Field(default="", max_length=64)
    niche: str = Field(default="barbearia", max_length=32)
    status: str = Field(default="active", pattern=r"^(active|pending|blocked)$")
    plan: str = Field(default="free", max_length=32)
