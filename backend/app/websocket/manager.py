import asyncio
import json
import uuid
from fastapi import WebSocket
from app.core.session import session_state, COOKIE_NAME


class WSManager:
    def __init__(self):
        self.clients: dict[WebSocket, str] = {}   # ws -> client_id
        self.client_scopes: dict[str, set[str]] = {}  # client_id -> scopes it registered
        self._loop: asyncio.AbstractEventLoop | None = None

    def bind_loop(self, loop: asyncio.AbstractEventLoop):
        self._loop = loop

    async def connect(self, ws: WebSocket) -> str:
        await ws.accept()
        client_id = str(uuid.uuid4())
        self.clients[ws] = client_id
        self.client_scopes[client_id] = set()
        return client_id

    def register_scope(self, client_id: str, scope: str):
        self.client_scopes.setdefault(client_id, set()).add(scope)

    def unregister_scope(self, client_id: str, scope: str):
        self.client_scopes.get(client_id, set()).discard(scope)

    def disconnect(self, ws: WebSocket):
        client_id = self.clients.pop(ws, None)
        if client_id:
            from app.websocket.subscription_manager import subscription_manager
            for scope in self.client_scopes.pop(client_id, set()):
                subscription_manager.clear_scope(scope)

    async def broadcast(self, payload):
        message = json.dumps(payload) if not isinstance(payload, str) else payload
        dead = []
        for client in list(self.clients.keys()):
            try:
                if not session_state.accepts(client.cookies.get(COOKIE_NAME)):
                    await client.close(code=1008)
                    dead.append(client)
                    continue
                await client.send_text(message)
            except Exception:
                dead.append(client)
        for d in dead:
            self.disconnect(d)

    def broadcast_sync(self, payload):
        # Called from Kotak SDK's callback thread, not the asyncio loop
        if self._loop:
            asyncio.run_coroutine_threadsafe(self.broadcast(payload), self._loop)


ws_manager = WSManager()