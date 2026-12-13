import logging
from app.services.kotak_client import kotak_client

logger = logging.getLogger("subscriptions")


def _key(token: str, segment: str) -> str:
    return f"{segment}:{token}"


def _unkey(key: str) -> dict:
    segment, token = key.split(":", 1)
    return {"instrument_token": token, "exchange_segment": segment}


class SubscriptionManager:
    """
    Tracks WHO wants WHAT, and only talks to the Kotak socket on net changes.

    - scope: a named interest group, e.g. "dashboard", "positions",
             or "instrument:<client_id>" for a single browser tab's open page.
    - Each token is refcounted globally across all scopes. A token is only
      subscribed when its refcount goes 0 -> 1, and unsubscribed when it
      goes 1 -> 0.
    """

    def __init__(self):
        self.scope_tokens: dict[str, set[str]] = {}      # scope -> set of "segment:token"
        self.global_refcount: dict[str, int] = {}         # "segment:token" -> count
        self.index_keys: set[str] = set()                 # keys that must use isIndex=True

    def set_scope(self, scope: str, tokens: list[dict], is_index: bool = False):
        """Replace a scope's full token set in one call; diffs and applies only the delta."""
        new_keys = {_key(t["instrument_token"], t["exchange_segment"]) for t in tokens}
        old_keys = self.scope_tokens.get(scope, set())

        added = new_keys - old_keys
        removed = old_keys - new_keys
        self.scope_tokens[scope] = new_keys

        self._apply_added(added, is_index)
        self._apply_removed(removed)

    def clear_scope(self, scope: str):
        """Drop a scope entirely — e.g. browser tab closed a chart or disconnected."""
        old_keys = self.scope_tokens.pop(scope, set())
        self._apply_removed(old_keys)

    def _apply_added(self, keys: set[str], is_index: bool):
        to_subscribe = []
        for k in keys:
            self.global_refcount[k] = self.global_refcount.get(k, 0) + 1
            if self.global_refcount[k] == 1:
                to_subscribe.append(k)
                if is_index:
                    self.index_keys.add(k)

        if not to_subscribe:
            return

        index_batch = [_unkey(k) for k in to_subscribe if k in self.index_keys]
        normal_batch = [_unkey(k) for k in to_subscribe if k not in self.index_keys]

        if index_batch:
            kotak_client.subscribe(index_batch, is_index=True)
            logger.info("Subscribed (index): %s", index_batch)
        if normal_batch:
            kotak_client.subscribe(normal_batch, is_index=False)
            logger.info("Subscribed: %s", normal_batch)

    def reset(self):
        self.scope_tokens.clear()
        self.global_refcount.clear()
        self.index_keys.clear()

    def _apply_removed(self, keys: set[str]):
        to_unsubscribe = []
        for k in keys:
            if k not in self.global_refcount:
                continue
            self.global_refcount[k] -= 1
            if self.global_refcount[k] <= 0:
                to_unsubscribe.append(k)
                del self.global_refcount[k]

        if not to_unsubscribe:
            return

        index_batch = [_unkey(k) for k in to_unsubscribe if k in self.index_keys]
        normal_batch = [_unkey(k) for k in to_unsubscribe if k not in self.index_keys]

        for k in to_unsubscribe:
            self.index_keys.discard(k)

        if index_batch:
            kotak_client.unsubscribe(index_batch, is_index=True)
            logger.info("Unsubscribed (index): %s", index_batch)
        if normal_batch:
            kotak_client.unsubscribe(normal_batch, is_index=False)
            logger.info("Unsubscribed: %s", normal_batch)

    def active_tokens(self) -> list[str]:
        return list(self.global_refcount.keys())


subscription_manager = SubscriptionManager()