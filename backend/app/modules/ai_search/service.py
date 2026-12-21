import logging
import time
from collections import OrderedDict

from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.config import Settings
from backend.app.modules.ai_search.groq_client import GroqClient
from backend.app.modules.ai_search.resolver import basic_parse_query, resolve_extraction
from backend.app.modules.ai_search.schemas import AiParseQueryResponse
from backend.app.modules.catalog.repository import CatalogRepository

logger = logging.getLogger(__name__)


def normalize_cache_key(query: str) -> str:
    """Normalize whitespace and case for process-local AI parse caching."""
    return " ".join(query.lower().split())


class AiSearchCache:
    """Bounded process-local LRU TTL cache storing successful AI parse results only."""

    def __init__(self, *, max_entries: int = 1000) -> None:
        self._max_entries = max(1, max_entries)
        self._entries: OrderedDict[str, tuple[float, AiParseQueryResponse]] = OrderedDict()

    def get(self, key: str, *, ttl_seconds: int) -> AiParseQueryResponse | None:
        if ttl_seconds <= 0:
            return None
        record = self._entries.get(key)
        if record is None:
            return None
        stored_at, response = record
        if (time.monotonic() - stored_at) >= ttl_seconds:
            self._entries.pop(key, None)
            return None
        self._entries.move_to_end(key)
        return response.model_copy(deep=True, update={"source": "cache"})

    def set(
        self,
        key: str,
        response: AiParseQueryResponse,
        *,
        max_entries: int | None = None,
        ttl_seconds: int = 86400,
    ) -> None:
        if ttl_seconds <= 0 or response.source != "ai":
            return
        cap = max(1, max_entries if max_entries is not None else self._max_entries)
        if key in self._entries:
            self._entries.move_to_end(key)
        self._entries[key] = (time.monotonic(), response.model_copy(deep=True))
        while len(self._entries) > cap:
            self._entries.popitem(last=False)

    def clear(self) -> None:
        self._entries.clear()

    def __len__(self) -> int:
        return len(self._entries)


_default_ai_cache = AiSearchCache()


def clear_ai_search_cache() -> None:
    """Clear the default process-local AI parse cache (primarily for test isolation)."""
    _default_ai_cache.clear()


class AiSearchService:
    """Orchestrates cache lookup, Groq structured extraction, catalog grounding, and fallback."""

    def __init__(
        self,
        *,
        catalog_repository: CatalogRepository | None = None,
        groq_client: GroqClient | None = None,
        cache: AiSearchCache | None = None,
    ) -> None:
        self._catalog_repository = catalog_repository or CatalogRepository()
        self._groq_client = groq_client or GroqClient()
        self._cache = cache if cache is not None else _default_ai_cache

    async def aclose(self) -> None:
        await self._groq_client.aclose()

    async def parse_query(
        self,
        session: AsyncSession,
        query: str,
        *,
        settings: Settings,
    ) -> AiParseQueryResponse:
        started_at = time.monotonic()
        catalog = await self._catalog_repository.get_filter_options(
            session,
            years=settings.RECOMMENDER_YEARS,
        )
        cache_key = normalize_cache_key(query)
        cached = self._cache.get(cache_key, ttl_seconds=settings.AI_CACHE_TTL_SECONDS)
        if cached is not None:
            latency_ms = round((time.monotonic() - started_at) * 1000, 2)
            logger.info(
                "ai_parse source=cache cache_hit=true latency_ms=%s "
                "query_len=%s clarification_count=%s",
                latency_ms,
                len(query),
                len(cached.clarifications),
            )
            return cached

        if settings.GROQ_API_KEY:
            extraction, _model_used, _groq_ms = await self._groq_client.extract_filters(
                query,
                settings=settings,
            )
            if extraction is not None:
                parsed, clarifications, matched_fields = resolve_extraction(
                    extraction,
                    catalog,
                    query_text=query,
                )
                ai_response = AiParseQueryResponse(
                    parsed=parsed,
                    clarifications=clarifications,
                    source="ai",
                    raw_matched_fields=matched_fields,
                )
                self._cache.set(
                    cache_key,
                    ai_response,
                    max_entries=settings.AI_CACHE_MAX_ENTRIES,
                    ttl_seconds=settings.AI_CACHE_TTL_SECONDS,
                )
                latency_ms = round((time.monotonic() - started_at) * 1000, 2)
                logger.info(
                    "ai_parse source=ai cache_hit=false latency_ms=%s "
                    "query_len=%s clarification_count=%s",
                    latency_ms,
                    len(query),
                    len(ai_response.clarifications),
                )
                return ai_response

        basic_response = basic_parse_query(query, catalog)
        latency_ms = round((time.monotonic() - started_at) * 1000, 2)
        logger.info(
            "ai_parse source=basic cache_hit=false latency_ms=%s "
            "query_len=%s clarification_count=%s",
            latency_ms,
            len(query),
            len(basic_response.clarifications),
        )
        return basic_response
