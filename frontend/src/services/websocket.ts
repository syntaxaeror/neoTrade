type Listener = (data: any) => void;
type MessageType = "quote" | "order_update" | "position_update" | "error" | "connection_closed" | "unknown";
interface SubscribeMsg {
  action: "subscribe" | "unsubscribe";
  scope: string;
  tokens?: { instrument_token: string; exchange_segment: string }[];
  is_index?: boolean;
}
class LiveSocket {
  private ws: WebSocket | null = null;
  private listenersByType = new Map<MessageType, Set<Listener>>();
  private subscriptions = new Map<string, SubscribeMsg>();
  private retry: ReturnType<typeof setTimeout> | undefined;
  private stopped = true;

  connect() {
    this.stopped = false;
    if (this.ws && this.ws.readyState < WebSocket.CLOSING) return;
    clearTimeout(this.retry);
    const socket = new WebSocket(import.meta.env.VITE_WS_URL || "ws://localhost:8000/ws");
    this.ws = socket;
    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.subscriptions.forEach((msg) => this.send(msg));
    };
    socket.onmessage = (event) => {
      if (this.ws !== socket) return;
      try {
        const data = JSON.parse(event.data);
        this.listenersByType.get(data?.type ?? "unknown")?.forEach((l) => l(data));
      } catch { /* Ignore invalid frames. */ }
    };
    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.listenersByType.get("connection_closed")?.forEach((l) => l({}));
      if (!this.stopped) this.retry = setTimeout(() => this.connect(), 2000);
    };
  }
  disconnect() {
    this.stopped = true;
    clearTimeout(this.retry);
    const socket = this.ws;
    this.ws = null;
    socket?.close();
    this.subscriptions.clear();
  }
  private send(msg: SubscribeMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }
  subscribe(scope: string, tokens: { instrument_token: string; exchange_segment: string }[], isIndex = false) {
    const msg: SubscribeMsg = { action: "subscribe", scope, tokens, is_index: isIndex };
    this.subscriptions.set(scope, msg);
    this.send(msg);
  }
  unsubscribe(scope: string) {
    this.subscriptions.delete(scope);
    this.send({ action: "unsubscribe", scope });
  }
  on(type: MessageType, listener: Listener) {
    if (!this.listenersByType.has(type)) this.listenersByType.set(type, new Set());
    this.listenersByType.get(type)!.add(listener);
    return () => { this.listenersByType.get(type)?.delete(listener); };
  }
}
export const liveSocket = new LiveSocket();
