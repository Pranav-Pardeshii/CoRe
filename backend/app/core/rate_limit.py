import ipaddress
import time
from collections import OrderedDict, deque

from fastapi import Depends, HTTPException, Request, status

from backend.app.core.config import Settings, get_app_settings
from backend.app.core.security import get_current_user_id

_DEFAULT_MAX_TRACKED_KEYS = 10_000


class InMemoryRateLimiter:
    """Process-local sliding-window rate limiter with O(1) LRU eviction.

    Note: In-memory counters are local to a single Python process. Use AWS WAF or a
    shared store for global multi-instance enforcement across scaled ECS tasks.
    """

    def __init__(self, max_keys: int = _DEFAULT_MAX_TRACKED_KEYS) -> None:
        self._max_keys = max_keys
        self._buckets: OrderedDict[str, deque[float]] = OrderedDict()

    def _get_or_create_bucket(self, key: str) -> deque[float]:
        bucket = self._buckets.get(key)
        if bucket is not None:
            self._buckets.move_to_end(key)
            return bucket
        if len(self._buckets) >= self._max_keys:
            self._buckets.popitem(last=False)
        bucket = deque()
        self._buckets[key] = bucket
        return bucket

    def check_and_record(self, key: str, *, max_requests: int, window_seconds: int) -> bool:
        """Check whether *key* is within budget and record the current attempt."""
        now = time.monotonic()
        cutoff = now - window_seconds
        bucket = self._get_or_create_bucket(key)
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        if len(bucket) >= max_requests:
            return False
        bucket.append(now)
        return True

    def is_allowed(self, key: str, *, max_requests: int, window_seconds: int) -> bool:
        """Check whether *key* is currently below *max_requests* without recording."""
        bucket = self._buckets.get(key)
        if bucket is None:
            return True
        now = time.monotonic()
        cutoff = now - window_seconds
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        return len(bucket) < max_requests

    def record(self, key: str, *, window_seconds: int) -> None:
        """Record an event timestamp for *key* (e.g. a failed login attempt)."""
        now = time.monotonic()
        cutoff = now - window_seconds
        bucket = self._get_or_create_bucket(key)
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        bucket.append(now)

    def clear(self, key: str) -> None:
        """Remove tracked state for *key* (e.g. after successful login)."""
        self._buckets.pop(key, None)

    @property
    def tracked_key_count(self) -> int:
        """Expose current bucket count for observability and testing."""
        return len(self._buckets)

    def reset(self) -> None:
        """Clear all recorded buckets (primarily for test isolation)."""
        self._buckets.clear()


_auth_ip_rate_limiter = InMemoryRateLimiter()
_auth_username_rate_limiter = InMemoryRateLimiter()
_public_rate_limiter = InMemoryRateLimiter()
_saved_list_rate_limiter = InMemoryRateLimiter()
_ai_minute_rate_limiter = InMemoryRateLimiter()
_ai_daily_rate_limiter = InMemoryRateLimiter()


def get_auth_ip_rate_limiter() -> InMemoryRateLimiter:
    return _auth_ip_rate_limiter


def get_auth_username_rate_limiter() -> InMemoryRateLimiter:
    return _auth_username_rate_limiter


def get_public_rate_limiter() -> InMemoryRateLimiter:
    return _public_rate_limiter


def get_saved_list_rate_limiter() -> InMemoryRateLimiter:
    return _saved_list_rate_limiter


def get_ai_minute_rate_limiter() -> InMemoryRateLimiter:
    return _ai_minute_rate_limiter


def get_ai_daily_rate_limiter() -> InMemoryRateLimiter:
    return _ai_daily_rate_limiter


def get_auth_rate_limiter() -> InMemoryRateLimiter:
    """Alias for auth IP rate limiter."""
    return _auth_ip_rate_limiter


def reset_all_rate_limiters() -> None:
    """Reset all process-local rate limiters (primarily for test isolation)."""
    _auth_ip_rate_limiter.reset()
    _auth_username_rate_limiter.reset()
    _public_rate_limiter.reset()
    _saved_list_rate_limiter.reset()
    _ai_minute_rate_limiter.reset()
    _ai_daily_rate_limiter.reset()


def _is_ip_trusted(ip_str: str, trusted_entries: list[str]) -> bool:
    if not trusted_entries:
        return False
    if ip_str in trusted_entries:
        return True
    try:
        addr = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    for entry in trusted_entries:
        try:
            network = ipaddress.ip_network(entry, strict=False)
        except ValueError:
            continue
        if addr in network:
            return True
    return False


def extract_client_ip(
    request: Request,
    trusted_proxy_ips: list[str],
    trusted_proxy_hops: int = 0,
) -> str:
    """Resolve client IP safely from trusted proxy IPs/CIDRs or trusted hop count."""
    peer_ip = request.client.host if request.client else "unknown"
    forwarded_for = request.headers.get("X-Forwarded-For", "")
    hops = [hop.strip() for hop in forwarded_for.split(",") if hop.strip()]

    if hops and _is_ip_trusted(peer_ip, trusted_proxy_ips):
        for hop in reversed(hops):
            if not _is_ip_trusted(hop, trusted_proxy_ips):
                return hop
        return hops[-1]

    if hops and trusted_proxy_hops > 0:
        if len(hops) >= trusted_proxy_hops:
            return hops[-trusted_proxy_hops]
        return hops[0]

    return peer_ip


def enforce_auth_rate_limit(
    request: Request,
    settings: Settings = Depends(get_app_settings),
    limiter: InMemoryRateLimiter = Depends(get_auth_ip_rate_limiter),
) -> None:
    """Reject excessive authentication attempts from a single client IP."""
    client_ip = extract_client_ip(
        request,
        settings.TRUSTED_PROXY_IPS,
        settings.TRUSTED_PROXY_HOPS,
    )
    allowed = limiter.check_and_record(
        f"auth:{client_ip}:{request.url.path}",
        max_requests=settings.AUTH_RATE_LIMIT_MAX_REQUESTS,
        window_seconds=settings.AUTH_RATE_LIMIT_WINDOW_SECONDS,
    )
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many authentication attempts. Please try again later.",
        )


def enforce_public_rate_limit(
    request: Request,
    settings: Settings = Depends(get_app_settings),
    limiter: InMemoryRateLimiter = Depends(get_public_rate_limiter),
) -> None:
    """Reject excessive requests to public catalog/recommender/trends endpoints."""
    client_ip = extract_client_ip(
        request,
        settings.TRUSTED_PROXY_IPS,
        settings.TRUSTED_PROXY_HOPS,
    )
    allowed = limiter.check_and_record(
        f"public:{client_ip}:{request.url.path}",
        max_requests=settings.PUBLIC_RATE_LIMIT_MAX_REQUESTS,
        window_seconds=settings.PUBLIC_RATE_LIMIT_WINDOW_SECONDS,
    )
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Rate limit exceeded. Please try again later.",
        )


def enforce_saved_list_rate_limit(
    request: Request,
    user_id: int = Depends(get_current_user_id),
    settings: Settings = Depends(get_app_settings),
    limiter: InMemoryRateLimiter = Depends(get_saved_list_rate_limiter),
) -> None:
    """Reject excessive saved-list mutations/reads for a single authenticated user."""
    allowed = limiter.check_and_record(
        f"saved_list:{user_id}:{request.method}",
        max_requests=settings.SAVED_LIST_RATE_LIMIT_MAX_REQUESTS,
        window_seconds=settings.SAVED_LIST_RATE_LIMIT_WINDOW_SECONDS,
    )
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many saved-list requests. Please slow down and try again.",
        )


_AI_MINUTE_WINDOW_SECONDS = 60
_AI_DAILY_WINDOW_SECONDS = 86_400


async def enforce_ai_rate_limit(
    request: Request,
    settings: Settings = Depends(get_app_settings),
    minute_limiter: InMemoryRateLimiter = Depends(get_ai_minute_rate_limiter),
    daily_limiter: InMemoryRateLimiter = Depends(get_ai_daily_rate_limiter),
) -> None:
    """Enforce both per-minute (60s) and daily (86400s) per-IP limits on smart search."""
    client_ip = extract_client_ip(
        request,
        settings.TRUSTED_PROXY_IPS,
        settings.TRUSTED_PROXY_HOPS,
    )
    minute_key = f"ai_min:{client_ip}"
    daily_key = f"ai_day:{client_ip}"

    if not minute_limiter.is_allowed(
        minute_key,
        max_requests=settings.AI_RATE_LIMIT_MAX_REQUESTS,
        window_seconds=_AI_MINUTE_WINDOW_SECONDS,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many smart searches in a short time. Please wait a minute and try again.",
        )
    if not daily_limiter.is_allowed(
        daily_key,
        max_requests=settings.AI_DAILY_IP_MAX_REQUESTS,
        window_seconds=_AI_DAILY_WINDOW_SECONDS,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                "Daily smart search limit reached. Please use the filters below or try tomorrow."
            ),
        )

    minute_limiter.record(minute_key, window_seconds=_AI_MINUTE_WINDOW_SECONDS)
    daily_limiter.record(daily_key, window_seconds=_AI_DAILY_WINDOW_SECONDS)
