import { useEffect } from "react";
import { liveSocket } from "../services/websocket";
import { useAuthStore } from "../store/authStore";
import { useMarketStore } from "../store/marketStore";

export function useLiveSocket() {
  const authenticated = useAuthStore((s) => s.authenticated);
  const updateQuote = useMarketStore((s) => s.updateQuote);

  useEffect(() => {
    if (!authenticated) return;
    liveSocket.connect();
    const unsubscribe = liveSocket.on("quote", (data) => {
      if (data?.instrument_token) {
        updateQuote(data.instrument_token, data);
      }
      if (data?.trading_symbol && data.trading_symbol !== data?.instrument_token) {
        updateQuote(data.trading_symbol, data);
      }
    });
    return () => {
      unsubscribe();
      liveSocket.disconnect();
    };
  }, [updateQuote, authenticated]);
}