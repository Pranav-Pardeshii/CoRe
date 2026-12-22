# CoRe — MHT-CET College Analytics & CAP Option Form Platform

CoRe turns multi-hundred-page Maharashtra MHT-CET engineering cutoff PDFs into a searchable college eligibility explorer, multi-round trend viewer, and local-first CAP Option Form planner.

**[Live Demo](https://co-re.vercel.app)** · **[API Health](https://co-7a506ca6285342239187d145a806f718.ecs.ap-south-1.on.aws/health/ready)** · **[Architecture Decisions](docs/DECISIONS.md)** · **[Deployment Guide](docs/DEPLOYMENT.md)**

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

- **Official CAP PDFs are dense and slow to scan:** Centralized Admission Process (CAP) cutoff reports span hundreds of pages across rounds, seat categories, and allocation levels.
- **Seat codes decoded into plain English:** Codes such as `GOPENS`, `LOBCH`, `GVJS`, and `DEFRNT1S` are paired with readable labels across search chips, dropdowns, and charts.
- **Separate seat allocation levels:** Multi-year round charts isolate State Level (`SL`) and Home University (`HU_HU`, `HU_OHU`, `OHU_HU`, `OHU_OHU`) seats so incompatible pools are not merged into a single curve.
- **Zero-login-wall Option Form planning:** Visitors build, reorder, export, and print their CAP Option Form directly on-device before deciding whether to sign in for cross-device sync.

---

## Dataset & Catalog Snapshot

| Dataset (`cutoffs_flat.csv`, `2022–2026`) | Live Catalog (`GET /catalog/filters`, `2025–2026` Stage I) | Database Schema | Production Hosting |
|---|---|---|---|
| **377,999** Stage I & II cutoff rows | **96** active categories (`99` all-years) | Alembic migrations **`0001–0006`** | **Vercel** (React 19 SPA) |
| **197,286** `branch_cutoff_summary` rows | **113** active branch names (`128` all-years) | `DECIMAL(10, 7)` percentile precision | **Amazon ECS Express Mode** (Fargate + ECR) |
| **404** colleges · **2,548** branch codes | **6** divisions · **5** seat levels · **5** institute type tags | `admission_cutoffs` + `branch_cutoff_summary` | **Amazon RDS for MySQL 8.0** + **Secrets Manager** |

*Active catalog lists (`GET /catalog/filters`) cover the latest 2 admission years (`2025–2026`, Stage I): Amravati, Aurangabad, Mumbai, Nagpur, Nashik, and Pune Divisions; seat levels `HU_HU`, `HU_OHU`, `OHU_HU`, `OHU_OHU`, and `SL`; and institute type tags `Government`, `Autonomous`, `Un-Aided`, `Minority`, and `University`. Production RDS counts reflect the latest ETL load run against that environment.*

---

## Key Features

- **Natural-language Smart Search (`POST /ai/parse-query`):** Single-turn structured extraction via Groq with strict JSON schema validation, ordered model fallback (`openai/gpt-oss-20b` → `openai/gpt-oss-120b` → `qwen/qwen3.8-27b`), deterministic allowlist grounding against live `/catalog/filters` values, automatic `H`/`S` pool-pair completion and high-confidence percentile backstop, an offline rule-based fallback parser, process-local LRU TTL caching, and per-minute + daily IP rate limits. Includes a local evaluation harness at `scripts/eval_ai_parser.py` with `scripts/eval_queries.json` and `scripts/eval_queries_holdout.json`.
- **Unified Search Card & Multi-Select Filters:** Single bordered search card pairing the Smart Search bar with decoded removable filter chips (`code · short label`), calm monochrome clarification notices, and an expandable **Edit filters** panel with searchable multi-select dropdowns for **Seat Category** and **Engineering Branch** (up to `10` each), plus **Division**, **College or Choice Code** search, **Institute Type**, **Seat Level**, and sort modes (`max_cutoff_desc`, `min_cutoff_desc`, `closest_match`).
- **Cutoff History & Side-by-Side Comparison:** Accessible zero-dependency SVG `<CutoffLineChart />` with multi-year/multi-round series, **Category** tab/select switching when multiple categories are active, **Seat Level** isolation, a dashed user-percentile reference line, an exact-value reference table, and side-by-side comparison for up to 3 colleges (cutoffs, merit rank range, institution status, and margin badges).
- **Local-First CAP Option Form:** Saves up to `100` choices in `localStorage` without login, displays 10-digit DTE Choice Codes, supports `@dnd-kit` drag-and-drop, `Move Up`/`Move Down`, and inline `Move to Position #N` quick-jump reordering, exports formula-safe CSV files, prints clean A4 sheets, and offers optional account sign-in with atomic bulk import.

---

## Product Tour

| Unified Search Card & Eligibility Ledger | Expanded Multi-Select Filters |
|---|---|
| ![Desktop Explorer](docs/assets/explorer-desktop.png) | ![Expanded Filters Panel](docs/assets/explorer-filters.png) |
| Smart Search bar with decoded removable chips, monochrome clarification note, and single-line row actions (`Compare`, `Cutoff History`, `Save`) above the fold. | Searchable checkbox multi-select for Seat Category and Engineering Branch (up to 10 items each with live counter and `Clear` action) inside the same collapsible card. |

| Cutoff History Drawer | Side-by-Side Comparison Drawer |
|---|---|
| ![Trends Drawer](docs/assets/trends-drawer.png) | ![Side-by-Side Compare Drawer](docs/assets/compare-drawer.png) |
| Multi-year CAP round curves with Category switcher (`GOBCS` / `GOBCH`), Seat Level isolation, user-percentile reference line, and exact closing-percentile table. | Compares up to 3 eligible choices with overlaid SVG round curves, Category/Year/Seat Level selectors, merit rank ranges, status tags, and one-click save actions. |

| Guest & Synced CAP Option Form | Mobile Responsive Explorer (`390×844`) |
|---|---|
| ![Shortlist Desktop](docs/assets/shortlist-desktop.png) | ![Mobile Explorer](docs/assets/explorer-mobile.png) |
| Ordered Option Form with 10-digit DTE Choice Codes, priority quick-jump, drag-and-drop reordering, CSV export, A4 print view, and optional account sync. | Stacked touch-friendly mobile ledger with the same unified Smart Search card and decoded filter chips. |

---

## System Architecture

```mermaid
flowchart LR
    subgraph ETL["Batch ETL (python -m etl)"]
        PDFs["CAP Cutoff PDFs"] --> Pipeline["extract → transform → validate → load\nPoppler pdftotext -layout · Decimal Gate"]
    end

    subgraph AWS["AWS Production Backend (ap-south-1)"]
        ECS["Amazon ECS Express Mode (Fargate)\nFastAPI · SQLAlchemy Async (asyncmy)\nAmazon ECR + Secrets Manager"]
        RDS[("Amazon RDS for MySQL 8.0\nadmission_cutoffs + branch_cutoff_summary\nTLS Verified · Alembic 0001–0006")]
        ECS <-->|"mysql+asyncmy:// (TLS)"| RDS
    end

    Groq["Groq Chat Completions\n(Optional Structured Parser)"]
    SPA["React 19 + TypeScript + Vite\nVercel · TanStack Query · Custom SVG Charts"]

    Pipeline -->|"mysql-connector-python"| RDS
    SPA <-->|"HTTPS / JSON + Bearer JWT"| ECS
    ECS -.->|"POST /ai/parse-query (httpx)"| Groq
```

---

## How It's Built (Technical Overview)

- **Layout-aware PDF ETL (`etl/`):** Extracts tabular text with Poppler `pdftotext -layout`, merges wrapped category headers, aligns values by character column center, preserves leading-zero DTE codes, runs fail-closed `Decimal` validation before database writes, resolves college/branch metadata from the latest `(year, round)` row with deterministic `"Autonomous"`-first tie-breaking, upserts in chunks, rebuilds `branch_cutoff_summary` transactionally, and runs `ANALYZE TABLE`.
- **Feature-first modular monolith (`backend/app/`):** Organized into `core/`, `infrastructure/database/`, and `modules/` (`auth`, `catalog`, `recommendations`, `trends`, `saved_lists`, `ai_search`) with `router → service → repository` boundaries. Uses `asyncmy` for FastAPI request handling and `mysql-connector-python` exclusively for batch ETL.
- **Exact precision & bounded queries:** Stores percentiles as `DECIMAL(10, 7)`, serves eligibility lists and active filter options from `branch_cutoff_summary` (with explicit `level` filtering and `levels: list[str]` reporting), paginates via `COUNT(*) OVER()`, and applies `MAX_EXECUTION_TIME(3000)` query guards.
- **Grounded AI parsing (no RAG, no text-to-SQL):** `POST /ai/parse-query` uses direct `httpx` calls without heavy LLM SDKs. Cutoff eligibility is always computed deterministically in SQL; the model only extracts candidate filter terms that `resolver.py` validates against the live catalog allowlist.
- **Auth & security hygiene:** Hashes passwords with `Argon2id` (`pwdlib`) offloaded via `asyncio.to_thread`, equalizes unknown-username login checks with a precomputed dummy hash, enforces strict `HS256` JWT claims (`iss`, `aud`, `exp`, `type`), serializes saved-list mutations with `SELECT ... FOR UPDATE` on `users`, uses a bounded LRU sliding-window rate limiter with trusted proxy hop parsing, verifies TLS certificates on RDS in production, ships a non-root multi-stage Docker image, and escapes CSV formula prefixes on export.
- **Zero-dependency accessible charting:** `<CutoffLineChart />` renders responsive SVG curves with distinct strokes, dash patterns, point markers (`circle`, `square`, `diamond`), keyboard focus, and pointer tooltips without external charting dependencies.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS v4, TanStack Query v5, Custom Accessible SVG Charts, `@dnd-kit`, Vitest, Vercel |
| **Backend API** | FastAPI, Pydantic v2, SQLAlchemy 2.x (`asyncio` + `asyncmy`), Alembic, `httpx`, `pwdlib[argon2]`, `PyJWT[crypto]` |
| **Database & ETL** | MySQL 8.0, Python 3.12 (`python -m etl`), Poppler `pdftotext`, `mysql-connector-python` |
| **Cloud & CI/CD** | Amazon ECS Express Mode (Fargate), Amazon ECR, Amazon RDS, AWS Secrets Manager, Docker, GitHub Actions (`ruff`, `pyright`, `pytest`, `vitest`) |

---

## Quick Start

### Docker Compose (Recommended)

Starts MySQL 8.0, applies Alembic migrations `0001–0006`, loads [`data/sample_cutoffs.csv`](data/sample_cutoffs.csv) (`276` Stage I rows across `12` colleges and `6` divisions), and runs both backend and frontend. `CORE_GROQ_API_KEY` is optional—without it, Smart Search falls back cleanly to deterministic matching.

```powershell
git clone https://github.com/Pranav-Pardeshii/CoRe.git
cd CoRe
docker compose up --build
```

- **Frontend:** [http://localhost:5173](http://localhost:5173)
- **Interactive API Docs:** [http://localhost:8000/docs](http://localhost:8000/docs)

### Manual Local Development (PowerShell)

```powershell
uv sync --all-groups
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
uv run alembic -c backend/alembic.ini upgrade head
uv run --group etl python -m etl load --csv-path data/sample_cutoffs.csv
uv run uvicorn backend.main:create_app --factory --reload
```

In a second terminal:

```powershell
Set-Location frontend
npm ci
npm run dev
```

On Linux/macOS, use `cp` and `cd` instead of `Copy-Item` and `Set-Location`. See [Deployment Guide](docs/DEPLOYMENT.md) for the full environment variables reference, AWS ECS/RDS setup, and Vercel configuration.

---

## Documentation & License

- [Architecture Decisions](docs/DECISIONS.md) · [Deployment Guide](docs/DEPLOYMENT.md) · [Frontend Design System](frontend/DESIGN.md)
- Live interactive API contract at `/docs` (non-production)

Licensed under the [MIT License](LICENSE).
