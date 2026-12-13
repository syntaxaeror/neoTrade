import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { getQuote, getInstrumentInfo } from "../services/api";
import { useMarketStore } from "../store/marketStore";
import { useInstrumentSubscription } from "../hooks/useInstrumentSubscription";
import { normalizeQuoteRow } from "../utils/normalizeQuote";
import OrderWindow from "../components/OrderWindow";

export default function Instrument() {
  const { segment, token } = useParams<{ segment: string; token: string }>();
  const quote = useMarketStore((s) => (token ? s.quotes[token] : undefined));
  const updateQuote = useMarketStore((s) => s.updateQuote);
  const [tradingSymbol, setTradingSymbol] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [lotSize, setLotSize] = useState(1);
  const [category, setCategory] = useState("Equity");
  const [orderWindowOpen, setOrderWindowOpen] = useState(false);
  const [orderSide, setOrderSide] = useState<"B" | "S">( "B" );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useInstrumentSubscription(token ?? "", segment ?? "");

  useEffect(() => {
    if (!token || !segment) return;
    let cancelled = false;
    setLoading(true);
    setError("");

    // Fetch quote and metadata in parallel
    Promise.allSettled([
      getQuote(token, segment),
      getInstrumentInfo(segment, token),
    ]).then(([quoteRes, infoRes]) => {
      if (cancelled) return;

      if (infoRes.status === "fulfilled" && infoRes.value?.data) {
        const info = infoRes.value.data;
        if (info.trading_symbol) setTradingSymbol(info.trading_symbol);
        if (info.company_name) setCompanyName(info.company_name);
        if (info.lot_size) setLotSize(info.lot_size);
        if (info.category) setCategory(info.category);
      }

      if (quoteRes.status === "fulfilled" && quoteRes.value?.data) {
        const data = quoteRes.value.data;
        const rows = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [data];
        const row = rows[0];
        if (row) {
          if (!tradingSymbol && (row.display_symbol || row.trading_symbol || row.tsym)) {
            setTradingSymbol(row.display_symbol ?? row.trading_symbol ?? row.tsym ?? "");
          }
          const normalized = normalizeQuoteRow(row);
          updateQuote(normalized.instrument_token || token, normalized as any);
          if (normalized.trading_symbol) {
            updateQuote(normalized.trading_symbol, normalized as any);
          }
        }
      } else if (quoteRes.status === "rejected") {
        const err = quoteRes.reason;
        console.warn("Quote REST request failed:", err);
      }
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [token, segment, updateQuote]);

  if (loading) return <div className="p-6 text-zinc-400 font-mono">Loading instrument quote...</div>;

  if (error) {
    return (
      <div className="p-6">
        <div className="bg-red-950/50 border border-red-800 rounded-lg p-4 text-red-400 text-sm">
          {error}
        </div>
      </div>
    );
  }

  const isDerivatives =
    segment === "nse_fo" || segment === "bse_fo" || category === "Options" || category === "Futures";

  return (
    <div className="p-6 max-w-2xl">
      <div className="flex justify-between items-start mb-6">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <h1 className="text-2xl text-zinc-100 font-bold tracking-tight">
              {tradingSymbol || token}
            </h1>
            <span className="text-xs px-2 py-0.5 rounded bg-zinc-800 text-zinc-400 uppercase font-mono">
              {segment}
            </span>
            {category && (
              <span className="text-xs px-2 py-0.5 rounded bg-blue-950/80 text-blue-300 font-medium">
                {category}
              </span>
            )}
          </div>
          {companyName && <p className="text-sm text-zinc-400">{companyName}</p>}
          {isDerivatives && lotSize > 1 && (
            <p className="text-xs text-zinc-400 mt-1">
              Lot Size: <strong className="text-zinc-200">{lotSize}</strong> units
            </p>
          )}
        </div>
        <div className="text-right">
          <div className="text-3xl text-zinc-100 font-mono font-semibold">
            {quote?.ltp !== undefined && quote.ltp > 0 ? quote.ltp.toFixed(2) : "--"}
          </div>
          {quote && quote.change !== undefined && (
            <div className={`text-sm font-semibold mt-0.5 ${quote.change >= 0 ? "text-green-500" : "text-red-500"}`}>
              {quote.change >= 0 ? "+" : ""}
              {quote.change.toFixed(2)} ({quote.change >= 0 ? "+" : ""}
              {quote.changePercent?.toFixed(2) ?? "0.00"}%)
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3 mb-6 text-sm">
        <QuoteStat label="Open" value={quote?.open} />
        <QuoteStat label="High" value={quote?.high} />
        <QuoteStat label="Low" value={quote?.low} />
        <QuoteStat label="Volume" value={quote?.volume} isVolume />
        <QuoteStat label="Best Bid" value={quote?.bid} />
        <QuoteStat label="Best Ask" value={quote?.ask} />
      </div>

      <div className="flex gap-4">
        <button
          onClick={() => {
            setOrderSide("B");
            setOrderWindowOpen(true);
          }}
          className="flex-1 py-3 rounded-lg bg-green-600 text-white font-semibold text-base hover:bg-green-500 shadow-lg shadow-green-950/40 transition-all"
        >
          BUY
        </button>
        <button
          onClick={() => {
            setOrderSide("S");
            setOrderWindowOpen(true);
          }}
          className="flex-1 py-3 rounded-lg bg-red-600 text-white font-semibold text-base hover:bg-red-500 shadow-lg shadow-red-950/40 transition-all"
        >
          SELL
        </button>
      </div>

      {orderWindowOpen && (
        <OrderWindow
          symbol={tradingSymbol || token || ""}
          instrumentToken={token ?? ""}
          exchangeSegment={segment ?? ""}
          ltp={quote?.ltp ?? 0}
          lotSize={lotSize}
          category={category}
          initialSide={orderSide}
          onClose={() => setOrderWindowOpen(false)}
        />
      )}
    </div>
  );
}

function QuoteStat({ label, value, isVolume = false }: { label: string; value?: number; isVolume?: boolean }) {
  let displayVal = "--";
  if (value !== undefined && value !== null) {
    displayVal = isVolume ? value.toLocaleString("en-IN") : value.toFixed(2);
  }
  return (
    <div className="bg-panel border border-border rounded-lg px-3 py-2.5">
      <div className="text-zinc-400 text-xs uppercase font-medium">{label}</div>
      <div className="text-zinc-100 font-mono text-sm mt-0.5">{displayVal}</div>
    </div>
  );
}