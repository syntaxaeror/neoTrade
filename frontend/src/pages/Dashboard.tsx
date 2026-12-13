import { useEffect, useState } from "react";
import { getDashboard, getDashboardTokens } from "../services/api";
import { useDashboardSubscription } from "../hooks/useDashboardSubscription";
import { useMarketStore } from "../store/marketStore";
import IndexCard from "../components/IndexCard";
import { normalizeQuoteRow } from "../utils/normalizeQuote";

interface IndexMeta {
  instrument_token: string;
  exchange_segment: string;
  name: string;
}

export default function Dashboard() {
  const [indices, setIndices] = useState<IndexMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const updateQuote = useMarketStore((s) => s.updateQuote);

  useDashboardSubscription(
    indices.map((i) => ({ instrument_token: i.instrument_token, exchange_segment: i.exchange_segment }))
  );

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const { data: tokenList } = await getDashboardTokens();
        if (cancelled) return;
        setIndices(tokenList);

        const { data } = await getDashboard();
        if (cancelled) return;

        // response shape isn't guaranteed — defend against it not being an array
        const rows = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];

        rows.forEach((row: any) => {
            const normalized = normalizeQuoteRow(row);
            if (!normalized.instrument_token) return;
            updateQuote(normalized.instrument_token, normalized as any);
        });
      } catch (e: any) {
        if (!cancelled) {
          setError(e?.response?.data?.detail || e?.message || "Failed to load dashboard");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [updateQuote]);

  if (loading) {
    return <div className="p-6 text-zinc-500">Loading indices...</div>;
  }

  if (error) {
    return (
      <div className="p-6">
        <div className="bg-red-950/50 border border-red-800 rounded p-4 text-red-400 text-sm">
          {error}
        </div>
      </div>
    );
  }

  return (
    <div className="p-6">
      <h1 className="text-zinc-100 text-lg font-semibold mb-4">Market Overview</h1>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {indices.map((idx) => (
          <IndexCard
            key={idx.instrument_token}
            name={idx.name}
            instrumentToken={idx.instrument_token}
            exchangeSegment={idx.exchange_segment}
          />
        ))}
      </div>
    </div>
  );
}