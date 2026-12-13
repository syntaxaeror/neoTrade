import { useNavigate } from "react-router-dom";
import { useMarketStore } from "../store/marketStore";

interface Props {
  name: string;
  instrumentToken: string;
  exchangeSegment: string;
}

export default function IndexCard({ name, instrumentToken, exchangeSegment }: Props) {
  const quote = useMarketStore((s) => s.quotes[instrumentToken]);
  const navigate = useNavigate();

  const isUp = (quote?.change ?? 0) >= 0;

  return (
    <button
      onClick={() => navigate(`/instrument/${exchangeSegment}/${instrumentToken}`)}
      className="text-left bg-panel border border-border rounded-lg p-4 hover:border-zinc-600 transition-colors"
    >
      <div className="text-zinc-400 text-sm mb-1">{name}</div>
      <div className="text-2xl font-mono text-zinc-100 mb-1">
        {quote?.ltp !== undefined ? quote.ltp.toFixed(2) : "--"}
      </div>
      {quote ? (
        <div className={`text-sm font-medium ${isUp ? "text-green-500" : "text-red-500"}`}>
          {isUp ? "+" : ""}
          {quote.change.toFixed(2)} ({isUp ? "+" : ""}
          {quote.changePercent.toFixed(2)}%)
        </div>
      ) : (
        <div className="text-sm text-zinc-600">Waiting for feed...</div>
      )}
    </button>
  );
}