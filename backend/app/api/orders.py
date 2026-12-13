import logging
from typing import Any
from fastapi import APIRouter, HTTPException, Query
from app.schemas.order import PlaceOrderRequest, ModifyOrderRequest, MarginRequest
from app.services.kotak_client import kotak_client

logger = logging.getLogger("orders")
router = APIRouter(prefix="/api/orders", tags=["orders"])


def _check_kotak_response(res: Any) -> Any:
    """Validate Kotak API response and raise HTTPException on failures."""
    if isinstance(res, dict):
        if res.get("stat") == "Not_Ok":
            err_msg = res.get("emsg") or res.get("message") or "Order operation failed."
            logger.warning("Kotak order returned Not_Ok: %s", res)
            raise HTTPException(status_code=400, detail=err_msg)
        if "Error" in res and res["Error"]:
            logger.warning("Kotak order returned Error: %s", res)
            raise HTTPException(status_code=502, detail="Broker operation outcome unknown. Check the broker order book before retrying.")
        if "Error Message" in res and res["Error Message"]:
            logger.warning("Kotak order returned Error Message: %s", res)
            raise HTTPException(status_code=400, detail=str(res["Error Message"]))
        if "error" in res and isinstance(res["error"], list) and len(res["error"]) > 0:
            err = res["error"][0]
            msg = err.get("message", "Validation error") if isinstance(err, dict) else str(err)
            logger.warning("Kotak order returned error list: %s", res)
            raise HTTPException(status_code=400, detail=msg)
    return res


@router.get("")
def list_orders():
    return kotak_client.order_report()


@router.post("/margin")
def get_margin(req: MarginRequest):
    try:
        res = kotak_client.margin_required(
            exchange_segment=req.exchange_segment,
            price=str(req.price),
            order_type=req.order_type,
            product=req.product,
            quantity=str(req.quantity),
            instrument_token=req.instrument_token,
            transaction_type=req.transaction_type,
        )
        return _check_kotak_response(res)
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("Error calculating margin: %s", e)
        raise HTTPException(status_code=400, detail=str(e))


@router.post("")
def place_order(req: PlaceOrderRequest):
    try:
        # Price is "0" for market orders, or the specified limit price
        price_str = "0" if req.order_type == "MKT" else str(req.price)
        trigger_price_str = str(req.trigger_price) if req.trigger_price else "0"

        res = kotak_client.place_order(
            exchange_segment=req.exchange_segment,
            product=req.product,
            price=price_str,
            order_type=req.order_type,
            quantity=str(req.quantity),
            validity=req.validity,
            trading_symbol=req.trading_symbol,
            transaction_type=req.transaction_type,
            amo=req.amo or "NO",
            disclosed_quantity=str(req.disclosed_quantity or 0),
            trigger_price=trigger_price_str,
        )
        checked = _check_kotak_response(res)
        if not isinstance(checked, dict) or not (checked.get("nOrdNo") or checked.get("order_id") or (isinstance(checked.get("data"), dict) and checked["data"].get("nOrdNo"))):
            raise HTTPException(status_code=502, detail="Order outcome unknown. Check the broker order book before retrying.")
        return checked
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("Error placing order: %s", e)
        raise HTTPException(status_code=502, detail="Order outcome unknown. Check the broker order book before retrying.")


@router.put("/{order_id}")
def modify_order(order_id: str, req: ModifyOrderRequest):
    try:
        payload: dict[str, str] = {"order_id": order_id}
        if req.price is not None:
            payload["price"] = str(req.price)
        if req.quantity is not None:
            payload["quantity"] = str(req.quantity)
        if req.trigger_price is not None:
            payload["trigger_price"] = str(req.trigger_price)
        if req.order_type is not None:
            payload["order_type"] = str(req.order_type)
        if req.validity is not None:
            payload["validity"] = str(req.validity)
        if req.disclosed_quantity is not None:
            payload["disclosed_quantity"] = str(req.disclosed_quantity)
        if req.amo is not None:
            payload["amo"] = str(req.amo)

        res = kotak_client.modify_order(**payload)
        return _check_kotak_response(res)
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("Error modifying order: %s", e)
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/{order_id}")
def cancel_order(order_id: str, amo: str = Query(default="NO")):
    try:
        res = kotak_client.cancel_order(order_id=order_id, amo=amo)
        return _check_kotak_response(res)
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("Error cancelling order: %s", e)
        raise HTTPException(status_code=400, detail=str(e))