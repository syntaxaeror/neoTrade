export interface SearchResult {
  trading_symbol: string;
  company_name: string;
  exchange_segment: string;
  instrument_token: string;
  category: "Equity" | "Futures" | "Options" | "ETF" | "Index";
  lot_size?: number;
  option_type?: string;
  strike_price?: string;
  expiry?: string;
}

export interface Quote {
  instrument_token: string;
  trading_symbol?: string;
  ltp: number;
  change: number;
  changePercent: number;
  open: number;
  high: number;
  low: number;
  bid: number;
  ask: number;
  volume: number;
}

export interface OrderPayload {
  trading_symbol: string;
  exchange_segment: string;
  transaction_type: "B" | "S";
  product: "MIS" | "CNC" | "NRML" | "MTF";
  order_type: "MKT" | "L" | "SL" | "SL-M";
  quantity: number;
  price?: number;
  trigger_price?: number;
  validity?: "DAY" | "IOC";
  amo?: "NO" | "YES";
  disclosed_quantity?: number;
}

export interface Position {
  symbol: string;
  quantity: number;
  averagePrice: number;
  ltp: number;
  pnl: number;
}

export interface MarginEstimate {
  marginRequired?: number;
  blockedAmount?: number;
  spanMargin?: number;
  exposureMargin?: number;
  [key: string]: any; // response shape varies by segment; keep it open-ended
}
export interface OptionContract {
  trading_symbol: string;
  instrument_token: string;
  exchange_segment: string;
  lot_size: number | null;
  option_type: "CE" | "PE";
  strike: number;
  expiry: string;
  ltp: number | null;
  open_interest: number | null;
  oi_change: number | null;
  volume: number | null;
  moneyness: string | null;
  tradable: boolean;
}
export interface OptionChainData {
  underlying: "NIFTY" | "SENSEX";
  expiry: string | null;
  expiries: string[];
  lot_size: number | null;
  rows: {strike: number; call: OptionContract | null; put: OptionContract | null; atm: boolean}[];
}
