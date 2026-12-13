"""Normalize the SDK option-chain payload into tradable contracts."""
import math
from datetime import date, datetime
from zoneinfo import ZoneInfo

MARKETS = {"NIFTY": "nse_fo", "SENSEX": "bse_fo"}


def number(value):
    try:
        result = float(value)
        return result if math.isfinite(result) else None
    except (TypeError, ValueError):
        return None


def expiry_dates(response):
    dates = response.get("expiries") if isinstance(response, dict) else None
    if not isinstance(dates, list):
        raise ValueError("Could not load expiry dates from Kotak. Please retry.")
    today = datetime.now(ZoneInfo("Asia/Kolkata")).date()
    return sorted({str(value) for value in dates if date.fromisoformat(str(value)) >= today})


def normalize_chain(response, underlying, expiry):
    data = response.get("data", response) if isinstance(response, dict) else None
    if not isinstance(data, dict) or not isinstance(data.get("call"), list) or not isinstance(data.get("put"), list):
        raise ValueError("Kotak could not return the option chain. Please retry.")
    common = data.get("common_data") or {}
    segment = MARKETS[underlying]
    if common.get("exSeg") != segment or common.get("unlSymbol") != underlying or common.get("expiryDt") != expiry:
        raise ValueError("Kotak returned a different underlying or expiry. Refresh the chain.")
    lot = number(common.get("mktLot"))
    lot_size = int(lot) if lot and lot > 0 and lot.is_integer() else None
    strikes = {}
    for side, key in (("CE", "call"), ("PE", "put")):
        for entry in data[key]:
            instrument = entry.get("instrument") or entry.get("inst") or {}
            strike = number(instrument.get("strikePrice", instrument.get("strkPrc")))
            if strike is None or strike <= 0:
                continue
            neo = str(instrument.get("neoSymbol") or "").split("|", 1)
            token = neo[1] if len(neo) == 2 and neo[0] == segment else ""
            symbol = str(instrument.get("symbol") or "")
            valid = bool(token and symbol and lot_size and instrument.get("optionType", instrument.get("optType")) == side)
            quote = entry.get("quote") or {}
            price = number(quote.get("ltp"))
            oi = entry.get("openInterest") or entry.get("oi") or {}
            contract = {
                "trading_symbol": symbol, "instrument_token": token,
                "exchange_segment": segment, "lot_size": lot_size,
                "option_type": side, "strike": strike, "expiry": expiry,
                "ltp": price if price and price > 0 else None,
                "open_interest": number(oi.get("current", oi.get("cur"))),
                "oi_change": number(oi.get("change", oi.get("chg"))),
                "volume": number(quote.get("volume", quote.get("vol"))),
                "moneyness": str(instrument.get("moneyness") or "").upper(),
                "tradable": valid,
            }
            row = strikes.setdefault(strike, {"strike": strike, "call": None, "put": None, "atm": False})
            row[key] = contract
            row["atm"] = row["atm"] or str(instrument.get("moneyness") or "").upper() == "ATM"
    return {"underlying": underlying, "exchange_segment": segment, "expiry": expiry,
            "lot_size": lot_size, "rows": [strikes[k] for k in sorted(strikes)]}
