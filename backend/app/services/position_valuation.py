"""Value raw SDK positions without treating unavailable prices as zero."""
import logging
import math
from neo_api_client.utils.positions_pnl import compute_position_metrics

logger = logging.getLogger("positions")


def positive_number(value):
    try:
        number = float(value)
        return number if math.isfinite(number) and number > 0 else None
    except (TypeError, ValueError):
        return None


def rows_from(response):
    if isinstance(response, list):
        return response
    if isinstance(response, dict) and isinstance(response.get("data"), list):
        return response["data"]
    return []


def value_positions(client):
    response = client.positions()
    rows = rows_from(response)
    if not rows:
        return response
    holdings = {}
    # The SDK helper requires actual holdings cost for equity carry-forward.
    needs_holdings = any(
        not str(row.get("exSeg", "")).endswith("_fo")
        and (positive_number(row.get("cfBuyQty")) or positive_number(row.get("cfSellQty")))
        for row in rows
    )
    if needs_holdings:
        try:
            holdings = {
                str(h.get("exchangeIdentifier")): h
                for h in rows_from(client.holdings())
                if positive_number(h.get("averagePrice")) is not None
            }
        except Exception:
            logger.warning("Holdings unavailable for position valuation")

    prices = {}
    pending = {}
    for row in rows:
        key = (row.get("exSeg"), str(row.get("tok", "")))
        own_price = positive_number(row.get("ltp"))
        if own_price is not None:
            prices[key] = own_price
        elif all(key):
            pending[key] = {"exchange_segment": key[0], "instrument_token": key[1]}
    tokens = list(pending.values())
    for start in range(0, len(tokens), 50):
        try:
            quotes = client.quotes(instrument_tokens=tokens[start:start + 50], quote_type="ltp")
            for quote in rows_from(quotes):
                price = positive_number(quote.get("ltp"))
                if price is not None:
                    prices[(quote.get("exchange"), str(quote.get("exchange_token")))] = price
        except Exception:
            logger.warning("Quotes unavailable for position valuation")
    for row in rows:
        price = prices.get((row.get("exSeg"), str(row.get("tok", ""))))
        row.update(compute_position_metrics(row, holdings.get(str(row.get("tok"))), price))
        row["ltp"] = price
    return response
