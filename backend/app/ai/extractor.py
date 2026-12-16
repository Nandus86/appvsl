"""
Módulo preparado para futuras integrações de IA (extração inteligente de tabelas em PDF,
sugestão de copy e agente de atendimento no WhatsApp).
"""
from app.services.parser import parse_service_text


async def extract_services_from_text(text: str) -> dict:
    # Ponto de extensão futuro: plugar chamada LLM aqui quando configurado.
    parsed = parse_service_text(text)
    parsed["ai_used"] = False
    return parsed
