import asyncio
import logging
import re
import time
import uuid
from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.api.v1.router import api_router
from backend.app.core.config import Settings, get_settings
from backend.app.core.exceptions import register_exception_handlers
from backend.app.core.logging import (
    configure_logging,
    reset_request_id,
    reset_trace_id,
    set_request_id,
    set_trace_id,
)
from backend.app.core.rate_limit import enforce_public_rate_limit
from backend.app.infrastructure.database.session import DatabaseManager, get_db_session
from backend.app.modules.ai_search.service import AiSearchService

logger = logging.getLogger(__name__)

_REQUEST_ID_RE = re.compile(r"\A[A-Za-z0-9._-]{1,64}\Z")
_NO_STORE_PREFIXES = ("/auth", "/saved-lists", "/ai")
_READINESS_CACHE_TTL_SECONDS = 2.0


def _sanitize_request_id(raw_value: str | None) -> str:
    if raw_value and _REQUEST_ID_RE.fullmatch(raw_value):
        return raw_value
    return uuid.uuid4().hex


def _extract_aws_trace_id(header_value: str | None) -> str:
    """Extract the Root trace ID from an AWS ALB X-Amzn-Trace-Id header."""
    if not header_value:
        return ""
    for segment in header_value.split(";"):
        key, sep, value = segment.strip().partition("=")
        if sep and key.strip().lower() == "root":
            candidate = value.strip()
            if _REQUEST_ID_RE.fullmatch(candidate):
                return candidate
    raw_candidate = header_value.strip()
    if _REQUEST_ID_RE.fullmatch(raw_candidate):
        return raw_candidate
    return ""


def _extract_trace_id(header_value: str | None) -> str:
    if not header_value:
        return ""
    trace_part = header_value.split("/", 1)[0].strip()
    if _REQUEST_ID_RE.fullmatch(trace_part):
        return trace_part
    return ""


def _resolve_trace_id(amzn_header: str | None, cloud_trace_header: str | None) -> str:
    """Prefer AWS ALB X-Amzn-Trace-Id when valid, falling back to X-Cloud-Trace-Context."""
    aws_trace = _extract_aws_trace_id(amzn_header)
    if aws_trace:
        return aws_trace
    return _extract_trace_id(cloud_trace_header)


def create_app(
    *,
    settings: Settings | None = None,
    database_url_override: str | None = None,
) -> FastAPI:
    """Create and configure the FastAPI application with lifespan-managed async DB."""
    resolved_settings = settings or get_settings()
    configure_logging(
        resolved_settings.LOG_LEVEL,
        gcp_project_id=resolved_settings.GCP_PROJECT_ID,
    )

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncGenerator[None]:
        db_manager = DatabaseManager()
        db_manager.init(resolved_settings, url_override=database_url_override)
        ai_search_service = AiSearchService()
        application.state.settings = resolved_settings
        application.state.db_manager = db_manager
        application.state.ai_search_service = ai_search_service
        try:
            yield
        finally:
            await ai_search_service.aclose()
            await db_manager.dispose()

    docs_enabled = resolved_settings.ENVIRONMENT != "production"
    application = FastAPI(
        title="CoRe - MHT-CET College Predictor",
        debug=False,
        docs_url="/docs" if docs_enabled else None,
        redoc_url="/redoc" if docs_enabled else None,
        lifespan=lifespan,
    )
    application.state.settings = resolved_settings

    application.add_middleware(
        CORSMiddleware,
        allow_origins=resolved_settings.CORS_ORIGINS,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
    )

    @application.middleware("http")
    async def request_context_and_security_headers(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        request_id = _sanitize_request_id(request.headers.get("X-Request-ID"))
        trace_id = _resolve_trace_id(
            request.headers.get("X-Amzn-Trace-Id"),
            request.headers.get("X-Cloud-Trace-Context"),
        )
        req_token = set_request_id(request_id)
        trace_token = set_trace_id(trace_id)
        started_at = time.monotonic()
        try:
            try:
                response = await call_next(request)
            except Exception as exc:
                logger.exception(
                    "Unhandled error type=%s request_id=%s",
                    exc.__class__.__name__,
                    request_id,
                )
                response = JSONResponse(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    content={"detail": "Internal server error."},
                )

            response.headers["X-Request-ID"] = request_id
            response.headers["X-Content-Type-Options"] = "nosniff"
            response.headers["X-Frame-Options"] = "DENY"
            response.headers["Referrer-Policy"] = "no-referrer"
            if request.url.path.startswith(_NO_STORE_PREFIXES):
                response.headers["Cache-Control"] = "no-store"

            duration_ms = round((time.monotonic() - started_at) * 1000, 2)
            logger.info(
                "method=%s path=%s status=%s duration_ms=%s",
                request.method,
                request.url.path,
                response.status_code,
                duration_ms,
            )
            return response
        finally:
            reset_trace_id(trace_token)
            reset_request_id(req_token)

    register_exception_handlers(application)
    application.include_router(api_router)

    @application.get("/")
    async def home() -> dict[str, str]:
        return {"message": "MHT-CET College Predictor"}

    @application.api_route(
        "/ping",
        methods=["GET", "HEAD"],
        dependencies=[Depends(enforce_public_rate_limit)],
    )
    async def ping(session: AsyncSession = Depends(get_db_session)) -> dict[str, str]:
        await session.execute(text("SELECT 1"))
        return {"status": "ok"}

    @application.get("/health/live")
    async def liveness() -> dict[str, str]:
        return {"status": "alive"}

    readiness_lock = asyncio.Lock()
    readiness_cache: dict[str, float | bool] = {"checked_at": 0.0, "is_ready": False}

    @application.get("/health/ready")
    async def readiness(session: AsyncSession = Depends(get_db_session)) -> Response:
        now = time.monotonic()
        checked_at = float(readiness_cache["checked_at"])
        if checked_at > 0.0 and (now - checked_at) < _READINESS_CACHE_TTL_SECONDS:
            is_ready = bool(readiness_cache["is_ready"])
        else:
            async with readiness_lock:
                now = time.monotonic()
                checked_at = float(readiness_cache["checked_at"])
                if checked_at > 0.0 and (now - checked_at) < _READINESS_CACHE_TTL_SECONDS:
                    is_ready = bool(readiness_cache["is_ready"])
                else:
                    try:
                        await session.execute(text("SELECT 1"))
                        is_ready = True
                    except SQLAlchemyError:
                        is_ready = False
                    readiness_cache["checked_at"] = time.monotonic()
                    readiness_cache["is_ready"] = is_ready

        if not is_ready:
            return JSONResponse(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                content={"status": "unavailable"},
            )
        return JSONResponse(status_code=status.HTTP_200_OK, content={"status": "ready"})

    return application
