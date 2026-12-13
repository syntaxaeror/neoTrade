import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient
from app.main import app
from app.core.session import session_state
from app.services.option_chain import normalize_chain, expiry_dates


def fixture(underlying="NIFTY", exchange="nse_fo"):
    def contract(side, token):
        return {"instrument": {"neoSymbol": f"{exchange}|{token}", "symbol": f"{underlying}99JAN25000{side}",
                "optionType": side, "strikePrice": "25000", "moneyness": "ATM"},
                "quote": {"ltp": "125.50", "volume": 500}, "openInterest": {"current": 1000, "change": 100}}
    return {"data": {"common_data": {"mktLot": "65", "unlSymbol": underlying, "exSeg": exchange, "expiryDt": "2099-01-01"},
            "call": [contract("CE", "123")], "put": [contract("PE", "456")]}}


class ChainTests(unittest.TestCase):
    def test_calls_puts_and_contract_metadata(self):
        result = normalize_chain(fixture(), "NIFTY", "2099-01-01")
        row = result["rows"][0]
        self.assertTrue(row["atm"])
        self.assertEqual(row["strike"], 25000)
        self.assertEqual(row["call"]["instrument_token"], "123")
        self.assertEqual(row["put"]["option_type"], "PE")
        self.assertEqual(row["call"]["lot_size"], 65)
        self.assertEqual(row["call"]["ltp"], 125.5)
        self.assertTrue(row["call"]["tradable"])

    def test_live_top_level_abbreviated_payload(self):
        live = {"common_data": {"mktLot": "20", "unlSymbol": "SENSEX", "exSeg": "bse_fo", "expiryDt": "2099-01-01"},
                "call": [{"inst": {"neoSymbol": "bse_fo|1165050", "symbol": "SENSEX99JAN80500CE", "optType": "CE", "strkPrc": "80500", "moneyness": "atm"},
                          "quote": {"ltp": "2091.4", "vol": "100"}, "oi": {"cur": "17700", "chg": "100"}}], "put": []}
        row = normalize_chain(live, "SENSEX", "2099-01-01")["rows"][0]
        self.assertEqual(row["strike"], 80500)
        self.assertTrue(row["atm"])
        self.assertTrue(row["call"]["tradable"])
        self.assertEqual(row["call"]["lot_size"], 20)
        self.assertEqual(row["call"]["open_interest"], 17700)
        self.assertEqual(row["call"]["volume"], 100)

    def test_missing_lot_and_wrong_token_cannot_trade(self):
        data = fixture()
        data["data"]["common_data"]["mktLot"] = None
        data["data"]["call"][0]["instrument"]["neoSymbol"] = "bse_fo|123"
        contract = normalize_chain(data, "NIFTY", "2099-01-01")["rows"][0]["call"]
        self.assertFalse(contract["tradable"])
        self.assertIsNone(contract["lot_size"])

    def test_mismatched_expiry_is_rejected(self):
        with self.assertRaises(ValueError):
            normalize_chain(fixture(), "NIFTY", "2099-02-01")

    def test_broker_error_is_not_empty_chain(self):
        with self.assertRaises(ValueError):
            normalize_chain({"Error": "rate limited"}, "NIFTY", "2099-01-01")

    def test_expiries_sorted_and_expired_removed(self):
        self.assertEqual(expiry_dates({"expiries": ["2099-02-01", "2000-01-01", "2099-01-01"]}), ["2099-01-01", "2099-02-01"])


class ChainEndpointTests(unittest.TestCase):
    def setUp(self):
        self.http = TestClient(app)
        session_state.mark_authenticated("test")
        self.http.cookies.set("neo_session", session_state.token)

    def tearDown(self):
        session_state.clear()
        self.http.close()

    def test_sensex_uses_bse_and_selected_expiry(self):
        with patch("app.api.option_chain.kotak_client.expiries", return_value={"expiries": ["2099-01-01"]}), patch("app.api.option_chain.kotak_client.option_chain", return_value=fixture("SENSEX", "bse_fo")) as broker:
            response = self.http.get("/api/option-chain", params={"underlying": "SENSEX", "count": 20})
        self.assertEqual(response.status_code, 200)
        broker.assert_called_once_with(exchange="bse_fo", underlying="SENSEX", expiry="2099-01-01", count=20)
        self.assertEqual(response.json()["rows"][0]["call"]["exchange_segment"], "bse_fo")

    def test_unavailable_expiry_never_fetches_contracts(self):
        with patch("app.api.option_chain.kotak_client.expiries", return_value={"expiries": ["2099-01-01"]}), patch("app.api.option_chain.kotak_client.option_chain") as broker:
            response = self.http.get("/api/option-chain", params={"expiry": "2099-02-01"})
        self.assertEqual(response.status_code, 400)
        broker.assert_not_called()

    def test_anonymous_request_denied(self):
        self.http.cookies.clear()
        self.assertEqual(self.http.get("/api/option-chain").status_code, 401)

    def test_invalid_count_and_underlying_rejected(self):
        for params in ({"count": 11}, {"underlying": "BANKNIFTY"}):
            self.assertEqual(self.http.get("/api/option-chain", params=params).status_code, 422)
