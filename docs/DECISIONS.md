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
   - `GET /recommender/` `institute_type` uses overlapping attribute tags (`Government`, `Autonomous`, `University`, `Minority`, `Un-Aided`) rather than artificially exclusive buckets because individual institutions frequently hold multiple attributes (e.g., *Government Autonomous* or *Un-Aided Autonomous Religious Minority*). Together these tags cover 100% of the catalog colleges.
10. **Pre-Aggregated `branch_cutoff_summary` Over Redis or a Materialized Cube**:
    - Migration `0006_branch_cutoff_summary` maintains a MySQL summary table keyed by `(admission_stage, admission_year, category, level, branch_code)` (`197,286` rows from `377,999` raw cutoff rows in the `2022–2026` dataset) and backfills it automatically during online upgrades and rebuilds it transactionally inside `etl/load.py`.
    - Avoids adding Redis infrastructure, cross-service cache invalidation, or memory bloat on `db.t4g.micro` while cutting Q1 (`GOPENS`) p50 from `57.26 ms` to `17.24 ms` and Q2 (`All`) p50 from `1,316.72 ms` to `584.40 ms`.
    - Raw `admission_cutoffs` indexes remain intact because `/trends/` still queries per-round history.
11. **Preserving `levels: list[str]` Per `branch_code` Instead of Splitting Rows**:
    - `/recommender/` keeps exactly one row per `branch_code` so React keys, comparison selection, and `saved_list_items` remain unambiguous, while returning `levels: list[str]` via `GROUP_CONCAT(DISTINCT level ORDER BY level)` and offering an explicit `level` filter (`SL`, `HU_HU`, `HU_OHU`, `OHU_HU`, `OHU_OHU`, or `All`).
    - When `level=All` mixes multiple seat pools on one branch, the UI displays a plain-English `Mixed levels: ...` badge instead of silently conflating incompatible quotas.
12. **Latest `(year, round)` Deterministic Metadata Tie-Break & Verified `"5G"` Branch**:
    - `etl/load.py` (`prepare_records()`) resolves college and branch metadata from the latest `(admission_year, cap_round)` row rather than first-row-wins, updating 324 college statuses (89 newly reflecting `Autonomous`) in the `2022–2026` CSV. Conflicting statuses within the same latest `(year, round)` (e.g., `02508` in `2026 R4`) log a deduplicated warning and break ties deterministically: prefer `"Autonomous"`, then lexicographical order.
    - Branch `"5G"` (`0211293210` at Shreeyash College of Engineering and Technology, Aurangabad; 112 rows across `2023–2025`) was verified directly in `PDFs/2025_CAP1.pdf` (`'0211293210 - 5G'`) as a real MHT-CET branch name rather than an ETL parse bug, so `HIDDEN_BRANCHES` was removed from the frontend.
13. **Single-Turn Structured Extraction Over RAG or Agent SDKs (`ai_search/`)**:
    - Natural-language search (`POST /ai/parse-query`) uses direct `httpx` calls to Groq's OpenAI-compatible Chat Completions endpoint without adding `groq`, `openai`, or `langchain` SDK dependencies—keeping the production image minimal and avoiding hidden retry loops or abstraction bloat.
    - Cutoff percentiles and rankings are **never** answered via RAG/LLM memory: the model only extracts candidate filter terms under a compact `<= 750`-token prompt, `resolver.py` deterministically grounds every category/branch/division/level/institute type against the cached `/catalog/filters` allowlist (dropping unknown values with plain-English clarifications), and the existing deterministic SQL `GET /recommender/` query computes eligibility (`IN (...)` for multi-category and multi-branch searches). When `CORE_GROQ_API_KEY` is unset or all models fail/rate-limit, a deterministic rule-based parser shares the same resolver so search never fails with a 500.
