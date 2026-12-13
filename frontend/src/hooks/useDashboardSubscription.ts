import { useEffect } from "react";
import { liveSocket } from "../services/websocket";

interface IndexToken {
  instrument_token: string;
  exchange_segment: string;
}

export function useDashboardSubscription(tokens: IndexToken[]) {
  useEffect(() => {
    if (tokens.length === 0) return;
    liveSocket.subscribe("dashboard", tokens, true);
    return () => liveSocket.unsubscribe("dashboard");
  }, [tokens]);
}