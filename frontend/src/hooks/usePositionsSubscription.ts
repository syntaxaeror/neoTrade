import { useEffect } from "react";
import { liveSocket } from "../services/websocket";
export function usePositionsSubscription(positions: {instrument_token: string; exchange_segment: string}[]) {
  const signature = JSON.stringify(positions.map(p => ({instrument_token: p.instrument_token, exchange_segment: p.exchange_segment})).filter(p => p.instrument_token && p.exchange_segment));
  useEffect(() => {
    liveSocket.subscribe("positions", JSON.parse(signature));
    return () => liveSocket.unsubscribe("positions");
  }, [signature]);
}
