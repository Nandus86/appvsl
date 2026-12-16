import re


def _parse_num(val: str) -> float:
    v = val.strip()
    if re.search(r",\d{1,2}$", v):
        v = v.replace(".", "").replace(",", ".")
    else:
        v = re.sub(r"[.,](?=\d{3}\b)", "", v).replace(",", ".")
    try:
        return float(v)
    except ValueError:
        return 0.0


def _parse_dur(line: str) -> int:
    hm = re.search(r"(\d+)\s*h(?:oras?)?(?:\s*(\d+))?", line, re.IGNORECASE)
    if hm:
        return int(hm.group(1)) * 60 + int(hm.group(2) or 0)
    mm = re.search(r"(\d{2,3})\s*min", line, re.IGNORECASE)
    if mm:
        return max(15, int(mm.group(1)))
    return 30


def parse_service_text(text: str) -> dict:
    lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip()]
    if not lines:
        return {
            "nome": "Meu Negócio",
            "nicho": "barbearia",
            "whatsapp": "",
            "endereco": "",
            "horario": "",
            "headline": "Agende seu horário sem espera.",
            "subtitulo": "Escolha o serviço, o profissional e confirme pelo app ou WhatsApp.",
            "servicos": [],
            "equipe": [],
            "faq": [],
            "cupons": [],
        }

    full = "\n".join(lines)
    nm = re.search(
        r"\b(Barbearia|Sal[ãa]o|Studio|Espa[çc]o|Cl[íi]nica|Ateli[êe]|Instituto)[ \t]+([A-ZÀ-Ý0-9][\wÀ-ÿ&\-]*(?:[ \t]+[A-ZÀ-Ý0-9][\wÀ-ÿ&\-]*){0,3})",
        full,
    )
    nome = (f"{nm.group(1)} {nm.group(2)}" if nm else re.split(r"[:|—]", lines[0])[0]).strip()[:36]

    wa_m = re.search(r"(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?9?\d{4}[\s\-]?\d{4}", full)
    whatsapp = wa_m.group(0).strip() if wa_m else ""

    endereco = next(
        (ln for ln in lines if re.match(r"^(rua|av\.?|avenida|alameda|travessa|endere[çc]o)\b", ln, re.I)),
        "",
    )
    horario = next(
        (ln for ln in lines if re.search(r"(seg|ter|qua|qui|sex|s[áa]b|dom|hor[áa]rio).*?\d{1,2}[h:]", ln, re.I)),
        "",
    )

    servicos: list[dict] = []
    cur_cat = "Serviços"
    for ln in lines:
        if (
            len(ln) < 30
            and "R$" not in ln
            and not re.search(r"\d{4}", ln)
            and re.match(
                r"^(cabelo|barba|unhas|manicure|est[ée]tica|facial|corporal|combos|depila|sobrancelha|massagem|tratamentos)",
                ln,
                re.I,
            )
        ):
            cur_cat = ln.rstrip(":- ").strip()
            continue

        pm = re.match(
            r"^(.*?)(?:[-–—:|•]+|\s{2,}|\s(?=\d+\s*(?:min|h)|R\$)).*?R\$\s*([\d.,]+)",
            ln,
            re.I,
        )
        if pm and len(servicos) < 20:
            sname = re.sub(r"\d+\s*(?:min|h\d*)", "", pm.group(1), flags=re.I).rstrip("-–—:|• ").strip()
            if 3 <= len(sname) <= 65:
                servicos.append(
                    {
                        "nome": sname,
                        "categoria": cur_cat,
                        "preco": _parse_num(pm.group(2)),
                        "duracao_min": _parse_dur(ln),
                        "descricao": "",
                    }
                )

    equipe: list[dict] = []
    for ln in lines:
        tm = re.match(r"^(?:equipe|profissionais|barbeiros|especialistas)\s*[:\-]\s*(.+)", ln, re.I)
        if tm:
            for item in re.split(r"[,;•|]", tm.group(1)):
                pname = item.strip()
                if len(pname) >= 2 and len(equipe) < 10:
                    equipe.append({"nome": pname, "especialidade": "Especialista"})

    faq: list[dict] = []
    for idx, ln in enumerate(lines[:-1]):
        if ln.endswith("?") and len(ln) < 140 and len(faq) < 8 and not lines[idx + 1].endswith("?"):
            faq.append({"pergunta": ln, "resposta": lines[idx + 1]})

    cupons: list[dict] = []
    for cm in re.finditer(r"cupom\s*:?\s*[\"“]?([A-Z0-9]{4,20})", full, re.I):
        snippet = full[cm.start() : cm.start() + 60]
        pm = re.search(r"(\d{1,2})\s*%", snippet)
        cupons.append({"codigo": cm.group(1).upper(), "desconto_pct": int(pm.group(1)) if pm else 10})

    if re.search(r"barbearia|barba|fade", full, re.I):
        nicho = "barbearia"
    elif re.search(r"sal[ãa]o|mechas|escova|unhas", full, re.I):
        nicho = "salao"
    elif re.search(r"est[ée]tica|drenagem|limpeza de pele|spa", full, re.I):
        nicho = "estetica"
    else:
        nicho = "servicos"

    return {
        "nome": nome,
        "nicho": nicho,
        "whatsapp": whatsapp,
        "endereco": endereco,
        "horario": horario,
        "headline": "Agende seu horário sem espera.",
        "subtitulo": "Escolha o serviço, o profissional e confirme pelo app ou WhatsApp.",
        "servicos": servicos,
        "equipe": equipe,
        "faq": faq,
        "cupons": cupons,
    }
