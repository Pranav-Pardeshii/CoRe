# CoRe — MHT-CET College Analytics & CAP Option Form Platform

CoRe turns multi-hundred-page Maharashtra MHT-CET engineering cutoff PDFs into a fast college eligibility explorer, multi-round trend analyzer, and zero-login-wall CAP Option Form planner.

**[Live Demo](https://co-re.vercel.app)** · **[API Health](https://co-7a506ca6285342239187d145a806f718.ecs.ap-south-1.on.aws/health/ready)** · **[Benchmarks](docs/BENCHMARKS.md)** · **[Deployment Guide](docs/DEPLOYMENT.md)**

[![CI](https://github.com/Pranav-Pardeshii/CoRe/actions/workflows/ci.yml/badge.svg)](https://github.com/Pranav-Pardeshii/CoRe/actions/workflows/ci.yml)
![Python 3.12](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-Async-009688?logo=fastapi&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=181A22)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)
![MySQL 8.0](https://img.shields.io/badge/MySQL-8.0-4479A1?logo=mysql&logoColor=white)
![AWS](https://img.shields.io/badge/AWS-ECS%20%26%20RDS-FF9900?logo=amazonaws&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)

![CoRe interactive walkthrough](docs/assets/demo.gif)

---

## Why CoRe Exists

- **Official CAP PDFs are hard to scan under deadline pressure:** MHT-CET Centralized Admission Process (CAP) reports span hundreds of pages, 95 seat category codes (`GOPENS`, `LOBCH`, `DEFRNT1S`), multiple seat-allocation levels, and multi-round closing percentiles.
- **Zero-login-wall eligibility lookup:** Students enter their exact MHT-CET percentile, choose a decoded plain-English seat category, and immediately see eligible colleges ranked from highest recent cutoff downward.
- **Calm historical context:** Multi-year round-by-round charts separate State Level (`SL`) and Home University (`HU_HU`, `HU_OHU`, `OHU_HU`, `OHU_OHU`) seats so incompatible cutoffs are never mixed into one misleading line.
- **Instant CAP Option Form builder:** Visitors save up to 100 choices on-device immediately without registering, reorder with drag-and-drop or step buttons, export CSVs with 10-digit DTE Choice Codes, print A4 sheets, and optionally sign in to sync across devices.

---

## Project Snapshot (Verified)

| Local Dataset (`cutoffs_flat.csv`, `2022–2026`) | Active Stage I Scope (`2025–2026`) | Automated Checks | Production Hosting |
|---|---|---|---|
| **377,999** raw cutoff rows | **96** categories (`99` all-years) | CI badge above (`ruff`, `pyright`, `pytest`, `vitest`) | **Vercel** (React 19 SPA) |
| **197,286** `branch_cutoff_summary` rows | **113** branches (`126` all-years) | MySQL 8.0 migration & integration suite | **Amazon ECS Express** (Fargate + ECR) |
| **404** colleges · **2,548** branch codes | **5** seat levels (`SL`, `HU_HU`, `HU_OHU`, `OHU_HU`, `OHU_OHU`) | Production `vite build` & `tsc` | **Amazon RDS** (MySQL 8.0) + **Secrets Manager** |

*Note: Production RDS row counts depend on the latest ETL load executed against that environment and may differ from local `cutoffs_flat.csv`.*

---

## Product Tour

| Desktop Explorer (Eligibility Ledger) | Side-by-Side Comparison Drawer |
|---|---|
| ![Desktop Explorer](docs/assets/explorer-desktop.png) | ![Side-by-Side Compare Drawer](docs/assets/compare-drawer.png) |
| Evaluates `MIN(percentile) <= user_percentile` across the latest 2 years with windowed pagination (`COUNT(*) OVER()`), College/Choice Code search, multi-attribute Institute Type tags, sort modes, Institution Status, Merit Rank ranges, and colorblind-safe margin badges. | Selects up to 3 eligible choices to overlay round curves in a custom accessible SVG `<CutoffLineChart />`, switch Admission Year & Seat Level, and compare Min/Max Cutoffs, Merit Rank ranges, and Institution Status side by side. |

| Multi-Round Seat-Level Trends Drawer | Guest & Synced CAP Option Form |
|---|---|
| ![Trends Drawer](docs/assets/trends-drawer.png) | ![Shortlist Desktop](docs/assets/shortlist-desktop.png) |
| Plots multi-year, multi-round curves (`2022–2026`, `R1–R4`) via a zero-dependency accessible SVG `<CutoffLineChart />` with a user-percentile reference line, seat-level isolation (`SL`, `HU_HU`, `HU_OHU`, `OHU_HU`, `OHU_OHU`), and an exact closing-percentile table. | Saves up to 100 choices locally with zero login wall, exposes 10-digit DTE Choice Codes, supports `@dnd-kit` drag-and-drop, `Move Up`/`Down`, and inline `Move to Position #N` quick-jump, CSV export (`^[=+\-@\t\r]` escaped), A4 print, and one-click account import. |

<details>
<summary>Mobile Responsive Explorer (<code>390×844</code> stacked ledger)</summary>

![Mobile Explorer](docs/assets/explorer-mobile.png)

</details>

---

## Verified Benchmarks & Performance

Measured directly against disposable local Docker MySQL 8.0 containers loaded with `cutoffs_flat.csv` (no extrapolated numbers). See **[`docs/BENCHMARKS.md`](docs/BENCHMARKS.md)** for both the PR #2 `branch_cutoff_summary` run (`377,999` raw rows, `2022–2026`) and the earlier `0005` baseline (`277,424` rows, `2022–2025`):

- **PR #2 Pre-Aggregated Summary (`0006_branch_cutoff_summary`, `377,999` → `197,286` rows):** Q1 (`GOPENS`, `years=[2026, 2025]`) dropped from `57.26 ms` to **`17.24 ms`** p50 (`p95: 19.65 ms`, **3.3× faster**); Q2 full wildcard (`category=All`) dropped from `1,316.72 ms` to **`584.40 ms`** p50 (`p95: 660.02 ms`, **2.3× faster**) with exact top-10 `branch_code` parity and a `MAX_EXECUTION_TIME(3000)` guard.
- **Earlier `0005` Baseline (`277,424` rows, `2022–2025`):** `/recommender/` (`GOPENS`, `Pune Division`) ran in **`19.08 ms`** vs `122.93 ms` unindexed (**6.4× faster**); `/trends/` ran in **`2.39 ms`** vs `96.20 ms` (**40.3× faster**); 25-client concurrent async load hit `181.4 req/s` (`/catalog/filters`), `94.0–95.7 req/s` (`/recommender/`), and `125.8 req/s` (`/trends/`) with `0.0%` errors.
- **Frontend JS Bundle Reduction:** Replacing `recharts` (`38` npm packages) with the custom accessible SVG `<CutoffLineChart />` dropped gzipped JS from **`228.65 kB`** (`783.55 kB` raw) to **`117.37 kB`** (`379.76 kB` raw, and **`124.37 kB`** gzipped / `409.35 kB` raw after adding Side-by-Side Comparison, Seat Level filtering, mixed-level badges, Search/Sort/Type filters, and Quick-Jump reordering).

---

## Architecture

CoRe is a feature-first modular monolith:
- **Backend (`backend/app/`):** `core/` (config, security, LRU rate limiter, structured JSON logging, global error handlers), `infrastructure/database/` (declarative `Base`, lifespan `DatabaseManager`, Alembic `model_registry`), and `modules/<feature>/` (`models`, `schemas`, `router`, `service`, `repository` for `auth`, `catalog`, `recommendations`, `trends`, `saved_lists`, `ai_search`).
- **ETL (`etl/`):** Synchronous `mysql-connector-python` pipeline (`extract` → `transform` → `validate` → `load`). Never executes DDL; rebuilds `branch_cutoff_summary` transactionally after upserting `admission_cutoffs`.
- **Frontend (`frontend/src/`):** React 19 + TypeScript + Vite SPA with TanStack Query v5, explicit `level` filtering, mixed-level honesty badges, custom SVG charts, and local-first Option Form sync.

```mermaid
flowchart LR
    subgraph ETL["Batch ETL Pipeline (python -m etl)"]
        PDFs["CAP Cutoff PDFs"] --> Extract["etl/extract.py\nPoppler pdftotext -layout"]
        Extract --> Transform["etl/transform.py\nZero-pad + Division Map"]
        Transform --> Validate["etl/validate.py\nFail-closed Decimal Gate"]
        Validate --> Load["etl/load.py\nUpsert + Summary Rebuild"]
    end

    subgraph AWS["AWS Production Backend (ap-south-1)"]
        ECS["Amazon ECS Express Mode (Fargate)\nFastAPI + Async SQLAlchemy (asyncmy)\nAmazon ECR Image + Secrets Manager"]
        RDS[("Amazon RDS for MySQL 8.0\ndb.t4g.micro · TLS Verified\nAlembic Migrations 0001–0006")]
        ECS <-->|"mysql+asyncmy:// (TLS)"| RDS
    end

    subgraph Edge["Client SPA (Vercel)"]
        SPA["React 19 + TypeScript + Vite\nTanStack Query · Custom SVG Charts · @dnd-kit\nCompare Drawer · Local Shortlist + Account Sync"]
    end

    Load -->|"mysql-connector-python"| RDS
    SPA <-->|"HTTPS / JSON + Bearer JWT"| ECS
```

---

## Engineering Highlights

1. **Layout-Aware Fail-Closed PDF ETL (`etl/`):** Runs single-pass Poppler `pdftotext -layout` (rejecting misaligned Xpdf builds), merges wrapped category headers (including numeric suffixes like `1S`/`2S`) by character coordinate, aligns values 1-to-1 by absolute column center, resets state across college headers, resolves college/branch metadata from the latest `(year, round)` row with deterministic `"Autonomous"`-first status tie-breaking (`prepare_records()`), validates every row against `Decimal` bounds before touching MySQL, upserts in 2,000-row chunks, rebuilds `branch_cutoff_summary`, and runs `ANALYZE TABLE`.
2. **Schema & Query Design (`backend/app/modules/`):** Stores cutoffs as `DECIMAL(10, 7)` in `admission_cutoffs` (indexed for `/trends/`) and serves `/recommender/` and `/catalog/filters` from the pre-aggregated `branch_cutoff_summary` table (`0006_branch_cutoff_summary`) with explicit `level` filtering, `levels: list[str]` reporting (so mixed seat pools are never hidden), loop-safe double-checked cache locks, single-query `COUNT(*) OVER()` pagination, and `MAX_EXECUTION_TIME(3000)` protection.
3. **Local-First Option Form & Concurrency-Safe Sync:** Unauthenticated drafts persist in `localStorage` (`core_local_shortlist_v1`) with an in-memory fallback; signing in enables `/saved-lists/` sync with idempotent priority-ordered draft import, parent-row `SELECT ... FOR UPDATE` locking on `users` to serialize account mutations, and single-statement `UPDATE ... CASE` bulk reordering.
4. **Natural-Language Search Parsing (`ai_search/`):** Adds a single-turn `POST /ai/parse-query` parser using `httpx` against Groq's OpenAI-compatible Chat Completions endpoint (ordered model fallback `openai/gpt-oss-20b` → `openai/gpt-oss-120b` → `qwen/qwen3.8-27b`, strict JSON schema, `<= 750`-token system prompt, process-local LRU TTL cache, and per-minute + daily IP limits). Every parsed value is deterministically grounded against live `/catalog/filters` allowlists before driving multi-category/multi-branch `GET /recommender/` queries, and an offline rule-based parser handles missing keys or upstream rate limits. Evaluate locally via `uv run python scripts/eval_ai_parser.py --mode basic` (or `--mode groq --limit 10` with `CORE_GROQ_API_KEY`).
5. **Security Hardening:** Offloads `Argon2id` verification via `asyncio.to_thread`, equalizes unknown-username login latency with a precomputed dummy hash, enforces strict `HS256` JWT claims (`iss`, `aud`, `exp`, `type`), bounds in-memory rate limiting with a 10,000-key LRU sliding window + CIDR/proxy-hop extraction, and runs a multi-stage non-root [`Dockerfile`](Dockerfile).
6. **Intentional Trade-offs:** Uses dual MySQL drivers (`asyncmy` for FastAPI, `mysql-connector-python` for batch ETL) to avoid event-loop blocking; keeps rate-limiting and 600s filter caches process-local (recommended behind AWS WAF for multi-task ECS scaling); and denormalizes `college_code`, `college_name`, and `branch_name` on `saved_list_items` so `GET /saved-lists/` executes as a single-table read.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS v4, TanStack Query v5, Custom Accessible SVG Charts, `@dnd-kit`, Vitest, Vercel |
| **Backend API** | FastAPI, Pydantic v2, SQLAlchemy 2.x (`asyncio` + `asyncmy`), Alembic, `pwdlib[argon2]`, `PyJWT[crypto]` |
| **Database & ETL** | MySQL 8.0, Python 3.12 (`python -m etl`), Poppler `pdftotext`, `mysql-connector-python` |
| **Cloud & CI** | Amazon ECS Express Mode (Fargate), Amazon ECR, Amazon RDS, AWS Secrets Manager, Docker, GitHub Actions (`ruff`, `pyright`, `pytest`) |

---

## Quick Start (1 Command)

Run the full stack locally with Docker Compose—MySQL 8.0 starts, Alembic applies migrations `0001–0006`, and `etl` seeds [`data/sample_cutoffs.csv`](data/sample_cutoffs.csv) (276 representative Stage I cutoffs across 12 Maharashtra colleges and all 6 divisions):

```powershell
git clone https://github.com/Pranav-Pardeshii/CoRe.git
cd CoRe
docker compose up --build
```

- **Frontend:** [http://localhost:5173](http://localhost:5173)
- **Interactive API Docs:** [http://localhost:8000/docs](http://localhost:8000/docs)

### Manual Local Development (Without Docker)

```powershell
uv sync --all-groups
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
uv run alembic -c backend/alembic.ini upgrade head
uv run --group etl python -m etl load --csv-path data/sample_cutoffs.csv
uv run uvicorn backend.main:create_app --factory --reload
```

In a second terminal (`Set-Location frontend; npm ci; npm run dev`). On Linux/macOS, use `cp` and `cd` instead of `Copy-Item` and `Set-Location`. See **[Deployment Guide](docs/DEPLOYMENT.md)** for the full environment variables reference, AWS ECS/RDS setup, and Vercel configuration.

---

## Documentation & License

- [Agent Conventions](AGENTS.md) · [Architecture Decisions (ADRs)](docs/DECISIONS.md) · [Benchmarks](docs/BENCHMARKS.md) · [Deployment & Env Vars](docs/DEPLOYMENT.md)
- [Frontend Design System](frontend/DESIGN.md) (UI/CSS reference only) · Live interactive API contract at `/docs` (non-production)

Licensed under the [MIT License](LICENSE).
