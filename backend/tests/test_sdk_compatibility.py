"""Exercise installed SDK interfaces with broker calls mocked."""
import inspect
import unittest
from importlib.metadata import version
from unittest.mock import Mock
from neo_api_client import NeoAPI, WsToken, OrderUpdate, SFeedScripLite
from app.services.position_valuation import value_positions


class SDKCompatibilityTests(unittest.TestCase):
    def client(self, rows):
        client = Mock(spec=NeoAPI)
        client.positions.return_value = {"data": rows}
        client.quotes.return_value = []
        client.holdings.return_value = {"data": []}
        return client

    def test_installed_version_and_order_interface(self):
        self.assertEqual(version("kotakneoapi"), "3.0.13")
        inspect.signature(NeoAPI.place_order).bind(None, exchange_segment="nse_cm", product="CNC", price="100", order_type="L", quantity="1", validity="DAY", trading_symbol="TEST-EQ", transaction_type="B", amo="NO", disclosed_quantity="0", trigger_price="0")
        inspect.signature(NeoAPI.cancel_order).bind(None, order_id="123", amo="YES")
        self.assertEqual(WsToken("nse_cm", "123").instrument_token, "123")

    def test_zero_price_fetches_quote(self):
        client = self.client([dict(exSeg="nse_cm", tok="123", ltp=0, flBuyQty="10", buyAmt="1000")])
        client.quotes.return_value = [{"exchange": "nse_cm", "exchange_token": "123", "ltp": 120}]
        row = value_positions(client)["data"][0]
        self.assertEqual(row["ltp"], 120)
        self.assertEqual(row["positionPnl"], 200)
        client.quotes.assert_called_once()
        client.holdings.assert_not_called()

    def test_valid_price_avoids_extra_quotes(self):
        client = self.client([dict(exSeg="nse_cm", tok="123", ltp=120, flBuyQty="10", flSellQty="4", buyAmt="1000", sellAmt="440")])
        row = value_positions(client)["data"][0]
        self.assertEqual(row["netQty"], 6)
        self.assertEqual(row["positionPnl"], 160)
        client.quotes.assert_not_called()

    def test_invalid_quote_leaves_pnl_unavailable(self):
        for price in (0, -1, "NaN", "Infinity", None):
            with self.subTest(price=price):
                client = self.client([dict(exSeg="nse_cm", tok="123", ltp=price, flBuyQty="10", buyAmt="1000")])
                client.quotes.return_value = {"data": [{"exchange": "nse_cm", "exchange_token": "123", "ltp": price}]}
                row = value_positions(client)["data"][0]
                self.assertIsNone(row["ltp"])
                self.assertIsNone(row["positionPnl"])
                self.assertTrue(row["pnlCalculationError"])

    def test_actual_holdings_cost_is_used(self):
        client = self.client([dict(exSeg="nse_cm", tok="123", ltp=120, cfBuyQty="10", cfBuyAmt="1100")])
        client.holdings.return_value = {"data": [{"exchangeIdentifier": "123", "averagePrice": 100}]}
        row = value_positions(client)["data"][0]
        self.assertEqual(row["positionPnl"], 200)
        self.assertEqual(row["mtmPnl"], 100)

    def test_quote_batches_respect_sdk_limit(self):
        client = self.client([dict(exSeg="nse_cm", tok=str(i), ltp=0) for i in range(51)])
        value_positions(client)
        self.assertEqual([len(c.kwargs["instrument_tokens"]) for c in client.quotes.call_args_list], [50, 1])

    def test_broker_error_is_preserved(self):
        client = self.client([])
        response = {"Error Message": "Session expired"}
        client.positions.return_value = response
        self.assertIs(value_positions(client), response)
        client.quotes.assert_not_called()

    def test_sdk_feed_models_match_wrapper(self):
        from app.services.kotak_client import KotakClientWrapper
        message = SFeedScripLite.model_construct(exchange_segment="nse_cm", instrument_token="123", trading_symbol="TEST-EQ", last_traded_price=120, net_change=20, net_change_percent=20)
        quote = KotakClientWrapper()._normalize_sfeed_message(message)
        self.assertEqual(quote["ltp"], 120)
        self.assertEqual(quote["exchange_segment"], "nse_cm")
        update = OrderUpdate.model_validate({"type": "order", "data": {"nOrdNo": "123", "ordSt": "complete", "fldQty": 10}})
        self.assertEqual(update.data.order_id, "123")
        self.assertEqual(update.data.filled_quantity, 10)
