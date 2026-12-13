import { useEffect, useState, useCallback } from "react";
import { listOrders, cancelOrder } from "../services/api";
import { liveSocket } from "../services/websocket";
import ModifyOrderModal from "../components/ModifyOrderModal";
import { extractRows } from "../utils/kotakResponse";

interface OrderRow {
  order_id: string;
  trading_symbol: string;
  transaction_type: string;
  quantity: number;
  filled_quantity: number;
  price: number;
  trigger_price: number | null;
  order_type: string;
  product: string;
  validity: string;
  order_status: string;
  rejection_reason?: string;
  order_time?: string;
  amo: string;
}

function normalizeOrder(raw: any): OrderRow {
  const trigger = Number(raw.trgPrc ?? raw.trgprc ?? raw.triggerPrice ?? raw.trigger_price ?? raw.tp);
  return {
    order_id: String(raw.nOrdNo ?? raw.order_id ?? raw.no ?? raw.on ?? ""),
    trading_symbol: String(raw.trdSym ?? raw.trading_symbol ?? raw.tsym ?? ""),
    transaction_type: String(raw.trnsTp ?? raw.transaction_type ?? raw.tt ?? "B").toUpperCase(),
    quantity: Number(raw.qty ?? raw.quantity ?? 0),
    filled_quantity: Number(raw.fldQty ?? raw.filled_quantity ?? 0),
    price: Number(raw.prc ?? raw.price ?? 0),
    trigger_price: Number.isFinite(trigger) && trigger > 0 ? trigger : null,
    order_type: String(raw.prcTp ?? raw.prctyp ?? raw.order_type ?? raw.pt ?? "L").trim().toUpperCase(),
    product: String(raw.prod ?? raw.product ?? raw.pc ?? ""),
    validity: String(raw.validity ?? raw.vldt ?? raw.rt ?? raw.vd ?? "DAY"),
    order_status: String(raw.ordSt ?? raw.status ?? raw.order_status ?? "pending"),
    rejection_reason: raw.rejRsn ?? raw.rej_reason ?? raw.cancel_reason ?? raw.emsg ?? raw.message,
    amo: String(raw.amo ?? "NO"),
    order_time: raw.ordDtTm ?? raw.ordDt ?? raw.ordTime ?? raw.order_date_time,
  };
}

const STATUS_BADGE: Record<string, { label: string; className: string }> = {
  complete: { label: "Complete", className: "bg-green-950 text-green-400 border border-green-800" },
  traded: { label: "Complete", className: "bg-green-950 text-green-400 border border-green-800" },
  open: { label: "Open", className: "bg-blue-950 text-blue-400 border border-blue-800" },
  rejected: { label: "Rejected", className: "bg-red-950 text-red-400 border border-red-800" },
  cancelled: { label: "Cancelled", className: "bg-zinc-800 text-zinc-400 border border-zinc-700" },
  pending: { label: "Pending", className: "bg-amber-950 text-amber-400 border border-amber-800" },
  "trigger pending": { label: "Trigger Pending", className: "bg-purple-950 text-purple-400 border border-purple-800" },
  "validation pending": { label: "Validating", className: "bg-amber-950 text-amber-400 border border-amber-800" },
};

export default function Orders() {
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [modifyTarget, setModifyTarget] = useState<OrderRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const { data } = await listOrders();
      const rawRows = extractRows(data);
      const normalized = rawRows.map(normalizeOrder);
      setOrders(normalized);
      setError("");
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "Failed to load orders");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const unsubscribe = liveSocket.on("order_update", () => {
      refresh();
    });
    return () => {
      unsubscribe();
    };
  }, [refresh]);

  const handleCancel = async (orderId: string, amo: string) => {
    if (!confirm("Are you sure you want to cancel this order?")) return;
    try {
      await cancelOrder(orderId, amo);
      refresh();
    } catch (e: any) {
      alert(e?.response?.data?.detail || "Cancel failed");
    }
  };

  if (loading) return <div className="p-6 text-zinc-400 font-mono">Loading orders...</div>;

  if (error) {
    return (
      <div className="p-6">
        <div className="bg-red-950/50 border border-red-800 rounded-lg p-4 text-red-400 text-sm">
          {error}
        </div>
      </div>
    );
  }

  return (
    <div className="p-6">
      <div className="flex justify-between items-center mb-4">
        <div>
          <h2 className="text-zinc-100 text-xl font-bold">Today's Orders</h2>
          <p className="text-zinc-500 text-xs mt-0.5">Live order book updates in real-time</p>
        </div>
        <button
          onClick={refresh}
          disabled={refreshing}
          className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-medium border border-zinc-700 transition-colors disabled:opacity-50"
        >
          {refreshing ? "Refreshing..." : "↻ Refresh Book"}
        </button>
      </div>

      <div className="bg-panel border border-border rounded-xl overflow-hidden shadow-lg">
        <table className="w-full text-sm text-left">
          <thead className="bg-zinc-900/80 border-b border-border text-zinc-400 text-xs uppercase font-medium">
            <tr>
              <th className="py-3 px-4">Symbol</th>
              <th className="py-3 px-3">Side</th>
              <th className="py-3 px-3">Qty</th>
              <th className="py-3 px-3">Price</th>
              <th className="py-3 px-3">Type</th>
              <th className="py-3 px-3">Product</th>
              <th className="py-3 px-3">Status</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {orders.map((o) => {
              const statusKey = o.order_status.toLowerCase().trim();
              const badge = STATUS_BADGE[statusKey] || {
                label: o.order_status,
                className: "bg-zinc-800 text-zinc-400 border border-zinc-700",
              };
              const isBuy = o.transaction_type === "B";
              const canModifyOrCancel = ["open", "pending", "trigger pending", "validation pending"].includes(statusKey);

              return (
                <tr key={o.order_id || `${o.trading_symbol}-${Math.random()}`} className="hover:bg-zinc-800/30 transition-colors">
                  <td className="py-3 px-4">
                    <div className="font-semibold text-zinc-100">{o.trading_symbol}</div>
                    {o.order_id && <div className="text-xs text-zinc-400 font-mono">Order {o.order_id}</div>}
                    {o.order_time && <div className="text-xs text-zinc-500 font-mono">{o.order_time}</div>}
                  </td>
                  <td className="py-3 px-3">
                    <span
                      className={`text-xs px-2 py-0.5 rounded font-bold ${
                        isBuy ? "bg-green-950 text-green-400 border border-green-800" : "bg-red-950 text-red-400 border border-red-800"
                      }`}
                    >
                      {isBuy ? "BUY" : "SELL"}
                    </span>
                  </td>
                  <td className="py-3 px-3 font-mono text-zinc-300">
                    <span className="text-zinc-100 font-semibold">{o.filled_quantity}</span>
                    <span className="text-zinc-500"> / {o.quantity}</span>
                  </td>
                  <td className="py-3 px-3 font-mono text-zinc-300">
                    {o.order_type === "MKT" || o.order_type === "SL-M" ? "MKT" : `₹${o.price.toFixed(2)}`}
                    {o.trigger_price !== null && <div className="text-xs text-zinc-400">Trigger ₹{o.trigger_price}</div>}
                  </td>
                  <td className="py-3 px-3 text-zinc-400 text-xs uppercase">{o.order_type}</td>
                  <td className="py-3 px-3 text-zinc-400 text-xs font-mono">{o.product}</td>
                  <td className="py-3 px-3">
                    <span className={`text-xs px-2 py-0.5 rounded font-medium inline-block ${badge.className}`}>
                      {badge.label}
                    </span>
                    {o.rejection_reason && (
                      <div className="text-xs text-red-400 mt-1 max-w-xs font-sans leading-tight">
                        Reason: {o.rejection_reason}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right">
                    {canModifyOrCancel ? (
                      <div className="flex gap-2 justify-end">
                        <button
                          onClick={() => setModifyTarget(o)}
                          className="px-2.5 py-1 text-xs rounded bg-blue-950 text-blue-300 border border-blue-800 hover:bg-blue-900 transition-colors"
                        >
                          Modify
                        </button>
                        <button
                          onClick={() => handleCancel(o.order_id, o.amo)}
                          className="px-2.5 py-1 text-xs rounded bg-red-950 text-red-300 border border-red-800 hover:bg-red-900 transition-colors"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-zinc-600">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
            {orders.length === 0 && (
              <tr>
                <td colSpan={8} className="py-10 text-center text-zinc-500">
                  No orders placed today
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {modifyTarget && (
        <ModifyOrderModal
          order={{
            order_id: modifyTarget.order_id,
            trading_symbol: modifyTarget.trading_symbol,
            quantity: modifyTarget.quantity,
            price: modifyTarget.price,
            trigger_price: modifyTarget.trigger_price,
            order_type: modifyTarget.order_type,
            validity: modifyTarget.validity,
          }}
          onClose={() => setModifyTarget(null)}
          onModified={refresh}
        />
      )}
    </div>
  );
}
