import { useEffect, useState, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import PositionStopLossModal from "../components/PositionStopLossModal";
import { listPositions, listOrders, placePositionStopLoss, squareOffPosition } from "../services/api";
import type { StopLossTerms } from "../services/api";
import { liveSocket } from "../services/websocket";
import { usePositionsSubscription } from "../hooks/usePositionsSubscription";
import { extractRows } from "../utils/kotakResponse";
import { PositionRow, normalizePosition, markPosition, positionKey } from "../utils/position";

type ExitState = { orderId: string; message: string };
function storedExits(): Record<string, ExitState> {
  try { return JSON.parse(sessionStorage.getItem("positionExits") || "{}"); } catch { return {}; }
}
const money = (value: number | null) => value === null ? "--" : value.toFixed(2);

export default function Positions() {
  const [positions, setPositions] = useState<PositionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [lastTick, setLastTick] = useState<number | null>(null);
  const [target, setTarget] = useState<PositionRow | null>(null);
  const [stopTarget, setStopTarget] = useState<PositionRow | null>(null);
  const [stopError, setStopError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [exits, setExits] = useState(storedExits);
  const [unknown, setUnknown] = useState(() => sessionStorage.getItem("unknownOrder"));
  const refreshing = useRef(false);
  const submittingRef = useRef(false);
  const quotes = useRef(new Map<string, { price: number; at: number }>());
  const openKeys = useRef(new Set<string>());

  const openPositions = positions.filter(p => Number.isFinite(p.quantity) && p.quantity !== 0);
  const closedPositions = positions.filter(p => p.quantity === 0);
  openKeys.current = new Set(openPositions.map(p => `${p.exchange_segment}:${p.instrument_token}`));
  usePositionsSubscription(openPositions);

  const saveExits = (next: Record<string, ExitState>) => {
    sessionStorage.setItem("positionExits", JSON.stringify(next));
    setExits(next);
  };

  const refresh = useCallback(async () => {
    if (refreshing.current) return;
    refreshing.current = true;
    const started = Date.now();
    try {
      const { data } = await listPositions();
      const rows = extractRows(data).map(normalizePosition).map(p => {
        const quote = quotes.current.get(`${p.exchange_segment}:${p.instrument_token}`);
        return quote && quote.at >= started ? markPosition(p, quote.price) : p;
      });
      setPositions(rows);
      setUpdatedAt(Date.now());
      setError("");
      const original = storedExits();
      const pending = { ...original };
      if (Object.keys(pending).length) {
        // Order acceptance is not a fill. Resolve the lock from broker status.
        try {
          const { data: orderData } = await listOrders();
          const orders = extractRows(orderData);
          for (const [key, exit] of Object.entries(pending)) {
            if (!exit.orderId) continue;
            const order = orders.find(o => String(o.nOrdNo ?? o.order_id ?? o.no ?? o.on ?? "") === exit.orderId);
            if (!order) continue;
            const status = String(order.ordSt ?? order.status ?? order.order_status ?? "").toLowerCase().trim();
            if (["rejected", "cancelled", "canceled"].includes(status)) {
              delete pending[key];
              setNotice(`Exit ${exit.orderId} ${status}. Review remaining quantity before retrying. ${order.rejRsn ?? ""}`);
            } else if (["complete", "completed", "traded"].includes(status)) {
              const position = rows.find(p => positionKey(p) === key);
              if (!position || position.quantity === 0) delete pending[key];
              else pending[key] = { ...exit, message: `Exit ${exit.orderId} filled. Waiting for position reconciliation; refresh or check the broker terminal.` };
            }
          }
          // Merge only records that existed when reconciliation started.
          const latest = storedExits();
          for (const [key, exit] of Object.entries(latest)) {
            if (exit.orderId && original[key]?.orderId === exit.orderId) {
              if (pending[key]) latest[key] = pending[key]; else delete latest[key];
            }
          }
          saveExits(latest);
        } catch { /* Keep exits locked while broker order status is unavailable. */ }
      }
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "Failed to load positions");
    } finally {
      refreshing.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const interval = setInterval(() => { setNow(Date.now()); void refresh(); }, 5000);
    const unsubscribe = liveSocket.on("quote", msg => {
      const price = Number(msg.ltp);
      if (!msg.instrument_token || !Number.isFinite(price) || price <= 0) return;
      const at = Date.now();
      quotes.current.set(`${msg.exchange_segment}:${msg.instrument_token}`, { price, at });
      if (openKeys.current.has(`${msg.exchange_segment}:${msg.instrument_token}`)) setLastTick(at);
      setPositions(prev => prev.map(p => {
        if (p.instrument_token !== String(msg.instrument_token) || p.exchange_segment !== msg.exchange_segment) return p;
        return markPosition(p, price);
      }));
    });
    const orderUpdate = liveSocket.on("order_update", () => { void refresh(); });
    const positionUpdate = liveSocket.on("position_update", () => { void refresh(); });
    const disconnected = liveSocket.on("connection_closed", () => setLastTick(null));
    return () => { clearInterval(interval); unsubscribe(); orderUpdate(); positionUpdate(); disconnected(); };
  }, [refresh]);

  const submitExit = async () => {
    if (!target || submittingRef.current || sessionStorage.getItem("unknownOrder")) return;
    submittingRef.current = true;
    setSubmitting(true);
    setNotice("");
    const key = positionKey(target);
    const pending = { ...storedExits(), [key]: { orderId: "", message: "Exit outcome unknown. Check the broker order book before retrying." } };
    saveExits(pending);
    sessionStorage.setItem("unknownOrder", "An exit order may have reached Kotak. Check the broker order book before submitting again.");
    try {
      const { data } = await squareOffPosition({
        instrument_token: target.instrument_token, exchange_segment: target.exchange_segment,
        product: target.product, expected_quantity: target.quantity, request_id: crypto.randomUUID(),
      });
      const orderId = String(data.nOrdNo ?? data.order_id ?? data.data?.nOrdNo ?? "");
      saveExits({ ...storedExits(), [key]: { orderId, message: `Exit submitted (${orderId}). Awaiting broker fill.` } });
      sessionStorage.removeItem("unknownOrder");
      setUnknown(null);
      setNotice(`Exit order ${orderId} submitted for ${target.trading_symbol}. The trade stays open until filled.`);
      setTarget(null);
      void refresh();
    } catch (e: any) {
      const ambiguous = !e.response || e.response.status >= 500 || e.response.status === 408;
      if (ambiguous) {
        setUnknown(sessionStorage.getItem("unknownOrder"));
      } else {
        const next = { ...storedExits() }; delete next[key]; saveExits(next);
        sessionStorage.removeItem("unknownOrder");
        setUnknown(null);
      }
      setNotice(e?.response?.data?.detail || e?.message || "Square-off failed.");
      setTarget(null);
      void refresh();
    } finally { submittingRef.current = false; setSubmitting(false); }
  };

  const submitStop = async (terms: StopLossTerms) => {
    if (!stopTarget || submittingRef.current || sessionStorage.getItem("unknownOrder")) return;
    const requestId = crypto.randomUUID();
    submittingRef.current = true;
    setSubmitting(true);
    setStopError("");
    setNotice("");
    const unknownMessage = "A stop-loss order may have reached Kotak. Check the broker order book before submitting again.";
    sessionStorage.setItem("unknownOrder", unknownMessage);
    try {
      const { data } = await placePositionStopLoss({
        ...terms,
        instrument_token: stopTarget.instrument_token, exchange_segment: stopTarget.exchange_segment,
        product: stopTarget.product, expected_quantity: stopTarget.quantity, request_id: requestId,
      });
      const orderId = data?.nOrdNo || data?.order_id || data?.data?.nOrdNo;
      if (!orderId) throw new Error("Kotak did not return a stop-loss order ID.");
      sessionStorage.removeItem("unknownOrder");
      setUnknown(null);
      setNotice(`Stop-loss order ${orderId} submitted for ${stopTarget.trading_symbol}.`);
      setStopTarget(null);
    } catch (e: any) {
      if (!e.response || e.response.status >= 500 || e.response.status === 408) {
        setUnknown(unknownMessage);
        setStopTarget(null);
      } else {
        sessionStorage.removeItem("unknownOrder");
        setUnknown(null);
        const detail = e.response.data?.detail;
        setStopError(typeof detail === "string" ? detail : "Check the quantity and prices, then try again.");
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      void refresh();
    }
  };

  const stale = !updatedAt || now - updatedAt > 15000 || !!error;
  const streaming = lastTick !== null && now - lastTick < 15000;
  const total = openPositions.reduce((sum, p) => sum + (p.pnl ?? 0), 0);
  const incomplete = openPositions.some(p => p.pnl === null);
  const closedTotal = closedPositions.reduce((sum, p) => sum + (p.pnl ?? 0), 0);
  const closedIncomplete = closedPositions.some(p => p.pnl === null);
  const currentTarget = target && openPositions.find(p => positionKey(p) === positionKey(target));
  const changed = !currentTarget || currentTarget.quantity !== target?.quantity;
  const currentStopTarget = stopTarget && openPositions.find(p => positionKey(p) === positionKey(stopTarget));

  if (loading) return <div className="p-4 text-zinc-500">Loading positions...</div>;

  return <div className="p-4">
    <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
      <div>
        <h2 className="text-zinc-100 text-lg">Open trades <span className="text-zinc-500">({openPositions.length})</span></h2>
        <p className={`text-xs ${stale ? "text-amber-400" : "text-zinc-400"}`}>
          {stale ? "Position data stale" : streaming ? "Receiving live prices" : "Waiting for live prices · snapshots every 5s"}
          {updatedAt && ` · Updated ${new Date(updatedAt).toLocaleTimeString()}`}
        </p>
      </div>
      <div className="flex items-center gap-4">
        <span className={`font-semibold ${total >= 0 ? "text-green-500" : "text-red-500"}`}>Open positions P/L: {incomplete ? "Unavailable" : `₹${total.toFixed(2)}`}</span>
        <button className="text-blue-400 text-sm underline" onClick={() => void refresh()}>Refresh</button>
      </div>
    </div>
    {error && <div role="alert" className="p-3 mb-3 text-red-400 bg-red-950/50 rounded">{error}</div>}
    {notice && <div role="status" className="p-3 mb-3 text-blue-300 bg-blue-950/40 rounded">
      {notice} <Link to="/orders" className="underline">View Orders</Link>
    </div>}
    {unknown && <div role="alert" className="p-3 mb-3 text-amber-300 bg-amber-950/40 rounded">{unknown}
      <Link to="/orders" className="block underline mt-2">View Orders</Link>
      <button className="block underline mt-2" onClick={() => {
        if (window.confirm("Have you checked the broker order book and confirmed the previous submission outcome?")) {
          sessionStorage.removeItem("unknownOrder"); setUnknown(null);
        }
      }}>I have checked the broker order book</button>
    </div>}
    <div className="overflow-x-auto"><table className="w-full text-sm">
      <thead><tr className="text-zinc-500 text-left border-b border-border">
        {["Symbol", "Product", "Side", "Open Qty", "Avg Price", "LTP", "P/L", "Action"].map(label => <th key={label} className="py-2 pr-3">{label}</th>)}
      </tr></thead>
      <tbody>{openPositions.map(p => {
        const key = positionKey(p);
        const exit = exits[key];
        const disabled = stale || submitting || !!unknown || !p.instrument_token || !p.trading_symbol ||
          !p.exchange_segment || !Number.isInteger(p.quantity) || !["CNC", "MIS", "NRML", "MTF"].includes(p.product);
        return <tr key={key} className="border-b border-border/50">
          <td className="py-3 pr-3 text-zinc-100">{p.trading_symbol}<div className="text-xs text-zinc-500">{p.exchange_segment}</div></td>
          <td className="pr-3 text-zinc-400">{p.product}</td>
          <td className={p.quantity > 0 ? "text-green-400" : "text-red-400"}>{p.quantity > 0 ? "Long" : "Short"}</td>
          <td className="text-zinc-300">{Math.abs(p.quantity)}</td>
          <td className="text-zinc-300">{money(p.average_price)}</td>
          <td className="text-zinc-100">{money(p.ltp)}</td>
          <td title={p.calculation_error} className={(p.pnl ?? 0) >= 0 ? "text-green-500" : "text-red-500"}>{p.pnl !== null && p.pnl >= 0 ? "+" : ""}{money(p.pnl)}</td>
          <td className="py-3">
            {exit ? <div className="max-w-xs text-xs text-amber-300">{exit.message}
              <button className="block underline mt-1" disabled={submitting} onClick={() => {
                if (window.confirm("Check the broker order book first. Only unlock if this exit was rejected or cancelled and has no remaining pending quantity. Unlock this trade?")) {
                  const next = { ...storedExits() }; delete next[key]; saveExits(next); void refresh();
                }
              }}>Review exit / unlock</button>
            </div> : <div className="flex flex-wrap gap-2">
              <button className="rounded border border-zinc-600 px-3 py-1.5 text-blue-300 hover:bg-zinc-800 disabled:opacity-40"
                disabled={disabled || !["nse_cm", "bse_cm", "nse_fo", "bse_fo", "mcx_fo", "nse_com"].includes(p.exchange_segment)}
                onClick={() => {
                  setUnknown(sessionStorage.getItem("unknownOrder"));
                  setStopError("");
                  setStopTarget(p);
                }}>Place stop-loss</button>
              <button className="rounded border border-red-700 px-3 py-1.5 text-red-400 hover:bg-red-950 disabled:opacity-40"
                disabled={disabled} onClick={() => { setUnknown(sessionStorage.getItem("unknownOrder")); setTarget(p); }}>Square off</button>
            </div>}
          </td>
        </tr>;
      })}
      {!openPositions.length && <tr><td colSpan={8} className="py-8 text-center text-zinc-500">No open trades</td></tr>}
      </tbody>
    </table></div>
    <p className="text-xs text-zinc-500 mt-3">Open P/L includes realized P/L for partially closed positions. Existing stop-loss and target orders remain active; review them before exiting.</p>
    <section aria-labelledby="closed-trades-title" className="mt-8 border-t border-border pt-5">
      <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
        <h2 id="closed-trades-title" className="text-zinc-100 text-lg">Closed trades <span className="text-zinc-500">({closedPositions.length})</span></h2>
        <span className={`font-semibold ${closedTotal >= 0 ? "text-green-500" : "text-red-500"}`}>Closed positions P/L: {closedIncomplete ? "Unavailable" : `₹${closedTotal.toFixed(2)}`}</span>
      </div>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="text-zinc-500 text-left border-b border-border">
          {["Symbol", "Product", "Status", "Net Qty", "P/L"].map(label => <th key={label} className="py-2 pr-3">{label}</th>)}
        </tr></thead>
        <tbody>{closedPositions.map(p => <tr key={positionKey(p)} className="border-b border-border/50">
          <td className="py-3 pr-3 text-zinc-100">{p.trading_symbol}<div className="text-xs text-zinc-500">{p.exchange_segment}</div></td>
          <td className="pr-3 text-zinc-400">{p.product}</td>
          <td className="text-zinc-400">Closed</td>
          <td className="text-zinc-300">{p.quantity}</td>
          <td title={p.calculation_error} className={(p.pnl ?? 0) >= 0 ? "text-green-500" : "text-red-500"}>{p.pnl !== null && p.pnl >= 0 ? "+" : ""}{money(p.pnl)}</td>
        </tr>)}
        {!closedPositions.length && <tr><td colSpan={5} className="py-8 text-center text-zinc-500">No closed trades</td></tr>}
        </tbody>
      </table></div>
      <p className="text-xs text-zinc-500 mt-3">Fully closed positions returned by the broker for the current session.</p>
    </section>
    {stopTarget && <PositionStopLossModal position={stopTarget} current={currentStopTarget}
      blocked={stale || !!unknown} submitting={submitting} error={stopError}
      onClose={() => setStopTarget(null)} onSubmit={terms => void submitStop(terms)} />}
    {target && <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="exit-title" className="w-full max-w-md rounded-xl border border-zinc-700 bg-zinc-900 p-5">
        <h3 id="exit-title" className="text-lg text-zinc-100 mb-3">Square off {target.trading_symbol}?</h3>
        <p className="text-zinc-300 mb-3">{target.quantity > 0 ? "Sell" : "Buy"} {Math.abs(target.quantity)} units at market on {target.exchange_segment} using {target.product}.</p>
        <p className="text-sm text-zinc-400 mb-4">The execution price may differ from LTP. An accepted order closes the trade only after it fills. Review existing stop-loss and target orders.</p>
        {changed && <p className="text-amber-400 mb-3">Position changed. Cancel and review the current quantity.</p>}
        <div className="flex justify-end gap-3">
          <button className="px-3 py-2 text-zinc-300" disabled={submitting} onClick={() => setTarget(null)}>Cancel</button>
          <button className="rounded bg-red-700 px-3 py-2 text-white disabled:opacity-40" disabled={submitting || changed || stale || !!unknown} onClick={() => void submitExit()}>{submitting ? "Submitting…" : "Confirm square off"}</button>
        </div>
      </div>
    </div>}
  </div>;
}
