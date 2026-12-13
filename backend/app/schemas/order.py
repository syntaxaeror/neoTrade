from typing import Literal
from pydantic import BaseModel, Field


class PlaceOrderRequest(BaseModel):
    trading_symbol: str
    exchange_segment: str
    transaction_type: Literal["B", "S"]  # "B" (Buy) or "S" (Sell)
    product: Literal["CNC", "MIS", "NRML", "MTF"]  # "CNC", "MIS", "NRML", "MTF"
    order_type: Literal["L", "MKT", "SL", "SL-M"]  # "L", "MKT", "SL", "SL-M"
    quantity: int = Field(gt=0)
    price: float = Field(default=0.0, ge=0, allow_inf_nan=False)
    trigger_price: float = Field(default=0.0, ge=0, allow_inf_nan=False)
    validity: Literal["DAY", "IOC"] = "DAY"  # "DAY" or "IOC"
    disclosed_quantity: int = 0
    amo: Literal["NO", "YES"] = "NO"  # "NO" or "YES"


class ModifyOrderRequest(BaseModel):
    order_id: str
    price: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    quantity: int | None = Field(default=None, gt=0)
    trigger_price: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    order_type: Literal["L", "MKT", "SL", "SL-M"] | None = None  # "L", "MKT", "SL", "SL-M"
    validity: Literal["DAY", "IOC"] | None = None  # "DAY", "IOC"
    disclosed_quantity: int | None = Field(default=None, ge=0)
    amo: Literal["NO", "YES"] | None = "NO"


class MarginRequest(BaseModel):
    instrument_token: str
    exchange_segment: str
    transaction_type: Literal["B", "S"]  # "B" or "S"
    product: Literal["CNC", "MIS", "NRML", "MTF"]  # "NRML", "CNC", "MIS", "MTF"
    order_type: Literal["L", "MKT", "SL", "SL-M"]  # "L", "MKT", "SL", "SL-M"
    quantity: int = Field(gt=0)
    price: float = Field(default=0.0, ge=0, allow_inf_nan=False)