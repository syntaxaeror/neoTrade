# app/api/trades.py
from fastapi import APIRouter
from app.services.kotak_client import kotak_client

router = APIRouter(prefix="/api", tags=["trades"])

@router.get("/trades")
def get_trades():
    return kotak_client.trade_report()