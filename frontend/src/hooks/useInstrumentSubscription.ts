import { useEffect } from "react";
import { liveSocket } from "../services/websocket";

export function useInstrumentSubscription(token: string, segment: string) {
  useEffect(() => {
    if (!token || !segment) return;
    liveSocket.subscribe("instrument", [{ instrument_token: token, exchange_segment: segment }]);
    return () => liveSocket.unsubscribe("instrument");
  }, [token, segment]);
}