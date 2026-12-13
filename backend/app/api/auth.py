import logging
import threading
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field
from app.core.config import settings
from app.services.kotak_client import kotak_client
from app.services.scrip_master import scrip_index
from app.core.session import session_state, COOKIE_NAME

logger = logging.getLogger("auth")
router = APIRouter(prefix="/api", tags=["auth"])


class LoginRequest(BaseModel):
    totp: str = Field(pattern=r"^\d{6}$")


def _warm_up_after_login():
    """Runs off the request thread so /login can return immediately."""
    try:
        scrip_index.build()
    except Exception:
        logger.exception("Failed to build scrip index after login")
    try:
        kotak_client.subscribe_order_feed()
    except Exception:
        logger.exception("Failed to subscribe to order feed after login")


@router.post("/login")
def login(req: LoginRequest, response: Response):
    try:
        kotak_client.login_totp(req.totp)
    except Exception as e:
        raise HTTPException(status_code=401, detail=str(e))

    # Auth succeeded — return to the client now. Search index and order-feed
    # subscription happen in the background so the client isn't stuck
    # waiting on scrip-master downloads (multiple segments, can take 10s+).
    threading.Thread(target=_warm_up_after_login, daemon=True).start()

    response.set_cookie(COOKIE_NAME, session_state.token, httponly=True, samesite="strict", max_age=43200, secure=settings.SESSION_COOKIE_SECURE)
    return {"status": "ok", "authenticated": True}


@router.get("/session")
def get_session(request: Request):
    return {
        "authenticated": session_state.accepts(request.cookies.get(COOKIE_NAME)),
        "ucc": session_state.ucc if session_state.accepts(request.cookies.get(COOKIE_NAME)) else None,
        "search_ready": not scrip_index.df.empty,
    }


@router.post("/logout")
def logout(response: Response):
    response.delete_cookie(COOKIE_NAME)
    kotak_client.logout()
    return {"status": "ok"}