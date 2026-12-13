import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { getInstrumentInfo } from "../services/api";
import type { StopLossTerms } from "../services/api";
import type { PositionRow } from "../utils/position";

interface Props {
  position: PositionRow;
  current?: PositionRow;
  blocked: boolean;
  submitting: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (terms: StopLossTerms) => void;
}

const inputClass = "block w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 text-zinc-100";

export default function PositionStopLossModal({ position, current, blocked, submitting, error, onClose, onSubmit }: Props) {
  const { exchange_segment, instrument_token } = position;
  const [instrument, setInstrument] = useState<{ category?: string; reported_lot_size?: number }>({});
  const [quantity, setQuantity] = useState(String(Math.abs(position.quantity)));
  const [orderType, setOrderType] = useState<StopLossTerms["order_type"]>("SL");
  const [trigger, setTrigger] = useState("");
  const [limit, setLimit] = useState("");
  const [validation, setValidation] = useState("");
  const sell = position.quantity > 0;
  const available = Math.abs(position.quantity);
  const changed = current?.quantity !== position.quantity;
  const ltp = current?.ltp;
  const lot = instrument.reported_lot_size || 1;
  const marketAvailable = exchange_segment === "nse_cm" ||
    (exchange_segment === "nse_fo" && instrument.category === "Futures");
  useEscapeKey(onClose, !submitting);

  useEffect(() => {
    if (exchange_segment === "nse_cm" || exchange_segment === "bse_cm") return;
    let active = true;
    getInstrumentInfo(exchange_segment, instrument_token)
      .then(({ data }) => { if (active) setInstrument(data); })
      .catch(() => { /* Stop Limit remains available when instrument lookup fails. */ });
    return () => { active = false; };
  }, [exchange_segment, instrument_token]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (changed || blocked || submitting) return;
    const units = Number(quantity);
    const triggerPrice = Number(trigger);
    const limitPrice = Number(limit);
    if (!Number.isInteger(units) || units < 1 || units > available || units % lot) {
      setValidation(lot > 1 ? `Enter a multiple of ${lot} within the open quantity.` : "Enter a whole quantity within the open position.");
      return;
    }
    if (!Number.isFinite(triggerPrice) || triggerPrice <= 0 || (ltp && (sell ? triggerPrice >= ltp : triggerPrice <= ltp))) {
      setValidation(`Enter a positive trigger price ${sell ? "below" : "above"} the latest price.`);
      return;
    }
    if (orderType === "SL" && (!Number.isFinite(limitPrice) || limitPrice <= 0 || (sell ? limitPrice > triggerPrice : limitPrice < triggerPrice))) {
      setValidation(`Enter a positive limit price ${sell ? "at or below" : "at or above"} the trigger price.`);
      return;
    }
    setValidation("");
    onSubmit({ quantity: units, order_type: orderType, trigger_price: triggerPrice, ...(orderType === "SL" && { limit_price: limitPrice }) });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <form role="dialog" aria-modal="true" aria-labelledby="stop-loss-title" onSubmit={submit}
        className="max-h-full w-full max-w-md space-y-3 overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-900 p-5">
        <h3 id="stop-loss-title" className="text-lg text-zinc-100">Place stop-loss for {position.trading_symbol}</h3>
        <p className="text-sm text-zinc-300">
          {sell ? "Sell" : "Buy"} · {available} units open · {position.product} · {exchange_segment} · Day only
        </p>
        <p className="text-sm text-zinc-400">Last traded price {ltp ? `₹${ltp.toFixed(2)}` : "unavailable"}</p>
        <fieldset className="space-y-3" disabled={submitting}>
          <label className="block text-sm text-zinc-300">Order type
            <select className={inputClass} value={orderType} onChange={e => {
              setOrderType(e.target.value === "SL-M" ? "SL-M" : "SL");
              setValidation("");
            }}>
              <option value="SL">Stop Limit</option>
              {marketAvailable && <option value="SL-M">Stop Market</option>}
            </select>
          </label>
          <label className="block text-sm text-zinc-300">Quantity {lot > 1 && `(${lot} units per lot)`}
            <input className={inputClass} required type="number" min={lot} max={available} step={lot}
              value={quantity} onChange={e => { setQuantity(e.target.value); setValidation(""); }} />
          </label>
          <label className="block text-sm text-zinc-300">Trigger price (₹)
            <input className={inputClass} autoFocus required type="number" step="any" min="0" value={trigger}
              onChange={e => { setTrigger(e.target.value); setValidation(""); }} />
          </label>
          {orderType === "SL" && <label className="block text-sm text-zinc-300">Limit price (₹)
            <input className={inputClass} required type="number" step="any" min="0" value={limit}
              onChange={e => { setLimit(e.target.value); setValidation(""); }} />
          </label>}
        </fieldset>
        <p className="text-sm text-zinc-400">{orderType === "SL"
          ? "A Stop Limit can remain unfilled after the trigger is reached."
          : "A Stop Market can fill at a different price from the trigger."}</p>
        {changed && <p role="alert" className="text-sm text-amber-400">Position changed. Reopen the ticket to review the current quantity.</p>}
        {(validation || error) && <p role="alert" className="text-sm text-red-400">{validation || error}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" className="px-3 py-2 text-zinc-300" onClick={onClose} disabled={submitting}>Cancel</button>
          <button className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-40" disabled={changed || blocked || submitting}>
            {submitting ? "Submitting…" : "Confirm stop-loss"}
          </button>
        </div>
      </form>
    </div>
  );
}
