from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.config import Settings, get_app_settings
from backend.app.core.rate_limit import enforce_ai_rate_limit
from backend.app.infrastructure.database.session import get_db_session
from backend.app.modules.ai_search.schemas import AiParseQueryRequest, AiParseQueryResponse
from backend.app.modules.ai_search.service import AiSearchService

router = APIRouter(prefix="/ai", tags=["AI Search"])
_fallback_service = AiSearchService()


def get_ai_search_service(request: Request) -> AiSearchService:
    """Return the lifespan-managed AiSearchService bound to app state."""
    service = getattr(request.app.state, "ai_search_service", None)
    if isinstance(service, AiSearchService):
        return service
    return _fallback_service


@router.post(
    "/parse-query",
    response_model=AiParseQueryResponse,
    dependencies=[Depends(enforce_ai_rate_limit)],
)
async def parse_natural_language_query(
    payload: AiParseQueryRequest,
    response: Response,
    session: AsyncSession = Depends(get_db_session),
    settings: Settings = Depends(get_app_settings),
    service: AiSearchService = Depends(get_ai_search_service),
) -> AiParseQueryResponse:
    response.headers["Cache-Control"] = "no-store"
    return await service.parse_query(session, payload.query, settings=settings)
