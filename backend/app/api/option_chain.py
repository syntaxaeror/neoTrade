from datetime import date
from typing import Literal
from fastapi import APIRouter, HTTPException, Query
from app.services.kotak_client import kotak_client
from app.services.option_chain import MARKETS, expiry_dates, normalize_chain

router = APIRouter(prefix="/api/option-chain", tags=["option-chain"])


@router.get("")
def option_chain(underlying: Literal["NIFTY", "SENSEX"] = "NIFTY", expiry: date | None = None,
                 count: int = Query(default=20, ge=10, le=40, multiple_of=10)):
    try:
        expiries = expiry_dates(kotak_client.expiries(exchange=MARKETS[underlying], underlying=underlying))
        if not expiries:
            return {"underlying": underlying, "expiry": None, "expiries": [], "rows": [], "lot_size": None}
        selected = expiry.isoformat() if expiry else expiries[0]
        if selected not in expiries:
            raise HTTPException(status_code=400, detail="Expiry is no longer available. Select another expiry.")
        result = normalize_chain(kotak_client.option_chain(exchange=MARKETS[underlying], underlying=underlying,
                                 expiry=selected, count=count), underlying, selected)
        # Live API treats count as a radius and may return 2*count+1 rows.
        # Keep the UI selection's total centered around the broker's ATM row.
        rows = result["rows"]
        atm = next((i for i, row in enumerate(rows) if row["atm"]), None)
        if atm is not None and len(rows) > count:
            start = max(0, min(atm - count // 2, len(rows) - count))
            result["rows"] = rows[start:start + count]
        result["expiries"] = expiries
        return result
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Could not load option chain from Kotak. Please retry.") from exc
