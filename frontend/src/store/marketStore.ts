import { create } from "zustand";
import { Quote } from "../types";

interface MarketState {
  quotes: Record<string, Quote>;
  updateQuote: (token: string, quote: Partial<Quote>) => void;
}

export const useMarketStore = create<MarketState>((set) => ({
  quotes: {},
  updateQuote: (token, quote) =>
    set((state) => ({
      quotes: { ...state.quotes, [token]: { ...state.quotes[token], ...quote } as Quote },
    })),
}));