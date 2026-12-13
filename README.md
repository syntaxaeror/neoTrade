# Neo Terminal

Run the backend from `backend` using `.venv/Scripts/python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000`.
Run the frontend from `frontend` using `npm run dev`.
Configure credentials in `backend/.env` using `.env.example`. Never commit that file.

For HTTPS hosting and a static IPv4, follow [Deploy to Google Cloud](deploy/google-cloud.md).

Use the same hostname for UI and API (the defaults use localhost). Browser access requires the HttpOnly login cookie. Set SESSION_COOKIE_SECURE=true when using HTTPS, and configure CORS_ORIGINS for the UI origin. This remains a single-account, single-process application; do not run multiple backend workers.

The SDK is pinned to the installed 3.0.13 version. This version uses portfolio/v2/positions and returns raw positions; its automatic P&L enrichment is disabled because the broker sometimes returns zero LTP. The application uses the installed SDK's calculation helper, accepts only positive finite prices, and fetches batched quotes when a position price is missing or invalid. Equity carry-forward valuation uses actual holdings cost. Missing cost or market data is displayed as unavailable. Open-position LTP and P&L update with streamed prices, preserving realized P&L and contract multipliers from the latest broker snapshot. Positions refresh every five seconds and on order/position events. Browser subscription replay remains necessary alongside the SDK's broker-feed reconnection support.

Positions shows separate Open trades and Closed trades sections, each with its own count and aggregate P&L. Open P&L includes realized P&L on partially closed positions. Fully closed positions (zero net quantity) returned by the broker appear in Closed trades without exit actions. Square off opens a confirmation with the exact product, direction, and quantity, then sends an opposite-side DAY market order. The server rechecks the position quantity and pending orders first; review or cancel existing stop-loss/target orders in Orders before exiting. Stale position data disables exits. An accepted exit remains locked in that browser tab until the broker reports a terminal order status; a partial fill leaves the remaining quantity visible. Exit locks survive page refreshes, and ambiguous outcomes require checking the broker order book before unlocking. Repeated request IDs return the original result without another submission while this backend process is running. This is not durable or cross-device idempotency; do not retry an uncertain exit from another device or after a backend restart without checking the broker order book.

An ambiguous order submission blocks further submissions in that browser tab until you check the broker order book and acknowledge the outcome. This guard persists through refreshes. It is not cross-device order idempotency.

Verification:
- From backend: `.venv/Scripts/python.exe -m unittest discover -s tests -v`
- From frontend: `node tests/safety.cjs`
- From frontend: `npm run build`

Broker calls are mocked in the tests. Live order placement has not been tested. Rotate credentials previously embedded in backend/main.py using Kotak's account controls.


Option Chain: open the Option Chain tab after login to select NIFTY (NSE F&O) or SENSEX (BSE F&O), an available expiry, and 10/20/40 strikes near ATM. The chain refreshes every 15 seconds while visible. Click a premium or Buy/Sell to open the existing order ticket, with the symbol, token, exchange, and lot size supplied by Kotak. Missing contract metadata disables trading. Stale snapshots and failed refreshes disable new tickets; no order is submitted by selecting a strike. The broker option-chain response is validated against the requested underlying and expiry.
