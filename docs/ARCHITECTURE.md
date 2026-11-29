# Architecture

## Backend Structure (`backend/app/`)

CoRe follows a feature-first modular monolith:

```text
backend/app/
├── api/v1/router.py             # Aggregates feature routers
├── core/
│   ├── config.py                # pydantic-settings (CORE_*), DB transport, SSL, CORS, pool sizing
│   ├── logging.py               # Structured JSON formatter with validated X-Request-ID & trace
│   ├── rate_limit.py            # O(1) LRU sliding-window limiter with CIDR + proxy-hop IP extraction
│   ├── security.py              # Argon2id hashing (pwdlib), HS256 JWT (PyJWT) with iss/aud/iat/type
│   └── exceptions.py            # AppError hierarchy (409 ConflictError) & sanitized 500 handlers
├── infrastructure/database/
│   ├── base.py                  # Shared DeclarativeBase with constraint naming convention
│   ├── session.py               # DatabaseManager (lifespan engine) & get_db_session
│   └── model_registry.py        # Imports all ORM models for Alembic metadata
├── modules/
│   ├── auth/                    # User model, register/login router, service, repo
│   ├── catalog/                 # College, Branch, AdmissionCutoff models, /catalog/filters router & repo
│   ├── recommendations/         # Dynamic-year eligibility query, windowed pagination, service, router
│   ├── trends/                  # Historical cutoff trend query (with level), service, router
│   └── saved_lists/             # SavedListItem model, parent-locked CRUD, bulk CASE reorder
└── main.py                      # create_app() factory + lifespan + security headers + health endpoints
```

`backend/main.py` exports `create_app` for `uvicorn backend.main:create_app --factory` (without creating an app at module import time).

## Layer Responsibilities

- **Routers**: HTTP request parsing, `Depends(...)` injection (`get_app_settings`, `get_db_session`), cache headers, response model serialization.
- **Schemas**: Pydantic v2 validation and response contracts.
- **Services**: Business rules and transaction boundaries (`await session.commit()` / `await session.rollback()`).
- **Repositories**: Explicit SQLAlchemy 2.x queries. Repositories never commit transactions.
- **Infrastructure**: Single `AsyncEngine` per process, initialized in FastAPI `lifespan` and disposed on shutdown. Each request receives its own `AsyncSession`.

## Production Deployment Architecture (AWS & Vercel)

- **Frontend Hosting**: **Vercel** (`frontend/` React 19 + Vite SPA) communicating over HTTPS to ECS Express Mode ingress.
- **Backend Hosting**: **Amazon ECS Express Mode (Fargate)** (`--workers 1`, `CORE_TRUSTED_PROXY_HOPS=1`, `CORE_DB_POOL_SIZE=2`, `CORE_DB_MAX_OVERFLOW=3`), pulling container images from **Amazon ECR**.
- **Database**: **Amazon RDS for MySQL 8.0** (`db.t4g.micro`, Single-AZ, `20 GiB` storage, `mysql+asyncmy://` over TCP with TLS verified via `backend/global-bundle.pem`).
- **Pool Sizing Math**: A `db.t4g.micro` instance (1 GiB RAM) defaults to roughly ~60–66 `max_connections` in MySQL 8.0. With `CORE_DB_POOL_SIZE=2` and `CORE_DB_MAX_OVERFLOW=3`, each ECS task opens at most 5 connections, allowing up to 8–10 scaled tasks (40–50 connections) while leaving safe headroom for Alembic migrations, ETL jobs, and RDS management connections.
- **Secrets**: **AWS Secrets Manager** (`CORE_SECRET_KEY`, `CORE_DB_PASS`) injected into the ECS task definition via `ecsTaskExecutionRole`.
- **CI/CD**: GitHub Actions (`.github/workflows/ci.yml`: Python lint/unit, MySQL 8.0 integration, Docker build, frontend typecheck/lint/test/build).
- **Edge Rate Limiting**: Because `InMemoryRateLimiter` is process-local, global rate limiting across scaled ECS Fargate tasks should be enforced at the Application Load Balancer / **AWS WAF**.
