export interface PositionRow {
  trading_symbol: string;
  quantity: number;
  average_price: number | null;
  pnl: number | null;
  calculation_error?: string;
  exchange_segment: string;
  ltp: number | null;
  product: string;
  instrument_token: string;
  price_factor: number;
}

const finite = (value: unknown): number | null => {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};
export const positionKey = (p: PositionRow) => `${p.exchange_segment}:${p.instrument_token}:${p.product}`;

export function normalizePosition(raw: any): PositionRow {
  const ltp = finite(raw.ltp);
  const factor = (key: string) => finite(raw[key]) || 1;
  return {
    trading_symbol: raw.trading_symbol ?? raw.trdSym ?? raw.tsym ?? "",
    quantity: Number(raw.netQty ?? raw.quantity ?? (Number(raw.flBuyQty ?? 0) + Number(raw.cfBuyQty ?? 0) - Number(raw.flSellQty ?? 0) - Number(raw.cfSellQty ?? 0))),
    average_price: finite(raw.averagePrice ?? raw.average_price),
    pnl: finite(raw.positionPnl),
    calculation_error: raw.pnlCalculationError,
    exchange_segment: raw.exchange_segment ?? raw.exSeg ?? "",
    ltp: ltp !== null && ltp > 0 ? ltp : null,
    product: raw.product ?? raw.prod ?? "",
    instrument_token: String(raw.instrument_token ?? raw.tok ?? ""),
    price_factor: factor("multiplier") * factor("genNum") / factor("genDen") * factor("prcNum") / factor("prcDen"),
  };
}

export function markPosition(p: PositionRow, price: unknown): PositionRow {
  const ltp = finite(price);
  if (ltp === null || ltp <= 0) return p;
  // Preserve the broker's realized P/L and cost basis, including partial exits.
  const pnl = p.pnl !== null && p.ltp !== null
    ? p.pnl + (ltp - p.ltp) * p.quantity * p.price_factor : null;
  return { ...p, ltp, pnl };
}
