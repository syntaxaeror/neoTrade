import logging
from fastapi import APIRouter
from app.services.kotak_client import kotak_client

logger = logging.getLogger("dashboard")
router = APIRouter(prefix="/api", tags=["dashboard"])

# All four confirmed working via /api/dashboard/probe and /probe_sensex.
# Note the inconsistent casing convention between exchanges — NSE indices
# use title case ("Nifty 50"), BSE's SENSEX needs all-caps. Not a typo,
# confirmed against the live API.
INDEX_CANDIDATES = [
    {"name": "NIFTY", "instrument_token": "Nifty 50", "exchange_segment": "nse_cm"},
    {"name": "BANKNIFTY", "instrument_token": "Nifty Bank", "exchange_segment": "nse_cm"},
    {"name": "FINNIFTY", "instrument_token": "Nifty Fin Service", "exchange_segment": "nse_cm"},
    {"name": "SENSEX", "instrument_token": "SENSEX", "exchange_segment": "bse_cm"},
]


@router.get("/dashboard")
def dashboard():
    tokens = [
        {"instrument_token": c["instrument_token"], "exchange_segment": c["exchange_segment"]}
        for c in INDEX_CANDIDATES
    ]
    result = kotak_client.quotes(instrument_tokens=tokens, quote_type="all")
    logger.info("Raw dashboard quotes response: %s", result)
    return result


@router.get("/dashboard/tokens")
def dashboard_tokens():
    return INDEX_CANDIDATES