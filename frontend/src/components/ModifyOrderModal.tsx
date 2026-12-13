import { useState } from "react";
import { modifyOrder } from "../services/api";
import { useEscapeKey } from "../hooks/useEscapeKey";

interface Props {
  order: {
    order_id: string;
    trading_symbol: string;
    quantity: number;
    price: number;
    trigger_price: number | null;
    order_type: string;
    validity: string;
  };
  onClose: () => void;
  onModified: () => void;
}

export default function ModifyOrderModal({ order, onClose, onModified }: Props) {
  const [quantity, setQuantity] = useState(order.quantity);
  const [price, setPrice] = useState(order.price);
  const [triggerPrice, setTriggerPrice] = useState(order.trigger_price ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const isStop = order.order_type === "SL" || order.order_type === "SL-M";
  const market = order.order_type === "MKT" || order.order_type === "SL-M";

  useEscapeKey(onClose, !submitting);
  const submit = async () => {
    if (submitting) return;
    if (isStop && (!Number.isFinite(Number(triggerPrice)) || Number(triggerPrice) <= 0)) {
      setError("Enter a positive trigger price.");
      return;
    }
    if (order.order_type === "SL" && (!Number.isFinite(price) || price <= 0)) {
      setError("Enter a positive limit price.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await modifyOrder(order.order_id, {
        order_id: order.order_id,
        quantity,
        price: market ? 0 : price,
        ...(isStop && { trigger_price: Number(triggerPrice) }),
        order_type: order.order_type,
        validity: order.validity,
      });
      onModified();
      onClose();
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Modify failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
      <div className="bg-panel border border-border rounded p-4 w-80">
        <div className="flex justify-between mb-3">
          <h3 className="text-zinc-100 font-semibold">Modify {order.trading_symbol}</h3>
          <button onClick={onClose} disabled={submitting} className="text-zinc-500">✕</button>
        </div>

        <label htmlFor="modify-quantity" className="text-zinc-500 text-xs">Quantity</label>
        <input
          id="modify-quantity"
          type="number"
          value={quantity}
          onChange={(e) => setQuantity(+e.target.value)}
          readOnly={isStop}
          className="w-full bg-zinc-800 rounded px-2 py-1 mb-2 text-zinc-100"
        />

        {isStop && (
          <>
            <label htmlFor="modify-trigger-price" className="text-zinc-500 text-xs">Trigger price</label>
            <input id="modify-trigger-price" type="number" step="any" value={triggerPrice}
              onChange={e => setTriggerPrice(e.target.value)}
              className="w-full bg-zinc-800 rounded px-2 py-1 mb-2 text-zinc-100" />
          </>
        )}
        {!market && (
          <>
            <label htmlFor="modify-price" className="text-zinc-500 text-xs">{isStop ? "Limit price" : "Price"}</label>
            <input
              id="modify-price"
              type="number"
              step="any"
              value={price}
              onChange={(e) => setPrice(+e.target.value)}
              className="w-full bg-zinc-800 rounded px-2 py-1 mb-2 text-zinc-100"
            />
          </>
        )}

        {error && <p className="text-red-500 text-sm mb-2">{error}</p>}

        <button
          onClick={submit}
          disabled={submitting}
          className="w-full py-2 rounded bg-blue-600 text-white disabled:opacity-50"
        >
          {submitting ? "Modifying..." : "Confirm Modify"}
        </button>
      </div>
    </div>
  );
}
