export function normalizeQuoteRow(row: any): { instrument_token: string; [key: string]: any } {
  if (!row || typeof row !== "object") {
    return { instrument_token: "", ltp: 0, change: 0, changePercent: 0, open: 0, high: 0, low: 0, bid: 0, ask: 0, volume: 0 };
  }

  const ohlc = row.ohlc ?? {};
  const depth = row.depth ?? {};
  const bestBid = row.bid ?? row.bp ?? depth.buy?.[0]?.price;
  const bestAsk = row.ask ?? row.sp ?? depth.sell?.[0]?.price;

  const ltpVal = row.ltp ?? row.last_price ?? row.last_traded_price ?? row.lp ?? row.lastTradedPrice ?? 0;
  const changeVal = row.change ?? row.net_change ?? row.cng ?? row.netChange ?? 0;
  const changePercentVal = row.per_change ?? row.net_change_percent ?? row.changePercent ?? row.cngp ?? row.pChange ?? 0;

  const tokenVal = String(row.exchange_token ?? row.instrument_token ?? row.tk ?? row.name ?? "");
  const tradingSymVal = String(row.trading_symbol ?? row.display_symbol ?? row.tsym ?? row.name ?? tokenVal);

  return {
    instrument_token: tokenVal,
    trading_symbol: tradingSymVal,
    ltp: Number(ltpVal || 0),
    change: Number(changeVal || 0),
    changePercent: Number(changePercentVal || 0),
    open: Number(row.open ?? ohlc.open ?? row.op ?? 0),
    high: Number(row.high ?? ohlc.high ?? row.h ?? 0),
    low: Number(row.low ?? ohlc.low ?? row.l ?? 0),
    bid: Number(bestBid || 0),
    ask: Number(bestAsk || 0),
    volume: Number(row.volume ?? row.last_volume ?? row.volume_traded_today ?? row.v ?? 0),
  };
}