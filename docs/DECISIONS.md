# Architecture Decision Records (Summary)

1. **Async SQLAlchemy 2.x + `asyncmy` for FastAPI**:
   - Uses lifespan-managed `AsyncEngine` and per-request `AsyncSession`.
   - Keeps `mysql-connector-python` exclusively for the synchronous batch ETL package (`python -m etl`, in the `etl` dependency group).
2. **Feature-First Modular Monolith**:
   - Separates HTTP routers, Pydantic v2 schemas, service-level transaction boundaries, and SQLAlchemy repositories without over-engineering microservices.
3. **Argon2id (`pwdlib`) & PyJWT Auth**:
   - Uses `pwdlib[argon2]` (Argon2id) via `asyncio.to_thread` and `PyJWT[crypto]` (`HS256`, configurable expiry, `iat`/`iss`/`aud`/`type` claims).
   - Eliminates username enumeration with uniform `401` responses and precomputed dummy-hash verification, and enforces `>= 32`-char `CORE_SECRET_KEY` in production.
4. **Exact Decimal Precision & Dynamic Catalog**:
   - Stores `admission_cutoffs.percentile` as `DECIMAL(10, 7)` (`Numeric(10, 7)`) to avoid 32-bit float precision drift.
   - Queries `/recommender/` against the latest 2 distinct years present in MySQL (or `CORE_RECOMMENDER_YEARS`) and serves dynamic filter options via `GET /catalog/filters`.
5. **Fail-Closed Test Safety**:
   - Integration tests read `CORE_TEST_DATABASE_URL` and fail closed unless the scheme is `mysql+asyncmy`, the host is loopback (or explicitly in `CORE_TEST_ALLOWED_HOSTS`), the database name is `core_test` or ends with `_test`, and `CORE_TEST_ALLOW_DESTRUCTIVE=1` is set.
6. **Bounded Rate Limiting & ALB Proxy Extraction**:
   - `InMemoryRateLimiter` uses an `OrderedDict` with O(1) LRU eviction, `CORE_TRUSTED_PROXY_IPS` (CIDR-aware), and `CORE_TRUSTED_PROXY_HOPS` (set to `1` behind the ECS Express ALB). Global multi-task limits should be enforced at AWS WAF / ALB.
7. **AWS & Vercel Production Target & Fresh Database Strategy**:
   - Production target is **Amazon RDS for MySQL 8.0** (`db.t4g.micro`, TLS via `backend/global-bundle.pem`), **Amazon ECS Express Mode (Fargate)** (`--workers 1`, `pool_size=2`, `max_overflow=3`), **Amazon ECR**, **AWS Secrets Manager**, **Vercel** (React 19 SPA), and **GitHub Actions**.
   - Starting fresh on RDS: `alembic upgrade head` creates the schema from scratch (never `alembic stamp`), and `uv run python -m etl run` populates `colleges`, `branches`, and `admission_cutoffs`.
8. **Local-First Shortlist (`localStorage`) + Optional Account Sync**:
   - Unauthenticated visitors save, reorder, export CSV, and print their CAP Option Form immediately in `localStorage` (`core_local_shortlist_v1`) with negative monotonic client IDs and an in-memory fallback for blocked storage.
   - Signing in switches to `/saved-lists/` (returning `college_code` and `branch_code`) without silently mixing or leaking account items into `localStorage`; if a local draft exists, users can trigger an idempotent, priority-ordered import that skips duplicates (`409`-safe) and respects the 100-item account cap.
9. **Zero-Dependency SVG Charting & Multi-Attribute Institute Classification**:
   - Replaced deprecated `recharts` (`v2.15.4`, 38 npm packages) with an accessible, zero-dependency SVG `<CutoffLineChart />` (`CutoffLineChart.tsx`) supporting distinct colors, dash patterns, geometric markers (`circle`, `square`, `diamond`), keyboard focus, and pointer tooltips—reducing the gzipped production JS bundle by `48.7%` before feature additions (`46.0%` net reduction in the final Phase 2B bundle).
   - `GET /recommender/` `institute_type` uses overlapping attribute tags (`Government`, `Autonomous`, `University`, `Minority`, `Private / Unaided`) rather than artificially exclusive buckets because individual institutions frequently hold multiple attributes (e.g., *Government Autonomous* or *Un-Aided Autonomous Religious Minority*). Together these tags cover 100% of the `386` catalog colleges.
