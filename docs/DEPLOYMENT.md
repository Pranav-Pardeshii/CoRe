# Deployment & Environment Configuration Guide

CoRe runs in production across **Vercel** (React 19 SPA) and **AWS** (**Amazon ECS Express Mode (Fargate)** + **Amazon ECR** + **Amazon RDS for MySQL 8.0** + **AWS Secrets Manager**).

---

## Production Topology

| Component | Service | Notes |
|---|---|---|
| Frontend SPA | **Vercel Hobby** | Root directory `frontend/`, Vite preset, `VITE_API_BASE_URL` pointing to ECS Express HTTPS ingress |
| Backend API | **Amazon ECS Express Mode (Fargate)** | Managed HTTPS ingress + ALB + auto-scaling (`ap-south-1`), Docker image from **Amazon ECR**, `--workers 1` |
| Container Registry | **Amazon ECR** | Private `core-backend` repository built from multi-stage [`Dockerfile`](../Dockerfile) |
| Database | **Amazon RDS for MySQL 8.0** | `db.t4g.micro` Single-AZ, `20 GiB` storage, TLS verified via `backend/global-bundle.pem` |
| Secrets | **AWS Secrets Manager** | Stores `CORE_DB_PASS` and `CORE_SECRET_KEY`, injected at task startup via `ecsTaskExecutionRole` |

---

## Environment Variables Reference

Backend configuration is validated by `Settings` in [`backend/app/core/config.py`](../backend/app/core/config.py) from environment variables or `backend/.env` (both `CORE_*` primary names and unprefixed legacy aliases are accepted).

| Variable | Purpose | Default / Required |
|---|---|---|
| `CORE_ENVIRONMENT` | Runtime mode (`development`, `testing`, `production`) | `development` |
| `CORE_LOG_LEVEL` | Application log level | `INFO` |
| `CORE_GCP_PROJECT_ID` | Optional project identifier enabling trace-correlated structured JSON logs | Optional (`None`) |
| `CORE_CORS_ORIGINS` | Allowed frontend origins (`*` rejected in `production`) | `["http://localhost:5173","http://127.0.0.1:5173"]` |
| `CORE_TRUSTED_PROXY_IPS` | Trusted proxy IPs/CIDRs for `X-Forwarded-For` client IP resolution | `[]` |
| `CORE_TRUSTED_PROXY_HOPS` | Trusted proxy hop count from right of `X-Forwarded-For` (set `1` behind ECS ALB) | `0` |
| `CORE_DB_HOST` / `CORE_DB_PORT` | MySQL TCP host and port (required unless `CORE_DB_UNIX_SOCKET` is set) | `None` / `3306` |
| `CORE_DB_UNIX_SOCKET` | Optional MySQL Unix socket path (alternative local/sidecar transport to TCP) | Optional (`None`) |
| `CORE_DB_USER` / `CORE_DB_PASS` / `CORE_DB_NAME` | MySQL credentials and database name | Required |
| `CORE_DB_SSL_CA` | Path to SSL CA certificate for TCP TLS verification (relative to repo root or `backend/`) | Optional (`None`) |
| `CORE_DB_POOL_SIZE` / `CORE_DB_MAX_OVERFLOW` | Per-process SQLAlchemy async pool size and overflow | `2` / `3` |
| `CORE_DB_POOL_TIMEOUT` / `CORE_DB_CONNECT_TIMEOUT` / `CORE_DB_POOL_RECYCLE` | Pool wait, connect timeout, and recycle interval in seconds | `5` / `5` / `1800` |
| `CORE_SECRET_KEY` | JWT `HS256` signing secret (must be >= 32 chars in `production`) | Required |
| `CORE_ACCESS_TOKEN_EXPIRE_MINUTES` | JWT access token lifetime in minutes | `60` |
| `CORE_AUTH_RATE_LIMIT_MAX_REQUESTS` / `CORE_AUTH_RATE_LIMIT_WINDOW_SECONDS` | Per-IP sliding window for `/auth/*` | `20` / `60` |
| `CORE_AUTH_LOGIN_USERNAME_MAX_ATTEMPTS` | Per-username failed-login threshold per window | `10` |
| `CORE_PUBLIC_RATE_LIMIT_MAX_REQUESTS` / `CORE_PUBLIC_RATE_LIMIT_WINDOW_SECONDS` | Per-IP sliding window for `/ping`, `/catalog/filters`, `/recommender/`, `/trends/` | `60` / `60` |
| `CORE_SAVED_LIST_RATE_LIMIT_MAX_REQUESTS` / `CORE_SAVED_LIST_RATE_LIMIT_WINDOW_SECONDS` | Per-user sliding window for `/saved-lists/` endpoints | `60` / `60` |
| `CORE_RECOMMENDER_YEARS` | Explicit JSON list of admission years to query (unset = latest 2 distinct years in DB) | Optional (`None`) |
| `CORE_GROQ_API_KEY` | Optional Groq API key for `POST /ai/parse-query` (unset = deterministic fallback parser) | Optional (`None`) |
| `CORE_GROQ_MODELS` | Ordered JSON list of Groq model IDs for fallback | `["openai/gpt-oss-20b","openai/gpt-oss-120b","qwen/qwen3.8-27b"]` |
| `CORE_GROQ_TIMEOUT_SECONDS` | Per-attempt HTTP timeout for Groq requests | `8.0` |
| `CORE_AI_RATE_LIMIT_MAX_REQUESTS` | Per-IP per-minute (60s) smart search request limit | `8` |
| `CORE_AI_DAILY_IP_MAX_REQUESTS` | Per-IP daily (86400s) smart search request limit | `25` |
| `CORE_AI_CACHE_TTL_SECONDS` | TTL in seconds for cached successful smart search parses | `86400` |
| `CORE_AI_CACHE_MAX_ENTRIES` | Maximum entries in the process-local LRU smart search cache | `1000` |
| `VITE_API_BASE_URL` | Frontend (`frontend/.env`) backend base URL without trailing slash | `http://127.0.0.1:8000` |

Integration test environment variables (used only by `backend/tests/test_mysql_integration.py`): `CORE_TEST_DATABASE_URL`, `CORE_TEST_ALLOW_DESTRUCTIVE`, and optional `CORE_TEST_ALLOWED_HOSTS`.

---

## Automated Backend CI/CD (GitHub Actions → ECR → RDS Migration → ECS Express)

Pushes to `main` touching `backend/**`, `pyproject.toml`, `uv.lock`, `Dockerfile`, `.dockerignore`, or [`.github/workflows/deploy-backend.yml`](../.github/workflows/deploy-backend.yml) run [`.github/workflows/deploy-backend.yml`](../.github/workflows/deploy-backend.yml) automatically (and can also be triggered manually via **workflow_dispatch**):

1. Runs backend `ruff check`, `ruff format --check`, `pyright`, and unit `pytest`.
2. Authenticates to AWS via GitHub OIDC (`AWS_DEPLOY_ROLE_ARN`, locked to `repo:Pranav-Pardeshii/CoRe:ref:refs/heads/main`).
3. Fetches `backend/global-bundle.pem`, builds the `linux/amd64` container, and pushes `$GITHUB_SHA` + `latest` to Amazon ECR (`core-backend`).
4. Runs a one-off Fargate task (`alembic -c backend/alembic.ini upgrade head`) inside the service VPC against RDS so new migrations apply cleanly before traffic shifts.
5. Updates the ECS Express Mode service (`ECS_SERVICE_ARN`) while preserving existing container environment variables and Secrets Manager ARNs, waits for the rollout to become `ACTIVE`, and verifies `/health/ready`.

---

## Local Docker Build & Amazon ECR Push (Manual Fallback)

The [`Dockerfile`](../Dockerfile) is multi-stage (`python:3.12-slim` + `uv`), runs as a non-root user, and listens on `$PORT` (default `8080`). [`.dockerignore`](../.dockerignore) excludes `*.pem` except `!backend/global-bundle.pem` so the public AWS RDS CA bundle is included at `/app/backend/global-bundle.pem`.

```powershell
# 1. Download AWS RDS public CA bundle (gitignored)
Invoke-WebRequest -Uri "https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem" -OutFile "backend/global-bundle.pem"

# 2. Authenticate Docker to Amazon ECR, build, tag, and push
$ACCOUNT_ID = aws sts get-caller-identity --query Account --output text
$REGION = "ap-south-1"
aws ecr get-login-password --region $REGION | docker login --username AWS --password-stdin "$ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com"
docker build -t core-backend .
docker tag core-backend:latest "$ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com/core-backend:latest"
docker push "$ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com/core-backend:latest"
```

On Linux/macOS shells, download `backend/global-bundle.pem` with `curl -fsSL https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem -o backend/global-bundle.pem` and replace PowerShell `$VAR` variables with standard shell syntax.

---

## Amazon RDS (MySQL 8.0) Migrations & ETL

1. Create an RDS MySQL 8.0 instance (`db.t4g.micro`, initial database `core`, port `3306`) and temporarily allow your IP in its VPC security group (`core-rds-sg`) for initial schema setup.
2. Run Alembic migrations and load data from Windows (uses `WindowsSelectorEventLoopPolicy` to work around a Windows `asyncmy` + TLS incompatibility with `ProactorEventLoop`):

```powershell
$env:CORE_DB_HOST = "<your-rds-endpoint>.ap-south-1.rds.amazonaws.com"
$env:CORE_DB_PORT = "3306"
$env:CORE_DB_NAME = "core"
$env:CORE_DB_USER = "admin"
$env:CORE_DB_PASS = '<your-rds-password>'
$env:CORE_DB_SSL_CA = "backend/global-bundle.pem"

uv run python -c "import asyncio; asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy()); from alembic.config import main; main(['-c', 'backend/alembic.ini', 'upgrade', 'head'])"
uv run --group etl python -m etl load --csv-path cutoffs_flat.csv
```

On Linux/macOS, `uv run alembic -c backend/alembic.ini upgrade head` works directly without changing the event loop policy.

### Fresh RDS Initialization Runbook (5 Steps)
1. Provision RDS MySQL 8.0 (`db.t4g.micro`, database `core`, TLS bundle `backend/global-bundle.pem`) and allow temporary setup access in `core-rds-sg`.
2. Export `CORE_DB_HOST`, `CORE_DB_PORT`, `CORE_DB_NAME`, `CORE_DB_USER`, `CORE_DB_PASS`, and `CORE_DB_SSL_CA` (never run `alembic stamp` on an empty DB).
3. Run `uv run alembic -c backend/alembic.ini upgrade head` (creates schema through `0006_branch_cutoff_summary` and backfills summary).
4. Load cutoffs and rebuild summary atomically: `uv run --group etl python -m etl load --csv-path cutoffs_flat.csv` (runs `ANALYZE TABLE` afterward).
5. Smoke-test `/health/live`, `/health/ready`, `/catalog/filters`, and `/recommender/?percentile=95&category=GOPENS&branch=All&division=All`, then remove temporary setup IP rules from `core-rds-sg`.

---

## Amazon ECS Express Mode (Backend) Configuration

1. Store `CORE_DB_PASS` and `CORE_SECRET_KEY` (>= 32 chars) as plaintext secrets in **AWS Secrets Manager**.
2. Create an **ECS Express Mode** service from `<ACCOUNT_ID>.dkr.ecr.ap-south-1.amazonaws.com/core-backend:latest` on port `8080` with health check `/health/live`, in the same VPC as RDS.
3. Attach `secretsmanager:GetSecretValue` (or `SecretsManagerReadWrite`) to `ecsTaskExecutionRole` so ECS can inject the two secrets.
4. Allow port `3306` from the ECS service's security group in RDS `core-rds-sg`.
5. Configure environment variables on the ECS service:
   - `CORE_ENVIRONMENT=production` — disables `/docs` & `/redoc`, enforces `CORE_SECRET_KEY` >= 32 chars, and rejects `*` in `CORE_CORS_ORIGINS`.
   - `CORE_TRUSTED_PROXY_HOPS=1` — resolves client IPs behind the ECS Express ALB (`X-Forwarded-For`).
   - `CORE_CORS_ORIGINS=["https://co-re.vercel.app"]`
   - `CORE_DB_HOST=<your-rds-endpoint>`, `CORE_DB_PORT=3306`, `CORE_DB_NAME=core`, `CORE_DB_USER=admin`, `CORE_DB_SSL_CA=/app/backend/global-bundle.pem`
   - `CORE_DB_PASS` & `CORE_SECRET_KEY` — linked from AWS Secrets Manager ARNs.

Verify live health and DB connectivity via `GET /health/ready`.

---

## Vercel (Frontend) Configuration

- **Root Directory:** `frontend`
- **Framework Preset:** Vite (Build Command `npm run build`, Output Directory `dist`)
- **Environment Variable:** `VITE_API_BASE_URL=https://co-7a506ca6285342239187d145a806f718.ecs.ap-south-1.on.aws` (no trailing slash)

> **Note:** `backend/global-bundle.pem`, `ca.pem`, and `backend/.env` are gitignored and must be supplied in each deployment environment.
