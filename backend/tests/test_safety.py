import ast
import unittest
from pathlib import Path
from unittest.mock import Mock
from app.core.session import SessionState
from app.schemas.order import PlaceOrderRequest
from pydantic import ValidationError

# Extract only the wrapper methods: no SDK import, credentials, or network.
tree = ast.parse(Path("app/services/kotak_client.py").read_text(encoding="utf-8"))
wrapper = next(n for n in tree.body if isinstance(n, ast.ClassDef))
wrapper.body = [n for n in wrapper.body if isinstance(n, ast.FunctionDef) and n.name in ("cancel_order", "_validate_auth_response")]
namespace = {}
exec(compile(ast.fix_missing_locations(ast.Module(body=[wrapper], type_ignores=[])), "wrapper", "exec"), namespace)
Wrapper = namespace["KotakClientWrapper"]

class SafetyTests(unittest.TestCase):
    def test_cancel_forwards_amo(self):
        w = Wrapper()
        broker = Mock()
        w._ensure_logged_in = Mock(return_value=broker)
        w.cancel_order("123", amo="YES")
        broker.cancel_order.assert_called_once_with(order_id="123", amo="YES")

    def test_auth_errors_do_not_succeed(self):
        for response in ({"error": [{"message": "bad TOTP"}]}, {"Error Message": "bad MPIN"}, {"stat": "Not_Ok"}, {}, None):
            with self.subTest(response=response), self.assertRaises(RuntimeError):
                Wrapper._validate_auth_response(response)
        Wrapper._validate_auth_response({"data": {"status": "success"}})

    def test_session_is_bound_rotated_and_revoked(self):
        s = SessionState()
        self.assertFalse(s.accepts(None))
        s.mark_authenticated("test")
        old = s.token
        self.assertTrue(s.accepts(old))
        self.assertFalse(s.accepts("wrong"))
        s.mark_authenticated("test")
        self.assertFalse(s.accepts(old))
        current = s.token
        s.clear()
        self.assertFalse(s.accepts(current))

    def test_expired_session_denied(self):
        s = SessionState()
        s.mark_authenticated("test")
        s.expires_at = 0
        self.assertFalse(s.accepts(s.token))

    def test_invalid_order_rejected(self):
        payload = dict(trading_symbol="TEST-EQ", exchange_segment="nse_cm", transaction_type="B", product="CNC", order_type="L", quantity=1, price=10)
        for change in ({"quantity": 0}, {"quantity": -1}, {"transaction_type": "BUY"}, {"price": float("nan")}):
            with self.subTest(change=change), self.assertRaises(ValidationError):
                PlaceOrderRequest(**(payload | change))

    def test_entrypoint_never_submits_orders(self):
        text = Path("main.py").read_text()
        self.assertNotIn("place_order", text)
        self.assertNotIn("totp_login", text)

if __name__ == "__main__":
    unittest.main()


class EndpointTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from fastapi.testclient import TestClient
        from app.main import app
        from app.core.session import session_state
        cls.session = session_state
        cls.http = TestClient(app)

    @classmethod
    def tearDownClass(cls):
        cls.session.clear()
        cls.http.close()

    def setUp(self):
        self.session.clear()
        self.http.cookies.clear()

    def test_anonymous_order_denied_with_cors(self):
        res = self.http.post("/api/orders", json={}, headers={"origin": "http://localhost:5173"})
        self.assertEqual(res.status_code, 401)
        self.assertEqual(res.headers["access-control-allow-origin"], "http://localhost:5173")

    def test_session_does_not_leak_global_login(self):
        self.session.mark_authenticated("test")
        self.assertFalse(self.http.get("/api/session").json()["authenticated"])
        self.http.cookies.set("neo_session", self.session.token)
        self.assertTrue(self.http.get("/api/session").json()["authenticated"])

    def test_wrong_origin_denied(self):
        self.assertEqual(self.http.post("/api/login", json={"totp": "123456"}, headers={"origin": "https://evil.example"}).status_code, 403)

    def test_anonymous_websocket_denied(self):
        from starlette.websockets import WebSocketDisconnect
        with self.assertRaises(WebSocketDisconnect):
            with self.http.websocket_connect("/ws", headers={"origin": "http://localhost:5173"}):
                pass

    def test_ambiguous_broker_error_is_not_a_rejection(self):
        from unittest.mock import patch
        self.session.mark_authenticated("test")
        self.http.cookies.set("neo_session", self.session.token)
        payload = dict(trading_symbol="TEST-EQ", exchange_segment="nse_cm", transaction_type="B", product="CNC", order_type="L", quantity=1, price=10)
        with patch("app.api.orders.kotak_client.place_order", return_value={"Error": TimeoutError("lost response")}):
            res = self.http.post("/api/orders", json=payload)
        self.assertEqual(res.status_code, 502)
        self.assertIn("unknown", res.json()["detail"])


class PositionMetricsTests(unittest.TestCase):
    def test_partial_exit_and_realized_pnl(self):
        from neo_api_client.utils.positions_pnl import compute_position_metrics
        result = compute_position_metrics(dict(exSeg="nse_cm", flBuyQty="10", flSellQty="4", buyAmt="1000", sellAmt="440"), None, 120)
        self.assertEqual(result["netQty"], 6)
        self.assertEqual(result["averagePrice"], 100)
        self.assertEqual(result["positionPnl"], 160)

    def test_carry_forward_uses_holdings_cost(self):
        from neo_api_client.utils.positions_pnl import compute_position_metrics
        result = compute_position_metrics(dict(exSeg="nse_cm", cfBuyQty="10", cfBuyAmt="1100"), {"averagePrice": 100}, 120)
        self.assertEqual(result["positionPnl"], 200)
        self.assertEqual(result["mtmPnl"], 100)

    def test_missing_cost_is_unknown(self):
        from neo_api_client.utils.positions_pnl import compute_position_metrics
        result = compute_position_metrics(dict(exSeg="nse_cm", cfBuyQty="10"), None, 120)
        self.assertIsNone(result["positionPnl"])
        self.assertTrue(result["pnlCalculationError"])
