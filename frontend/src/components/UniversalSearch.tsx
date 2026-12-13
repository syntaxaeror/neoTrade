import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { searchInstruments } from "../services/api";
import { SearchResult } from "../types";

export default function UniversalSearch() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Record<string, SearchResult[]>>({});
  const [activeIndex, setActiveIndex] = useState(0);
  const debounceRef = useRef<number | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  const flatResults = Object.values(results).flat();

  useEffect(() => {
    if (!query) {
      setResults({});
      return;
    }
    window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(async () => {
      const { data } = await searchInstruments(query);
      setResults(data);
      setActiveIndex(0);
    }, 120);
  }, [query]);

  const openInstrument = useCallback(
    (r: SearchResult) => {
      navigate(`/instrument/${r.exchange_segment}/${r.instrument_token}`);
      setQuery("");
      setResults({});
    },
    [navigate]
  );

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, flatResults.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && flatResults[activeIndex]) {
      openInstrument(flatResults[activeIndex]);
    } else if (e.key === "Escape") {
      setQuery("");
      setResults({});
      inputRef.current?.blur();
    }
  };

  return (
    <div className="relative w-full max-w-xl">
      <input
        ref={inputRef}
        data-universal-search
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Search RELIANCE, NIFTY 25000 CE, GOLDBEES...  (press / to focus)"
        className="w-full bg-zinc-900 border border-zinc-700 rounded px-3 py-2 text-zinc-100 outline-none focus:border-blue-500"
      />
      {flatResults.length > 0 && (
        <div className="absolute z-10 mt-1 w-full bg-zinc-900 border border-zinc-700 rounded max-h-96 overflow-y-auto">
          {Object.entries(results).map(([category, items]) => (
            <div key={category}>
              <div className="px-3 py-1 text-xs uppercase text-zinc-500">{category}</div>
              {items.map((r) => {
                const flatIdx = flatResults.indexOf(r);
                return (
                  <div
                    key={`${r.exchange_segment}-${r.instrument_token}`}
                    onClick={() => openInstrument(r)}
                    className={`px-3 py-2 cursor-pointer flex justify-between ${
                      flatIdx === activeIndex ? "bg-zinc-800" : "hover:bg-zinc-800"
                    }`}
                  >
                    <span className="text-zinc-100">{r.trading_symbol}</span>
                    <span className="text-zinc-500 text-sm">{r.company_name}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}