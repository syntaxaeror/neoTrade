import secrets
import time
from datetime import datetime, timezone

COOKIE_NAME = "neo_session"

class SessionState:
    def __init__(self):
        self.clear()

    def mark_authenticated(self, ucc: str):
        self.authenticated = True
        self.ucc = ucc
        self.logged_in_at = datetime.now(timezone.utc)
        self.token = secrets.token_urlsafe(32)
        self.expires_at = time.monotonic() + 12 * 3600

    def accepts(self, token: str | None) -> bool:
        return bool(self.authenticated and token and self.token
                    and time.monotonic() < self.expires_at
                    and secrets.compare_digest(token, self.token))

    def clear(self):
        self.authenticated = False
        self.ucc = None
        self.logged_in_at = None
        self.token = None
        self.expires_at = 0

session_state = SessionState()
