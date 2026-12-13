import { useState, useEffect, useRef } from "react";
import { placeOrder, getMargin } from "../services/api";
import { OrderPayload, MarginEstimate } from "../types";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { useOrderSideShortcut } from "../hooks/useOrderSideShortcut";

interface Props {
  symbol: string;
  instrumentToken: string;
  exchangeSegment: string;
  ltp: number;
  lotSize?: number;
  category?: string;
  initialSide?: "B" | "S";
  onClose: () => void;
  onOrderPlaced?: () => void;
}

export default function OrderWindow({
  symbol,
  instrumentToken,
  exchangeSegment,
  ltp,
  lotSize = 1,
  category = "Equity",
  initialSide = "B",
  onClose,
  onOrderPlaced,
}: Props) {
  const isDerivatives =
    exchangeSegment === "nse_fo" ||
    exchangeSegment === "bse_fo" ||
    exchangeSegment === "mcx_fo" ||
    category === "Options" ||
    category === "Futures";

  const effectiveLotSize = Math.max(1, lotSize);

  const [side, setSide] = useState<"B" | "S">(initialSide);
  const [orderType, setOrderType] = useState<OrderPayload["order_type"]>("MKT");
  const [product, setProduct] = useState<OrderPayload["product"]>(isDerivatives ? "NRML" : "MIS");
  const [lots, setLots] = useState(1);
  const [customQty, setCustomQty] = useState(effectiveLotSize);
  const [price, setPrice] = useState(ltp > 0 ? ltp : 0);
  const [triggerPrice, setTriggerPrice] = useState(0);
  const [validity, setValidity] = useState<"DAY" | "IOC">("DAY");
  const [isAmo, setIsAmo] = useState(false);

  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [unknownOrder, setUnknownOrder] = useState(() => sessionStorage.getItem("unknownOrder"));

  const [margin, setMargin] = useState<MarginEstimate | null>(null);
  const [marginLoading, setMarginLoading] = useState(false);
  const [marginError, setMarginError] = useState("");
  const debounceRef = useRef<number>(0);

  // Sync initial price if ltp updates from 0
  useEffect(() => {
    if (price === 0 && ltp > 0) {
      setPrice(ltp);
    }
  }, [ltp, price]);

  useEscapeKey(() => (confirming ? setConfirming(false) : onClose()));
  useOrderSideShortcut(setSide, !confirming);

  const finalQuantity = isDerivatives ? lots * effectiveLotSize : customQty;
  const estimatedValue = finalQuantity * (orderType === "MKT" ? (ltp > 0 ? ltp : price) : price);

  const availableProducts: OrderPayload["product"][] = isDerivatives
    ? ["NRML", "MIS"]
    : ["MIS", "CNC", "NRML"];

  // Debounced margin estimate
  useEffect(() => {
    if (!instrumentToken || finalQuantity <= 0) {
      setMargin(null);
      return;
    }
    window.clearTimeout(debounceRef.current);
    setMarginLoading(true);
    setMarginError("");
    debounceRef.current = window.setTimeout(async () => {
      try {
        const { data } = await getMargin({
          instrument_token: instrumentToken,
          exchange_segment: exchangeSegment,
          transaction_type: side,
          product,
          order_type: orderType,
          quantity: finalQuantity,
          price: orderType === "MKT" ? ltp : price,
        });
        setMargin(data);
      } catch (e: any) {
        setMarginError(e?.response?.data?.detail || "Could not fetch margin");
        setMargin(null);
      } finally {
        setMarginLoading(false);
      }
    }, 300);

    return () => window.clearTimeout(debounceRef.current);
  }, [instrumentToken, exchangeSegment, side, product, orderType, finalQuantity, price, ltp]);

  const submit = async () => {
    if (submitting || sessionStorage.getItem("unknownOrder")) return;
    setSubmitting(true);
    setSubmitError("");
    try {
      if (!symbol) {
        throw new Error("Trading symbol is missing for this instrument.");
      }
      if (finalQuantity <= 0) {
        throw new Error("Quantity must be greater than zero.");
      }
      if (orderType === "L" && price <= 0) {
        throw new Error("Limit price must be greater than zero.");
      }
      if ((orderType === "SL" || orderType === "SL-M") && triggerPrice <= 0) {
        throw new Error("Trigger price must be specified for Stop Loss orders.");
      }

      sessionStorage.setItem("unknownOrder", "An order may have reached Kotak. Check the broker order book before submitting again.");
      await placeOrder({
        trading_symbol: symbol,
        exchange_segment: exchangeSegment,
        transaction_type: side,
        product,
        order_type: orderType,
        quantity: finalQuantity,
        price: orderType === "MKT" ? 0 : price,
        trigger_price: orderType === "SL" || orderType === "SL-M" ? triggerPrice : 0,
        validity,
        amo: isAmo ? "YES" : "NO",
      });

      sessionStorage.removeItem("unknownOrder");
      if (onOrderPlaced) onOrderPlaced();
      onClose();
    } catch (err: any) {
      if (err?.isAxiosError && (!err.response || err.response.status >= 500 || err.response.status === 408)) {
        setUnknownOrder(sessionStorage.getItem("unknownOrder"));
      } else {
        sessionStorage.removeItem("unknownOrder");
      }
      setSubmitError(err?.response?.data?.detail || err?.message || "Order placement failed.");
      setConfirming(false);
    } finally {
      setSubmitting(false);
    }
  };

  const marginBlocked =
    margin?.marginRequired ?? margin?.blockedAmount ?? margin?.margin ?? null;

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-zinc-900 border border-zinc-700 rounded-xl p-5 w-full max-w-md shadow-2xl">
        <div className="flex justify-between items-start mb-4">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-zinc-100 font-semibold text-lg">{symbol}</h3>
              <span className="text-xs px-2 py-0.5 rounded bg-zinc-800 text-zinc-400 uppercase font-mono">
                {exchangeSegment}
              </span>
            </div>
            {isDerivatives && effectiveLotSize > 1 && (
              <span className="text-xs text-blue-400 font-medium">1 Lot = {effectiveLotSize} Qty</span>
            )}
          </div>
          <button
            onClick={onClose}
            className="text-zinc-400 hover:text-zinc-100 text-lg w-8 h-8 rounded-lg hover:bg-zinc-800 flex items-center justify-center transition-colors"
          >
            ✕
          </button>
        </div>

        {unknownOrder && <div className="text-amber-300 text-sm mb-4">{unknownOrder}
          <button className="block underline mt-2" onClick={() => {
            if (window.confirm("Have you checked the broker order book and confirmed the previous submission outcome?")) {
              sessionStorage.removeItem("unknownOrder"); setUnknownOrder(null);
            }
          }}>I have checked the broker order book</button>
        </div>}
        {submitError && (
          <div className="bg-red-950/80 border border-red-800 text-red-300 rounded-lg p-3 text-sm mb-4">
            <span className="font-semibold block mb-0.5">Order Failed</span>
            {submitError}
          </div>
        )}

        {/* Buy / Sell side switcher */}
        <div className="grid grid-cols-2 gap-2 mb-4">
          <button
            type="button"
            onClick={() => setSide("B")}
            className={`py-2.5 rounded-lg font-semibold text-sm transition-colors ${
              side === "B"
                ? "bg-green-600 text-white shadow-lg shadow-green-950/50"
                : "bg-zinc-800 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            BUY <span className="text-xs opacity-60 ml-1">←</span>
          </button>
          <button
            type="button"
            onClick={() => setSide("S")}
            className={`py-2.5 rounded-lg font-semibold text-sm transition-colors ${
              side === "S"
                ? "bg-red-600 text-white shadow-lg shadow-red-950/50"
                : "bg-zinc-800 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            SELL <span className="text-xs opacity-60 ml-1">→</span>
          </button>
        </div>

        {/* Quantity / Lots selector */}
        <div className="mb-4">
          <div className="flex justify-between items-center mb-1">
            <label className="text-zinc-400 text-xs font-medium">
              {isDerivatives ? "Quantity (Lots)" : "Quantity"}
            </label>
            <span className="text-xs text-zinc-400 font-mono">
              Total: <strong className="text-zinc-200">{finalQuantity}</strong> units
            </span>
          </div>

          {isDerivatives ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setLots((l) => Math.max(1, l - 1))}
                className="bg-zinc-800 hover:bg-zinc-700 text-zinc-200 px-3 py-2 rounded-lg font-bold"
              >
                -1 Lot
              </button>
              <input
                type="number"
                min={1}
                value={lots}
                onChange={(e) => setLots(Math.max(1, parseInt(e.target.value) || 1))}
                className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-center text-zinc-100 font-mono font-semibold outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={() => setLots((l) => l + 1)}
                className="bg-zinc-800 hover:bg-zinc-700 text-zinc-200 px-3 py-2 rounded-lg font-bold"
              >
                +1 Lot
              </button>
            </div>
          ) : (
            <input
              type="number"
              min={1}
              value={customQty}
              onChange={(e) => setCustomQty(Math.max(1, parseInt(e.target.value) || 1))}
              className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-zinc-100 font-mono font-semibold outline-none focus:border-blue-500"
            />
          )}
        </div>

        {/* Order Type Buttons */}
        <div className="mb-3">
          <label className="text-zinc-400 text-xs font-medium block mb-1">Order Type</label>
          <div className="grid grid-cols-4 gap-2">
            {(["MKT", "L", "SL", "SL-M"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setOrderType(t)}
                className={`py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  orderType === t
                    ? "bg-blue-600 text-white"
                    : "bg-zinc-800 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        {/* Limit / Trigger Prices */}
        {(orderType === "L" || orderType === "SL") && (
          <div className="mb-3">
            <label className="text-zinc-400 text-xs font-medium block mb-1">Limit Price</label>
            <input
              type="number"
              step="0.05"
              value={price}
              onChange={(e) => setPrice(parseFloat(e.target.value) || 0)}
              className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-zinc-100 font-mono outline-none focus:border-blue-500"
            />
          </div>
        )}

        {(orderType === "SL" || orderType === "SL-M") && (
          <div className="mb-3">
            <label className="text-zinc-400 text-xs font-medium block mb-1">Trigger Price</label>
            <input
              type="number"
              step="0.05"
              value={triggerPrice}
              onChange={(e) => setTriggerPrice(parseFloat(e.target.value) || 0)}
              className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-zinc-100 font-mono outline-none focus:border-blue-500"
            />
          </div>
        )}

        {/* Product Type Buttons */}
        <div className="mb-4">
          <label className="text-zinc-400 text-xs font-medium block mb-1">Product</label>
          <div className="flex gap-2">
            {availableProducts.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setProduct(p)}
                className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  product === p
                    ? "bg-blue-600 text-white"
                    : "bg-zinc-800 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        {/* Summary Card */}
        <div className="bg-zinc-800/60 border border-zinc-700/50 rounded-lg p-3 mb-4 text-xs space-y-1.5">
          <div className="flex justify-between text-zinc-400">
            <span>Approx. Order Value</span>
            <span className="text-zinc-200 font-mono font-medium">₹{estimatedValue.toFixed(2)}</span>
          </div>
          <div className="flex justify-between text-zinc-400">
            <span>Margin Required</span>
            <span className="text-zinc-200 font-mono font-medium">
              {marginLoading
                ? "calculating..."
                : marginBlocked !== null
                ? `₹${Number(marginBlocked).toFixed(2)}`
                : "--"}
            </span>
          </div>
          {marginError && <div className="text-amber-400 text-xs">{marginError}</div>}
        </div>

        {/* Confirmation & Submit */}
        {!confirming ? (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className={`w-full py-3 rounded-lg font-semibold text-white transition-all shadow-lg ${
              side === "B"
                ? "bg-green-600 hover:bg-green-500 shadow-green-950/50"
                : "bg-red-600 hover:bg-red-500 shadow-red-950/50"
            }`}
          >
            {side === "B" ? "BUY" : "SELL"} {symbol}
          </button>
        ) : (
          <div className="bg-zinc-800/80 border border-zinc-700 rounded-lg p-3">
            <div className="text-zinc-200 text-xs mb-3 leading-relaxed">
              Are you sure you want to <strong>{side === "B" ? "BUY" : "SELL"}</strong>{" "}
              <strong className="text-white">{finalQuantity} units</strong> of{" "}
              <strong className="text-white">{symbol}</strong> @{" "}
              <strong>{orderType === "MKT" ? "MARKET" : `₹${price}`}</strong> ({product})?
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={submit}
                disabled={submitting || !!unknownOrder}
                className="flex-1 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold text-sm disabled:opacity-50"
              >
                {submitting ? "Placing Order..." : "Confirm"}
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                disabled={submitting || !!unknownOrder}
                className="flex-1 py-2 rounded-lg bg-zinc-700 hover:bg-zinc-600 text-zinc-200 text-sm"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}