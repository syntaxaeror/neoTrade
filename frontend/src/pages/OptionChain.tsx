import { useEffect, useState } from "react";
import { getOptionChain } from "../services/api";
import { OptionChainData, OptionContract } from "../types";
import OrderWindow from "../components/OrderWindow";

const format = (value: number | null | undefined, decimals = 0) =>
  value == null ? "--" : value.toLocaleString("en-IN", { maximumFractionDigits: decimals, minimumFractionDigits: decimals });
const expiryLabel = (value: string) => new Date(`${value}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

export default function OptionChain() {
  const [underlying, setUnderlying] = useState<"NIFTY" | "SENSEX">("NIFTY");
  const [expiry, setExpiry] = useState("");
  const [count, setCount] = useState(20);
  const [chain, setChain] = useState<OptionChainData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [updated, setUpdated] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [selection, setSelection] = useState<{contract: OptionContract; side: "B" | "S"} | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let disposed = false;
    let running = false;
    const controller = new AbortController();
    setChain(null);
    setUpdated(0);
    setLoading(true);
    setError("");
    const load = async () => {
      if (running || document.hidden) return;
      running = true;
      try {
        const { data } = await getOptionChain(underlying, expiry, count, controller.signal);
        if (!disposed) { setChain(data); setUpdated(Date.now()); setNow(Date.now()); setError(""); }
      } catch (e: any) {
        if (!disposed && e.code !== "ERR_CANCELED") setError(e?.response?.data?.detail || "Could not load the option chain. Please retry.");
      } finally {
        running = false;
        if (!disposed) setLoading(false);
      }
    };
    void load();
    const timer = setInterval(load, 15000);
    document.addEventListener("visibilitychange", load);
    return () => { disposed = true; controller.abort(); clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, [underlying, expiry, count, refresh]);

  const fresh = chain?.underlying === underlying && (!expiry || chain?.expiry === expiry) && updated > 0 && now - updated < 45000 && !error && !loading;
  const open = (contract: OptionContract | null, side: "B" | "S") => {
    if (fresh && contract?.tradable && contract.lot_size) setSelection({ contract, side });
  };
  const selected = selection?.contract;
  const latest = selected && chain?.rows.flatMap(row => [row.call, row.put]).find(c => c?.instrument_token === selected.instrument_token);

  const contractCells = (contract: OptionContract | null, side: "call" | "put") => {
    const enabled = fresh && !!contract?.tradable;
    const price = <button disabled={!enabled} onClick={() => open(contract, "B")} title={contract?.trading_symbol || "Contract unavailable"}
      className="font-mono font-semibold text-zinc-100 hover:text-blue-400 disabled:cursor-default disabled:text-zinc-500">{format(contract?.ltp, 2)}</button>;
    const actions = <div className="flex gap-1.5 justify-center">
      <button disabled={!enabled} onClick={() => open(contract, "B")} aria-label={`Buy ${contract?.strike ?? ""} ${contract?.option_type ?? ""}`}
        className="rounded px-2.5 py-1 text-xs font-semibold bg-green-950 text-green-400 border border-green-800 hover:bg-green-900 disabled:opacity-30 disabled:cursor-not-allowed">Buy</button>
      <button disabled={!enabled} onClick={() => open(contract, "S")} aria-label={`Sell ${contract?.strike ?? ""} ${contract?.option_type ?? ""}`}
        className="rounded px-2.5 py-1 text-xs font-semibold bg-red-950 text-red-400 border border-red-800 hover:bg-red-900 disabled:opacity-30 disabled:cursor-not-allowed">Sell</button>
    </div>;
    const oi = <span className="font-mono text-zinc-400">{format(contract?.open_interest)}</span>;
    return side === "call" ? <><td className="px-3 py-3 text-right">{oi}</td><td className="px-3 py-3 text-right">{price}</td><td className="px-3 py-3">{actions}</td></>
      : <><td className="px-3 py-3">{actions}</td><td className="px-3 py-3">{price}</td><td className="px-3 py-3">{oi}</td></>;
  };

  return <div className="p-4 md:p-6 max-w-7xl mx-auto">
    <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
      <div><h1 className="text-xl font-bold text-zinc-100">Option Chain</h1><p className="text-xs text-zinc-500 mt-1">Choose a strike to open a Buy or Sell ticket. Prices refresh every 15 seconds.</p></div>
      <div className="flex rounded-lg border border-border overflow-hidden">
        {(["NIFTY", "SENSEX"] as const).map(name => <button key={name} disabled={!!selection} onClick={() => { setUnderlying(name); setExpiry(""); }}
          className={`px-5 py-2 font-semibold text-sm disabled:opacity-50 ${underlying === name ? "bg-blue-600 text-white" : "bg-panel text-zinc-400 hover:text-white"}`}>{name}</button>)}
      </div>
    </div>
    <div className="flex flex-wrap items-end gap-4 mb-4">
      <label className="text-xs text-zinc-400">Expiry<select aria-label="Expiry" value={expiry || chain?.expiry || ""} disabled={!!selection || !chain?.expiries.length}
        onChange={e => setExpiry(e.target.value)} className="block mt-1 rounded-lg border border-border bg-panel text-zinc-100 px-3 py-2 text-sm">
        {!chain?.expiries.length && <option value="">{loading ? "Loading expiries..." : "No expiries"}</option>}
        {chain?.expiries.map(value => <option key={value} value={value}>{expiryLabel(value)}</option>)}
      </select></label>
      <label className="text-xs text-zinc-400">Strikes near ATM<select aria-label="Number of strikes" value={count} disabled={!!selection} onChange={e => setCount(Number(e.target.value))}
        className="block mt-1 rounded-lg border border-border bg-panel text-zinc-100 px-3 py-2 text-sm">
        {[10, 20, 40].map(n => <option key={n} value={n}>{n} strikes</option>)}
      </select></label>
      <span className="text-xs text-zinc-500 pb-2">{underlying === "NIFTY" ? "NSE F&O" : "BSE F&O"} · {chain?.lot_size ? `${chain.lot_size} units / lot` : "Lot size unavailable"}</span>
      <button disabled={loading || !!selection} onClick={() => setRefresh(v => v + 1)} className="ml-auto px-3 py-2 rounded-lg border border-border bg-panel text-sm text-zinc-300 disabled:opacity-40">{loading ? "Loading..." : "Refresh"}</button>
    </div>
    {error && <div role="alert" className="mb-4 rounded-lg border border-red-800 bg-red-950/40 p-3 text-sm text-red-300">{error} Trading is paused until prices refresh.</div>}
    {!fresh && !loading && !error && updated > 0 && <div className="mb-4 text-sm text-amber-400">Prices are stale. Refresh the chain to open an order.</div>}
    {updated > 0 && <p className="text-xs text-zinc-500 mb-3">Snapshot: {new Date(updated).toLocaleTimeString("en-IN", {timeZone: "Asia/Kolkata"})} IST · ATM strikes highlighted · OI shown in units</p>}
    <div className="overflow-x-auto rounded-xl border border-border bg-panel">
      <table className="w-full text-sm min-w-[760px]">
        <thead><tr className="border-b border-border"><th colSpan={3} className="py-3 text-green-400 bg-green-950/20">CALLS · CE</th><th className="px-4 text-zinc-400">STRIKE</th><th colSpan={3} className="py-3 text-red-400 bg-red-950/20">PUTS · PE</th></tr>
          <tr className="border-b border-border text-xs text-zinc-500"><th className="py-2 px-3 text-right">OI</th><th className="px-3 text-right">LTP (₹)</th><th>Trade</th><th></th><th>Trade</th><th className="px-3 text-left">LTP (₹)</th><th className="px-3 text-left">OI</th></tr></thead>
        <tbody className="divide-y divide-border/50">
          {chain?.rows.map(row => <tr key={row.strike} className={row.atm ? "bg-blue-950/40" : "hover:bg-zinc-800/30"}>
            {contractCells(row.call, "call")}
            <td className={`px-4 py-3 text-center font-mono font-bold border-x border-border ${row.atm ? "text-blue-300" : "text-zinc-200"}`}>{format(row.strike)}{row.atm && <span className="block text-[10px] font-sans">ATM</span>}</td>
            {contractCells(row.put, "put")}
          </tr>)}
          {!chain?.rows.length && <tr><td colSpan={7} className="p-12 text-center text-zinc-500">{loading ? "Loading option contracts..." : error ? "Option chain unavailable" : "No option contracts available for this expiry."}</td></tr>}
        </tbody>
      </table>
    </div>
    {selected && selection && <OrderWindow key={`${selected.instrument_token}-${selection.side}`} symbol={selected.trading_symbol} instrumentToken={selected.instrument_token}
      exchangeSegment={selected.exchange_segment} lotSize={selected.lot_size!} category="Options" initialSide={selection.side} ltp={latest?.ltp ?? selected.ltp ?? 0}
      onClose={() => setSelection(null)} onOrderPlaced={() => { setSelection(null); setRefresh(v => v + 1); }} />}
  </div>;
}
