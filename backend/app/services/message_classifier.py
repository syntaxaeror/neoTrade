"""
Kotak Neo websocket payloads don't carry an explicit "this is a tick" /
"this is an order update" marker — you have to fingerprint by key presence.

Assumptions below are based on the documented Kotak Neo message shapes:
  - Tick/quote messages carry "tk" (instrument token) plus price fields
    like "ltp", "bp"/"sp" (best bid/ask), "v" (volume), "op"/"h"/"l" (OHLC).
  - Order-feed messages carry order-specific keys like "nOrdNo" (order no),
    "ordSt" (order status), "trdSym" (trading symbol), "tsym".
  - Anything that matches neither is passed through as "unknown" rather
    than silently dropped, so nothing goes missing during development.

VERIFY THIS against real captured payloads from your account before
Sprint 4 sign-off — Kotak does not publish a formal schema, and field
names have been reported to vary slightly by segment (index vs equity
vs F&O) in community reports.
"""

ORDER_FEED_KEYS = {"nOrdNo", "ordSt", "ordAction", "trdSym", "tsym"}
TICK_KEYS = {"tk", "ltp", "ltt", "bp", "sp", "v", "op", "h", "l"}


def classify_message(raw: dict) -> str:
    if not isinstance(raw, dict):
        return "unknown"

    keys = set(raw.keys())

    if keys & ORDER_FEED_KEYS:
        return "order_update"

    if keys & TICK_KEYS:
        return "quote"

    return "unknown"


def normalize_quote(raw: dict) -> dict:
    """Map Kotak's short field names to the frontend's Quote shape."""
    return {
        "type": "quote",
        "instrument_token": str(raw.get("tk", "")),
        "exchange_segment": raw.get("e", raw.get("exchange_segment", "")),
        "ltp": _to_float(raw.get("ltp")),
        "change": _to_float(raw.get("cng")),
        "changePercent": _to_float(raw.get("cngp")),
        "open": _to_float(raw.get("op")),
        "high": _to_float(raw.get("h")),
        "low": _to_float(raw.get("l")),
        "bid": _to_float(raw.get("bp")),
        "ask": _to_float(raw.get("sp")),
        "volume": _to_float(raw.get("v")),
    }


def normalize_order_update(raw: dict) -> dict:
    return {
        "type": "order_update",
        "order_id": raw.get("nOrdNo", raw.get("order_id", "")),
        "trading_symbol": raw.get("trdSym", raw.get("tsym", "")),
        "status": raw.get("ordSt", ""),
        "quantity": raw.get("qty"),
        "filled_quantity": raw.get("fldQty", raw.get("filled_quantity")),
        "raw": raw,  # keep the original around for anything the UI needs but we haven't mapped yet
    }


def _to_float(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None