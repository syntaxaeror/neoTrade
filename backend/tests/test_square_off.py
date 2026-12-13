import unittest
from unittest.mock import patch
from uuid import uuid4
from fastapi import HTTPException
from app.api.positions import SquareOffRequest, square_off, _exit_results


class SquareOffTests(unittest.TestCase):
    def setUp(self):
        _exit_results.clear()
        self.position = dict(tok="123", exSeg="nse_fo", prod="NRML", trdSym="TEST", netQty=50)
        self.request = SquareOffRequest(instrument_token="123", exchange_segment="nse_fo", product="NRML", expected_quantity=50, request_id=uuid4())
        self.positions = patch("app.api.positions.kotak_client.positions", return_value={"data": [self.position]}).start()
        self.orders = patch("app.api.positions.kotak_client.order_report", return_value={"data": []}).start()
        self.place = patch("app.api.orders.kotak_client.place_order", return_value={"nOrdNo": "exit-1"}).start()
        self.addCleanup(patch.stopall)

    def test_long_and_short_exit_use_current_position(self):
        for quantity, side in [(50, "S"), (-25, "B")]:
            with self.subTest(quantity=quantity):
                self.position["netQty"] = quantity
                req = self.request.model_copy(update={"expected_quantity": quantity, "request_id": uuid4()})
                self.assertEqual(square_off(req)["nOrdNo"], "exit-1")
                payload = self.place.call_args.kwargs
                self.assertEqual(payload["quantity"], str(abs(quantity)))
                self.assertEqual(payload["transaction_type"], side)
                self.assertEqual(payload["order_type"], "MKT")
                self.assertEqual(payload["product"], "NRML")
                self.assertEqual(payload["trading_symbol"], "TEST")
                self.assertEqual(payload["amo"], "NO")

    def test_stale_closed_missing_and_invalid_positions_never_place_orders(self):
        for quantity in [25, 0, -50, None, float("nan"), float("inf"), 1.5]:
            with self.subTest(quantity=quantity):
                self.position["netQty"] = quantity
                with self.assertRaises(HTTPException) as error:
                    square_off(self.request)
                self.assertEqual(error.exception.status_code, 409)
        self.positions.return_value = {"Error Message": "Session expired"}
        with self.assertRaises(HTTPException):
            square_off(self.request)
        self.place.assert_not_called()

    def test_product_and_exchange_must_match(self):
        for field in ["product", "exchange_segment", "instrument_token"]:
            with self.subTest(field=field), self.assertRaises(HTTPException):
                square_off(self.request.model_copy(update={field: "wrong"}))
        self.place.assert_not_called()

    def test_duplicate_success_and_unknown_outcome_never_resubmit(self):
        square_off(self.request)
        square_off(self.request)
        self.place.assert_called_once()
        self.place.reset_mock()
        req = self.request.model_copy(update={"request_id": uuid4()})
        self.place.return_value = {"Error": "timeout"}
        for _ in range(2):
            with self.assertRaises(HTTPException) as error:
                square_off(req)
            self.assertEqual(error.exception.status_code, 502)
        self.place.assert_called_once()

    def test_reusing_id_with_other_payload_rejected(self):
        square_off(self.request)
        with self.assertRaises(HTTPException) as error:
            square_off(self.request.model_copy(update={"expected_quantity": -50}))
        self.assertEqual(error.exception.status_code, 409)
        self.place.assert_called_once()

    def test_pending_orders_block_exit(self):
        for status in ["open", "trigger pending", "validation pending", ""]:
            with self.subTest(status=status):
                self.orders.return_value = {"data": [dict(trdSym="TEST", prod="NRML", exSeg="nse_fo", ordSt=status)]}
                with self.assertRaises(HTTPException) as error:
                    square_off(self.request)
                self.assertEqual(error.exception.status_code, 409)
        self.place.assert_not_called()

    def test_unknown_order_book_blocks_exit(self):
        self.orders.return_value = {"Error Message": "Session expired"}
        with self.assertRaises(HTTPException):
            square_off(self.request)
        self.place.assert_not_called()

    def test_terminal_orders_and_other_products_do_not_block(self):
        self.orders.return_value = {"data": [dict(trdSym="TEST", prod="NRML", ordSt="complete"), dict(trdSym="TEST", prod="MIS", ordSt="open")]}
        square_off(self.request)
        self.place.assert_called_once()

    def test_anonymous_exit_denied(self):
        from fastapi.testclient import TestClient
        from app.main import app
        with TestClient(app) as client:
            result = client.post("/api/positions/square-off", json=self.request.model_dump(mode="json"))
        self.assertEqual(result.status_code, 401)
        self.place.assert_not_called()
