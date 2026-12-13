from datetime import date, datetime
from threading import Lock
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from app.api.orders import place_order
from app.schemas.order import PlaceOrderRequest
from app.services.position_valuation import positive_number, rows_from
from app.services.kotak_client import kotak_client
from app.services.scrip_master import scrip_index

router = APIRouter(prefix="/api", tags=["positions"])


@router.get("/positions")
def get_positions():
    return kotak_client.positions()


class SquareOffRequest(BaseModel):
    instrument_token: str = Field(min_length=1)
    exchange_segment: str = Field(min_length=1)
    product: str = Field(min_length=1)
    expected_quantity: int
    request_id: UUID


class StopLossRequest(SquareOffRequest):
    quantity: int = Field(gt=0, strict=True)
    order_type: Literal["SL", "SL-M"]
    trigger_price: float = Field(gt=0, allow_inf_nan=False)
    limit_price: float | None = Field(default=None, gt=0, allow_inf_nan=False)


_exit_lock = Lock()
_exit_results: dict[UUID, tuple[dict, object]] = {}
_stop_results: dict[UUID, tuple[dict, object]] = {}
_pending_stops: dict[tuple[str, str, str], tuple[str, date, int]] = {}
_filled_statuses = {"complete", "completed", "traded"}
_terminal_statuses = _filled_statuses | {"rejected", "cancelled", "canceled", "expired"}
_market_timezone = ZoneInfo("Asia/Kolkata")


@router.post("/positions/square-off")
def square_off(req: SquareOffRequest):
    return _submit_position_order(req, _exit_results)


@router.post("/positions/stop-loss")
def place_stop_loss(req: StopLossRequest):
    return _submit_position_order(req, _stop_results)


def _submit_position_order(req: SquareOffRequest, results: dict[UUID, tuple[dict, object]]):
    # Serialize both position actions and replay broker outcomes for repeated requests.
    with _exit_lock:
        payload = req.model_dump()
        if req.request_id in results:
            previous, result = results[req.request_id]
            if previous != payload:
                raise HTTPException(409, "This request ID was already used for another order.")
            if isinstance(result, HTTPException):
                raise result
            return result
        try:
            response = kotak_client.positions()
        except Exception as exc:
            raise HTTPException(409, "Position unavailable. Refresh positions before trying again.") from exc
        rows = rows_from(response)
        matches = [p for p in rows if
                   str(p.get("instrument_token", p.get("tok", ""))) == req.instrument_token
                   and p.get("exchange_segment", p.get("exSeg")) == req.exchange_segment
                   and p.get("product", p.get("prod")) == req.product]
        if len(matches) != 1:
            raise HTTPException(409, "Position unavailable. Refresh positions before trying again.")
        position = matches[0]
        try:
            quantity = float(position["netQty"])
        except (KeyError, TypeError, ValueError):
            raise HTTPException(409, "Position quantity unavailable. Refresh positions.")
        if not quantity or not quantity.is_integer() or quantity != req.expected_quantity:
            raise HTTPException(409, "Position quantity changed. Refresh and review the order again.")
        symbol = position.get("trading_symbol") or position.get("trdSym") or position.get("tsym")
        if not symbol or req.product not in ("CNC", "MIS", "NRML", "MTF"):
            raise HTTPException(409, "Position trading details unavailable. Use the broker terminal.")
        if isinstance(req, StopLossRequest):
            order_type, order_qty, price, trigger = _stop_parameters(req, position, int(quantity))
        else:
            order_type, order_qty, price, trigger = "MKT", abs(int(quantity)), 0, 0
        key = (req.exchange_segment, req.instrument_token, req.product)
        _check_pending_orders(req, symbol, key)
        order = PlaceOrderRequest(
            trading_symbol=symbol, exchange_segment=req.exchange_segment,
            product=req.product, transaction_type="S" if quantity > 0 else "B",
            order_type=order_type, quantity=order_qty, price=price, trigger_price=trigger,
        )
        try:
            result = place_order(order)
        except HTTPException as exc:
            results[req.request_id] = (payload, exc)
            raise
        results[req.request_id] = (payload, result)
        if isinstance(req, StopLossRequest):
            order_id = result.get("nOrdNo") or result.get("order_id") or result["data"]["nOrdNo"]
            _pending_stops[key] = (str(order_id), datetime.now(_market_timezone).date(), int(quantity))
        return result


def _order_status(row: dict) -> str:
    return str(row.get("ordSt") or row.get("status") or row.get("order_status") or row.get("stat") or "").strip().lower()


def _check_pending_orders(req: SquareOffRequest, symbol: str, key: tuple[str, str, str]):
    order_book_error = "Cannot verify pending orders. Check the broker order book."
    try:
        orders = kotak_client.order_report()
    except Exception as exc:
        raise HTTPException(409, order_book_error) from exc
    if isinstance(orders, dict) and orders.get("stat") == "Not_Ok":
        if orders.get("errMsg") != "No Data" and orders.get("desc") != "data not found":
            raise HTTPException(409, order_book_error)
        rows = []
    elif isinstance(orders, list) or (isinstance(orders, dict) and isinstance(orders.get("data"), list)):
        rows = rows_from(orders)
    else:
        raise HTTPException(409, order_book_error)
    if any(not isinstance(row, dict) for row in rows):
        raise HTTPException(409, order_book_error)

    if key in _pending_stops:
        order_id, order_day, prior_quantity = _pending_stops[key]
        tracked = next((row for row in rows if str(
            row.get("nOrdNo") or row.get("order_id") or row.get("no") or row.get("on")
        ) == order_id), None)
        if tracked is not None:
            status = _order_status(tracked)
            if status not in _terminal_statuses:
                raise HTTPException(409, f"Stop-loss {order_id} is pending. Review or cancel it in Orders.")
            filled = status in _filled_statuses or positive_number(tracked.get("fldQty") or tracked.get("filled_quantity"))
            if filled and prior_quantity == req.expected_quantity:
                raise HTTPException(409, f"Stop-loss {order_id} filled. Refresh after Kotak updates the position.")
        elif order_day == datetime.now(_market_timezone).date():
            raise HTTPException(409, f"Stop-loss {order_id} is awaiting confirmation in the broker order book. Check Orders.")
        del _pending_stops[key]

    for pending in rows:
        pending_symbol = pending.get("trdSym") or pending.get("trading_symbol") or pending.get("tsym")
        pending_token = pending.get("tok") or pending.get("instrument_token")
        pending_product = pending.get("prod") or pending.get("product") or pending.get("pc")
        pending_exchange = pending.get("exSeg") or pending.get("exchange_segment") or pending.get("es")
        status = _order_status(pending)
        if (status in _terminal_statuses or pending_product not in (None, req.product)
                or pending_exchange not in (None, req.exchange_segment)):
            continue
        if not (pending_symbol or pending_token):
            raise HTTPException(409, order_book_error)
        if pending_symbol == symbol or str(pending_token) == req.instrument_token:
            raise HTTPException(409, "This position has a pending order. Review or cancel it in Orders before placing an exit order.")


def _stop_parameters(req: StopLossRequest, position: dict, signed_quantity: int):
    segment = req.exchange_segment
    if segment not in ("nse_cm", "bse_cm", "nse_fo", "bse_fo", "mcx_fo", "nse_com"):
        raise HTTPException(400, "This exchange segment is unavailable for stop-loss orders.")
    if segment == "nse_com" and req.product not in ("MIS", "NRML"):
        raise HTTPException(400, "This product is unavailable for NSE commodity stop-loss orders.")
    derivatives = segment not in ("nse_cm", "bse_cm")
    instrument = scrip_index.get_by_token(segment, req.instrument_token) if derivatives else None
    if req.order_type == "SL-M" and not (
        segment == "nse_cm" or (segment == "nse_fo" and instrument and instrument.get("category") == "Futures")
    ):
        raise HTTPException(400, "Use Stop Limit for this instrument.")
    if req.quantity > abs(signed_quantity):
        raise HTTPException(400, "Stop-loss quantity cannot exceed the open quantity.")
    if derivatives:
        lot = (
            positive_number((instrument or {}).get("reported_lot_size"))
            or positive_number(position.get("mktLot"))
            or positive_number(position.get("lotSz"))
        )
        if lot and lot.is_integer():
            if req.quantity % int(lot):
                raise HTTPException(400, f"Quantity must be a multiple of the lot size ({int(lot)}).")
        elif req.quantity != abs(signed_quantity):
            raise HTTPException(409, "Lot size is unavailable. Use the full open quantity or check the broker terminal.")

    trigger = req.trigger_price
    limit = req.limit_price
    if req.order_type == "SL" and (limit is None or (limit > trigger if signed_quantity > 0 else limit < trigger)):
        relationship = "at or below" if signed_quantity > 0 else "at or above"
        raise HTTPException(400, f"Limit price must be {relationship} the trigger price.")
    if req.order_type == "SL-M" and limit is not None:
        raise HTTPException(400, "Stop Market uses only a trigger price.")
    ltp = positive_number(position.get("ltp"))
    if ltp is None:
        raise HTTPException(409, "Latest broker price unavailable. Refresh positions before placing a stop-loss.")
    valid_trigger = trigger < ltp if signed_quantity > 0 else trigger > ltp
    if not valid_trigger:
        relationship = "below" if signed_quantity > 0 else "above"
        raise HTTPException(400, f"Trigger price must be {relationship} the latest broker price ({ltp:g}).")
    return req.order_type, req.quantity, limit or 0, trigger
