import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.api.positions import (
    SquareOffRequest,
    StopLossRequest,
    _pending_stops,
    _stop_results,
    place_stop_loss,
    square_off,
)
from app.main import app
from app.core.session import COOKIE_NAME, session_state


class PositionStopLossTests(unittest.TestCase):
    def setUp(self):
        _stop_results.clear()
        _pending_stops.clear()
        self.addCleanup(_stop_results.clear)
        self.addCleanup(_pending_stops.clear)
        self.position = dict(tok="123", exSeg="nse_fo", prod="NRML", trdSym="TEST", netQty=50, ltp=100)
        self.positions = self.mock("app.api.positions.kotak_client.positions", {"data": [self.position]})
        self.orders = self.mock("app.api.positions.kotak_client.order_report", {"data": []})
        self.place = self.mock("app.api.orders.kotak_client.place_order", {"nOrdNo": "stop-1"})
        self.instrument = self.mock("app.api.positions.scrip_index.get_by_token", {"category": "Options", "reported_lot_size": 25})

    def mock(self, target, result):
        patcher = patch(target, return_value=result)
        self.addCleanup(patcher.stop)
        return patcher.start()

    def request(self, **changes):
        return StopLossRequest.model_validate({
            "instrument_token": self.position["tok"],
            "exchange_segment": self.position["exSeg"],
            "product": self.position["prod"],
            "expected_quantity": self.position["netQty"],
            "request_id": uuid4(),
            "quantity": 25,
            "order_type": "SL",
            "trigger_price": 95,
            "limit_price": 94.5,
            **changes,
        })

    def assert_refused(self, request, status, message):
        with self.assertRaises(HTTPException) as caught:
            place_stop_loss(request)
        self.assertEqual(caught.exception.status_code, status)
        self.assertIn(message, caught.exception.detail)

    def test_long_position_uses_kotak_stop_limit_for_partial_quantity(self):
        self.assertEqual(place_stop_loss(self.request()), {"nOrdNo": "stop-1"})
        payload = self.place.call_args.kwargs
        for field, value in {
            "quantity": "25", "order_type": "SL", "price": "94.5", "trigger_price": "95.0",
            "transaction_type": "S", "trading_symbol": "TEST", "exchange_segment": "nse_fo",
            "product": "NRML", "validity": "DAY", "amo": "NO",
        }.items():
            self.assertEqual(payload[field], value)

    def test_short_futures_position_uses_buy_stop_market_for_full_quantity(self):
        self.position["netQty"] = -50
        self.instrument.return_value["category"] = "Futures"
        place_stop_loss(self.request(order_type="SL-M", trigger_price=105, limit_price=None, quantity=50))
        payload = self.place.call_args.kwargs
        self.assertEqual((payload["transaction_type"], payload["order_type"], payload["quantity"]), ("B", "SL-M", "50"))
        self.assertEqual(float(payload["price"]), 0)
        self.assertEqual(float(payload["trigger_price"]), 105)

    def test_market_availability_is_checked_for_options_bse_and_unknown_futures(self):
        for segment, info in [
            ("nse_fo", self.instrument.return_value),
            ("bse_fo", {"category": "Futures"}),
            ("bse_cm", None),
            ("nse_fo", None),
        ]:
            with self.subTest(segment=segment, info=info):
                self.position["exSeg"] = segment
                self.instrument.return_value = info
                self.assert_refused(self.request(order_type="SL-M", limit_price=None), 400, "Stop Limit")
        self.place.assert_not_called()

    def test_nse_cash_allows_stop_market(self):
        self.position.update(exSeg="nse_cm", prod="MIS")
        place_stop_loss(self.request(order_type="SL-M", limit_price=None))
        self.assertEqual(self.place.call_args.kwargs["order_type"], "SL-M")
        self.instrument.assert_not_called()

    def test_stale_position_quantity_and_wrong_instrument_never_submit(self):
        self.assert_refused(self.request(expected_quantity=-50), 409, "quantity changed")
        self.assert_refused(self.request(instrument_token="999"), 409, "Position unavailable")
        request = self.request()
        self.position["netQty"] = 0
        self.assert_refused(request, 409, "quantity changed")
        self.place.assert_not_called()

    def test_validates_quantity_lot_size_and_prices(self):
        for fields, message in [
            ({"quantity": 75}, "exceed"),
            ({"quantity": 26}, "lot size"),
            ({"trigger_price": 100}, "below"),
            ({"limit_price": 96}, "at or below"),
            ({"limit_price": None}, "at or below"),
        ]:
            with self.subTest(fields=fields):
                self.assert_refused(self.request(**fields), 400, message)
        self.position["netQty"] = -50
        self.assert_refused(self.request(trigger_price=100, limit_price=106), 400, "above")
        self.assert_refused(self.request(trigger_price=105, limit_price=104), 400, "at or above")
        self.position["ltp"] = None
        self.assert_refused(self.request(trigger_price=105, limit_price=106), 409, "broker price unavailable")
        self.place.assert_not_called()
        for fields in [{"quantity": 1.5}, {"quantity": 0}, {"trigger_price": float("inf")}, {"limit_price": -1}]:
            with self.subTest(fields=fields), self.assertRaises(ValidationError):
                self.request(**fields)

    def test_unavailable_lot_size_allows_full_quantity_only(self):
        self.instrument.return_value = None
        self.assert_refused(self.request(), 409, "Lot size is unavailable")
        place_stop_loss(self.request(quantity=50))
        self.assertEqual(self.place.call_args.kwargs["quantity"], "50")

    def test_unavailable_or_conflicting_order_book_blocks_stop_placement(self):
        self.orders.return_value = {"stat": "Not_Ok", "data": [], "emsg": "Session expired"}
        self.assert_refused(self.request(), 409, "Cannot verify")
        self.orders.return_value = {"data": [dict(tok="123", prod="NRML", exSeg="nse_fo", ordSt="trigger pending")]}
        self.assert_refused(self.request(), 409, "pending order")
        self.place.assert_not_called()

    def test_delayed_broker_order_book_blocks_a_second_stop_or_square_off(self):
        request = self.request()
        place_stop_loss(request)
        place_stop_loss(request)
        self.assert_refused(self.request(), 409, "awaiting confirmation")
        self.assert_refused(request.model_copy(update={"trigger_price": 96}), 409, "already used")
        square_off_request = SquareOffRequest.model_validate(self.request().model_dump())
        with self.assertRaises(HTTPException) as caught:
            square_off(square_off_request)
        self.assertEqual(caught.exception.status_code, 409)
        self.place.assert_called_once()
        self.orders.return_value = {"data": [dict(nOrdNo="stop-1", ordSt="cancelled")]}
        place_stop_loss(self.request())
        self.assertEqual(self.place.call_count, 2)

    def test_partial_stop_fill_waits_until_position_is_reconciled(self):
        place_stop_loss(self.request())
        self.orders.return_value = {"data": [dict(nOrdNo="stop-1", ordSt="complete", fldQty=25)]}
        self.assert_refused(self.request(), 409, "filled")
        self.position["netQty"] = 25
        self.place.return_value = {"nOrdNo": "stop-2"}
        self.assertEqual(place_stop_loss(self.request()), {"nOrdNo": "stop-2"})

    def test_ambiguous_result_is_replayed_without_submitting_again(self):
        self.place.return_value = {"Error": "timeout"}
        request = self.request()
        for _ in range(2):
            self.assert_refused(request, 502, "outcome unknown")
        self.place.assert_called_once()

    def test_anonymous_requests_cannot_place_a_stop(self):
        with TestClient(app) as client:
            response = client.post("/api/positions/stop-loss", json=self.request().model_dump(mode="json"))
        self.assertEqual(response.status_code, 401)
        self.place.assert_not_called()

    def test_authenticated_stop_request_returns_broker_order_id(self):
        session_state.mark_authenticated("test")
        self.addCleanup(session_state.clear)
        with TestClient(app, cookies={COOKIE_NAME: session_state.token}) as client:
            response = client.post("/api/positions/stop-loss", json=self.request().model_dump(mode="json"))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["nOrdNo"], "stop-1")
        self.place.assert_called_once()
