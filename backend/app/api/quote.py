from fastapi import APIRouter, Query
from app.services.kotak_client import kotak_client

router = APIRouter(prefix="/api", tags=["quote"])

@router.get("/quote")
def get_quote(instrument_token: str, exchange_segment: str):
    return kotak_client.quotes(
        instrument_tokens=[{"instrument_token": instrument_token, "exchange_segment": exchange_segment}],
        quote_type="all",
    )