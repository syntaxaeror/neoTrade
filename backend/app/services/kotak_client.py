import asyncio
import logging
from typing import Any
from neo_api_client import (
    NeoAPI,
    WsToken,
    SFeedWebSocket,
    OrderFeedWebSocket,
    SFeedScrip,
    SFeedScripLite,
    SFeedIndex,
    OrderUpdate,
    PositionUpdate,
)
from app.core.config import settings
from app.core.session import session_state
from app.websocket.manager import ws_manager
from app.services.message_classifier import (
    classify_message,
    normalize_quote,
    normalize_order_update,
    _to_float,
)

logger = logging.getLogger("kotak")


class KotakClientWrapper:
    def __init__(self):
        self._client: NeoAPI | None = None
        self._market_ws: SFeedWebSocket | None = None
        self._order_ws: OrderFeedWebSocket | None = None
        self._market_task: asyncio.Task | None = None
        self._order_task: asyncio.Task | None = None

    def _ensure_logged_in(self) -> NeoAPI:
        if not self._client or not session_state.authenticated:
            raise RuntimeError("Kotak session not authenticated. Call /login first.")
        return self._client

    @staticmethod
    def _validate_auth_response(result):
        if not isinstance(result, dict) or result.get("error") or result.get("Error") or result.get("Error Message") or result.get("stat") == "Not_Ok" or result.get("data", {}).get("status") != "success":
            raise RuntimeError("Kotak authentication failed. Check your TOTP and credentials.")

    def login_totp(self, totp: str):
        client = NeoAPI(
            consumer_key=settings.KOTAK_CONSUMER_KEY,
            environment=settings.KOTAK_ENVIRONMENT,
            access_token=None,
            neo_fin_key=None,
        )
        result = client.totp_login(
            mobile_number=settings.KOTAK_MOBILE_NUMBER,
            ucc=settings.KOTAK_UCC,
            totp=totp,
        )
        self._validate_auth_response(result)
        res = client.totp_validate(mpin=settings.KOTAK_MPIN)
        self._validate_auth_response(res)
        if not client.configuration.edit_token or not client.configuration.edit_sid:
            raise RuntimeError("Kotak did not establish a trading session")

        self._client = client
        session_state.mark_authenticated(settings.KOTAK_UCC)
        logger.info("Kotak Neo session established for UCC %s", settings.KOTAK_UCC)

        self._start_feeds()
        return True

    def _start_feeds(self):
        """Starts background tasks for modern async SFeed and OrderFeed streaming."""
        loop = ws_manager._loop
        if not loop or loop.is_closed():
            logger.warning("Event loop not bound to ws_manager yet; feeds will start when available.")
            return

        asyncio.run_coroutine_threadsafe(self._init_and_run_feeds(), loop)

    async def _init_and_run_feeds(self):
        # Cancel previous tasks if any
        if self._market_task and not self._market_task.done():
            self._market_task.cancel()
        if self._order_task and not self._order_task.done():
            self._order_task.cancel()

        if self._market_ws:
            try:
                await self._market_ws.close()
            except Exception:
                pass
        if self._order_ws:
            try:
                await self._order_ws.close()
            except Exception:
                pass

        if not self._client:
            return

        try:
            self._market_ws = self._client.create_websocket()
            self._market_task = asyncio.create_task(self._run_market_feed())
        except Exception as e:
            logger.exception("Failed to initialize SFeed WebSocket: %s", e)

        try:
            self._order_ws = self._client.create_order_feed()
            self._order_task = asyncio.create_task(self._run_order_feed())
        except Exception as e:
            logger.exception("Failed to initialize OrderFeed WebSocket: %s", e)

    async def _run_market_feed(self):
        if not self._market_ws:
            return
        logger.info("Connecting SFeed WebSocket...")
        try:
            await self._market_ws.connect()
            logger.info("SFeed WebSocket connected.")
            from app.websocket.subscription_manager import subscription_manager
            for is_index in (False, True):
                tokens = [_token for k in subscription_manager.active_tokens()
                          if (k in subscription_manager.index_keys) == is_index
                          for _token in [{"exchange_segment": k.split(":", 1)[0], "instrument_token": k.split(":", 1)[1]}]]
                if tokens:
                    ws_tokens = [WsToken(**t) for t in tokens]
                    if is_index:
                        await self._market_ws.subscribe_index(ws_tokens)
                    else:
                        await self._market_ws.subscribe_scrips(ws_tokens)

            async for message in self._market_ws:
                payload = self._normalize_sfeed_message(message)
                if payload:
                    await ws_manager.broadcast(payload)
        except asyncio.CancelledError:
            logger.info("SFeed WebSocket task cancelled.")
        except Exception as e:
            logger.exception("SFeed WebSocket streaming error: %s", e)
            ws_manager.broadcast_sync({"type": "error", "message": f"Market feed error: {e}"})

    def _normalize_sfeed_message(self, message: Any) -> dict | None:
        if isinstance(message, (SFeedScrip, SFeedScripLite, SFeedIndex)):
            bid = None
            if getattr(message, "buy", None) and len(message.buy) > 0:
                bid = _to_float(getattr(message.buy[0], "price", None))
            ask = None
            if getattr(message, "sell", None) and len(message.sell) > 0:
                ask = _to_float(getattr(message.sell[0], "price", None))

            change_val = getattr(message, "change", None)
            if change_val is None:
                change_val = getattr(message, "net_change", None)

            inst_token = str(getattr(message, "instrument_token", "") or getattr(message, "name", "") or getattr(message, "trading_symbol", "") or "")
            trading_sym = str(getattr(message, "trading_symbol", "") or getattr(message, "name", "") or getattr(message, "instrument_token", "") or "")

            return {
                "type": "quote",
                "instrument_token": inst_token,
                "exchange_segment": getattr(message, "exchange_segment", "") or "",
                "trading_symbol": trading_sym,
                "ltp": _to_float(getattr(message, "last_traded_price", None)),
                "change": _to_float(change_val),
                "changePercent": _to_float(getattr(message, "net_change_percent", None)),
                "open": _to_float(getattr(message, "open_price", None)),
                "high": _to_float(getattr(message, "high_price", None)),
                "low": _to_float(getattr(message, "low_price", None)),
                "bid": bid,
                "ask": ask,
                "volume": _to_float(getattr(message, "volume_traded_today", None)),
            }

        if isinstance(message, dict):
            msg_type = classify_message(message)
            if msg_type == "quote":
                return normalize_quote(message)
            elif msg_type == "order_update":
                return normalize_order_update(message)
            return {"type": "unknown", "raw": message}

        return None

    async def _run_order_feed(self):
        if not self._order_ws:
            return
        logger.info("Connecting OrderFeed WebSocket...")
        try:
            await self._order_ws.connect()
            logger.info("OrderFeed WebSocket connected.")

            async for message in self._order_ws:
                if isinstance(message, OrderUpdate):
                    data = message.data
                    payload = {
                        "type": "order_update",
                        "order_id": str(getattr(data, "order_id", "") or ""),
                        "trading_symbol": getattr(data, "trading_symbol", "") or getattr(data, "symbol", "") or "",
                        "status": str(getattr(data, "order_status", "") or ""),
                        "quantity": getattr(data, "quantity", None),
                        "filled_quantity": getattr(data, "filled_quantity", None),
                        "raw": message.model_dump() if hasattr(message, "model_dump") else str(message),
                    }
                    await ws_manager.broadcast(payload)
                elif isinstance(message, PositionUpdate):
                    data = message.data
                    payload = {
                        "type": "position_update",
                        "symbol": getattr(data, "symbol", "") or "",
                        "exchange_segment": getattr(data, "exchange_segment", "") or "",
                        "product": getattr(data, "product", "") or "",
                        "filled_buy_quantity": getattr(data, "filled_buy_quantity", None),
                        "filled_sell_quantity": getattr(data, "filled_sell_quantity", None),
                        "buy_amount": getattr(data, "buy_amount", None),
                        "sell_amount": getattr(data, "sell_amount", None),
                        "raw": message.model_dump() if hasattr(message, "model_dump") else str(message),
                    }
                    await ws_manager.broadcast(payload)
                elif isinstance(message, dict):
                    await ws_manager.broadcast(message)
        except asyncio.CancelledError:
            logger.info("OrderFeed WebSocket task cancelled.")
        except Exception as e:
            logger.exception("OrderFeed WebSocket streaming error: %s", e)

    # ---- market data ----
    def subscribe(self, instrument_tokens: list[dict], is_index=False, is_depth=False):
        self._ensure_logged_in()
        ws_tokens = [
            WsToken(
                exchange_segment=t["exchange_segment"],
                instrument_token=str(t["instrument_token"]),
            )
            for t in instrument_tokens
        ]
        if not ws_tokens:
            return None

        loop = ws_manager._loop
        if self._market_ws and loop and not loop.is_closed():
            coro = (
                self._market_ws.subscribe_index(ws_tokens)
                if is_index
                else self._market_ws.subscribe_scrips(ws_tokens)
            )
            asyncio.run_coroutine_threadsafe(coro, loop)
        return {"status": "subscribed", "count": len(ws_tokens)}

    def unsubscribe(self, instrument_tokens: list[dict], is_index=False, is_depth=False):
        self._ensure_logged_in()
        ws_tokens = [
            WsToken(
                exchange_segment=t["exchange_segment"],
                instrument_token=str(t["instrument_token"]),
            )
            for t in instrument_tokens
        ]
        if not ws_tokens:
            return None

        loop = ws_manager._loop
        if self._market_ws and loop and not loop.is_closed():
            coro = (
                self._market_ws.unsubscribe_index(ws_tokens)
                if is_index
                else self._market_ws.unsubscribe_scrips(ws_tokens)
            )
            asyncio.run_coroutine_threadsafe(coro, loop)
        return {"status": "unsubscribed", "count": len(ws_tokens)}

    def subscribe_order_feed(self):
        self._ensure_logged_in()
        # Order feed is automatically started on login via OrderFeedWebSocket
        return True

    def quotes(self, instrument_tokens: list[dict], quote_type: str = "all"):
        client = self._ensure_logged_in()
        return client.quotes(instrument_tokens=instrument_tokens, quote_type=quote_type)

    # ---- orders ----
    def place_order(self, **kwargs):
        client = self._ensure_logged_in()
        # Filter out any None or legacy kwargs that would raise TypeError in v3
        valid_kwargs = {}
        for k, v in kwargs.items():
            if v is not None:
                valid_kwargs[k] = str(v) if not isinstance(v, (bool, dict, list)) else v
        return client.place_order(**valid_kwargs)

    def modify_order(self, **kwargs):
        client = self._ensure_logged_in()
        valid_kwargs = {}
        for k, v in kwargs.items():
            if v is not None:
                valid_kwargs[k] = str(v) if not isinstance(v, (bool, dict, list)) else v
        return client.modify_order(**valid_kwargs)

    def cancel_order(self, order_id: str, amo: str = "NO"):
        client = self._ensure_logged_in()
        return client.cancel_order(order_id=order_id, amo=amo)

    def order_report(self):
        client = self._ensure_logged_in()
        return client.order_report()

    def trade_report(self):
        client = self._ensure_logged_in()
        return client.trade_report()

    def positions(self):
        from app.services.position_valuation import value_positions
        return value_positions(self._ensure_logged_in())

    def expiries(self, **kwargs):
        return self._ensure_logged_in().expiries(instrument_type="option", **kwargs)

    def option_chain(self, **kwargs):
        return self._ensure_logged_in().option_chain(instrument_type="option", **kwargs)

    def scrip_master(self, exchange_segment: str | None = None):
        client = self._ensure_logged_in()
        return client.scrip_master(exchange_segment) if exchange_segment else client.scrip_master()

    async def _close_feeds(self):
        for task in (self._market_task, self._order_task):
            if task and not task.done():
                task.cancel()
        for feed in (self._market_ws, self._order_ws):
            if feed:
                try:
                    await feed.close()
                except Exception:
                    logger.exception("Failed to close feed")
        self._market_ws = None
        self._order_ws = None

    def logout(self):
        from app.websocket.subscription_manager import subscription_manager
        session_state.clear()
        subscription_manager.reset()
        loop = ws_manager._loop
        if loop and not loop.is_closed():
            asyncio.run_coroutine_threadsafe(self._close_feeds(), loop)
        client, self._client = self._client, None
        if client:
            try:
                client.logout()
            except Exception:
                logger.exception("Broker logout failed")

    def margin_required(self, **kwargs):
        client = self._ensure_logged_in()
        valid_kwargs = {}
        for k, v in kwargs.items():
            if v is not None:
                valid_kwargs[k] = str(v) if not isinstance(v, (bool, dict, list)) else v
        return client.margin_required(**valid_kwargs)


kotak_client = KotakClientWrapper()