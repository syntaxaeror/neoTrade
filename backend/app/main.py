import asyncio
import logging
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import settings
from app.core.session import session_state, COOKIE_NAME
from app.websocket.manager import ws_manager
from app.websocket.router import router as ws_router
from app.api import auth, dashboard, search, quote, orders, positions, trades, option_chain
from contextlib import asynccontextmanager

logger = logging.getLogger("app")

@asynccontextmanager
async def lifespan(app: FastAPI):
    ws_manager.bind_loop(asyncio.get_running_loop())
    yield

app = FastAPI(title="Neo Terminal API", lifespan=lifespan)

@app.middleware("http")
async def authorize_browser(request: Request, call_next):
    path = request.url.path
    if path.startswith("/api") and request.method != "OPTIONS":
        origin = request.headers.get("origin")
        if request.method not in ("GET", "HEAD") and origin and origin not in settings.CORS_ORIGINS:
            return JSONResponse(status_code=403, content={"detail": "Origin not allowed"})
        if path not in ("/api/login", "/api/session") and not session_state.accepts(request.cookies.get(COOKIE_NAME)):
            return JSONResponse(status_code=401, content={"detail": "Please log in again"})
    return await call_next(request)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Without this, an unhandled exception bypasses CORSMiddleware entirely and
# the browser blocks the response — looks like a network error client-side
# even when the server actually completed the work (e.g. logged in to Kotak
# successfully before failing on a later step in the same request).
@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled exception on %s %s", request.method, request.url.path)
    return JSONResponse(status_code=500, content={"detail": "An internal error occurred"})

app.include_router(auth.router)
app.include_router(dashboard.router)
app.include_router(search.router)
app.include_router(quote.router)
app.include_router(orders.router)
app.include_router(positions.router)
app.include_router(trades.router)
app.include_router(option_chain.router)
app.include_router(ws_router)

