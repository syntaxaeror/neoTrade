import json
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from app.websocket.manager import ws_manager
from app.core.session import session_state, COOKIE_NAME
from app.core.config import settings
from app.websocket.subscription_manager import subscription_manager

router = APIRouter()


@router.websocket("/ws")
async def ws_endpoint(websocket: WebSocket):
    if (not session_state.accepts(websocket.cookies.get(COOKIE_NAME))
            or websocket.headers.get("origin") not in settings.CORS_ORIGINS):
        await websocket.close(code=1008)
        return
    client_id = await ws_manager.connect(websocket)
    try:
        while True:
            raw = await websocket.receive_text()
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue

            if not session_state.accepts(websocket.cookies.get(COOKIE_NAME)):
                await websocket.close(code=1008)
                break
            if not isinstance(msg, dict):
                continue
            action = msg.get("action")
            scope_name = msg.get("scope")   # e.g. "instrument", "dashboard", "positions"
            tokens = msg.get("tokens", [])
            is_index = msg.get("is_index", False)

            if not scope_name:
                continue

            # scope is namespaced per client so one tab's instrument view
            # doesn't fight another tab's
            full_scope = f"{scope_name}:{client_id}"

            if action == "subscribe":
                subscription_manager.set_scope(full_scope, tokens, is_index=is_index)
                ws_manager.register_scope(client_id, full_scope)
            elif action == "unsubscribe":
                subscription_manager.clear_scope(full_scope)
                ws_manager.unregister_scope(client_id, full_scope)

    except WebSocketDisconnect:
        pass
    finally:
        ws_manager.disconnect(websocket)