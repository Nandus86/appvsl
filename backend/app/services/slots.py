import re
import unicodedata
from datetime import datetime

RESERVED_SLUGS = {
    "admin",
    "painel",
    "editor",
    "login",
    "cadastro",
    "register",
    "api",
    "uploads",
    "assets",
    "health",
    "docs",
    "openapi.json",
    "static",
    "app",
}


def normalize_slug(raw: str) -> str:
    s = unicodedata.normalize("NFD", (raw or "").strip().lower())
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = re.sub(r"[^a-z0-9-]+", "-", s)
    s = re.sub(r"-{2,}", "-", s).strip("-")
    return s[:48]


def validate_slug(slug: str) -> tuple[bool, str]:
    if not slug or len(slug) < 3:
        return False, "O endereço da empresa precisa ter pelo menos 3 caracteres."
    if slug in RESERVED_SLUGS:
        return False, f"O endereço '{slug}' é reservado pelo sistema."
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,46}[a-z0-9]", slug):
        return False, "Use apenas letras minúsculas, números e hífen."
    return True, ""


def _to_min(hhmm: str) -> int:
    m = re.match(r"^(\d{1,2}):(\d{2})$", str(hhmm or "09:00").strip())
    if not m:
        return 540
    return int(m.group(1)) * 60 + int(m.group(2))


def _to_hhmm(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def compute_slots(config: dict, date_iso: str, pro_id: str, taken_rows: list[tuple[str, str]]) -> list[dict]:
    schedule = config.get("schedule") or {}
    open_days = schedule.get("days") if isinstance(schedule.get("days"), list) else [1, 2, 3, 4, 5, 6]
    try:
        dt = datetime.strptime(date_iso, "%Y-%m-%d")
        # Python weekday(): Mon=0..Sun=6 -> JS getDay(): Sun=0..Sat=6
        js_day = (dt.weekday() + 1) % 7
        if js_day not in open_days:
            return []
    except ValueError:
        return []

    start_m = _to_min(schedule.get("open") or "09:00")
    end_m = _to_min(schedule.get("close") or "20:00")
    step = max(15, int(schedule.get("step") or 30))

    taken = {
        time_val
        for row_pro, time_val in taken_rows
        if pro_id == "any" or row_pro == pro_id
    }

    slots: list[dict] = []
    cur = start_m
    while cur < end_m:
        hh = _to_hhmm(cur)
        slots.append({"time": hh, "busy": hh in taken})
        cur += step
    return slots


def wa_clean(phone: str) -> str:
    d = re.sub(r"\D", "", phone or "")
    if not d:
        return ""
    if d.startswith("55") or len(d) > 11:
        return d
    return "55" + d
