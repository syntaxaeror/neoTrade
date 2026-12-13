import axios from "axios";

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:8000/api",
  timeout: 35000,
  withCredentials: true,
});

export const login = (totp: string) => api.post("/login", { totp });
export const getSession = () => api.get("/session");
export const getDashboard = () => api.get("/dashboard");
export const searchInstruments = (q: string) => api.get("/search", { params: { q } });
export const placeOrder = (payload: object) => api.post("/orders", payload);
export const modifyOrder = (orderId: string, payload: object) => api.put(`/orders/${orderId}`, payload);
export const cancelOrder = (orderId: string, amo = "NO") => api.delete(`/orders/${orderId}`, { params: { amo } });
export const listOrders = () => api.get("/orders");
export const listPositions = () => api.get("/positions");
type PositionOrderRequest = { instrument_token: string; exchange_segment: string; product: string; expected_quantity: number; request_id: string };
export type StopLossTerms = {
  quantity: number;
  order_type: "SL" | "SL-M";
  trigger_price: number;
  limit_price?: number;
};
export const squareOffPosition = (payload: PositionOrderRequest) =>
  api.post("/positions/square-off", payload);
export const placePositionStopLoss = (payload: PositionOrderRequest & StopLossTerms) =>
  api.post("/positions/stop-loss", payload);
export const listTrades = () => api.get("/trades");
export const logout = () => api.post("/logout");
export const getDashboardTokens = () => api.get("/dashboard/tokens");
export const getMargin = (payload: object) => api.post("/orders/margin", payload);
export const getQuote = (instrument_token: string, exchange_segment: string) =>
  api.get("/quote", { params: { instrument_token, exchange_segment } });
export const getInstrumentInfo = (exchange_segment: string, instrument_token: string) =>
  api.get("/search/instrument", { params: { exchange_segment, instrument_token } });
export const getOptionChain = (underlying: "NIFTY" | "SENSEX", expiry: string, count: number, signal?: AbortSignal) =>
  api.get<import("../types").OptionChainData>("/option-chain", { params: { underlying, expiry: expiry || undefined, count }, signal });
