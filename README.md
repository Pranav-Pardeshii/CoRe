# CoRe — MHT-CET College Analytics & CAP Option Form Platform

CoRe turns multi-hundred-page Maharashtra MHT-CET engineering cutoff PDFs into a fast college eligibility explorer, multi-round trend analyzer, and zero-login-wall CAP Option Form planner.

**[Live Demo](https://co-re.vercel.app)** · **[API Health](https://co-7a506ca6285342239187d145a806f718.ecs.ap-south-1.on.aws/health/ready)** · **[Architecture](docs/ARCHITECTURE.md)** · **[Deployment Guide](docs/DEPLOYMENT.md)**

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

| Dataset Scope (`cutoffs_flat.csv`) | Catalog & Seat Coverage (Live API) | Automated Test Suite | Production Hosting |
|---|---|---|---|
| **277,424** Stage I & II cutoff rows | **95** decoded CAP seat categories | **78** Backend & ETL unit tests (`pytest`) | **Vercel** (React 19 SPA) |
| **386** colleges · **2,371** branch codes | **6** Maharashtra DTE divisions | **22** Frontend unit & flow tests (`vitest`) | **Amazon ECS Express** (Fargate + ECR) |
| **2,260** active Stage I offerings (`2024–2025`) | **4** years (`2022–2025`) · **5** seat levels | **2** MySQL 8.0 integration & migration tests | **Amazon RDS** (MySQL 8.0) + **Secrets Manager** |

---

## Product Tour

| Desktop Explorer (Eligibility Ledger) | Multi-Round Seat-Level Trends Drawer |
|---|---|
| ![Desktop Explorer](docs/assets/explorer-desktop.png) | ![Trends Drawer](docs/assets/trends-drawer.png) |
| Evaluates `MIN(percentile) <= user_percentile` across the latest 2 years with windowed pagination (`COUNT(*) OVER()`), plain-English category decoding, and colorblind-safe margin indicators. | Plots multi-year, multi-round Recharts curves (`2022–2025`, `R1–R4`) with a user-percentile reference line, seat-level isolation (`SL`, `HU_HU`, `HU_OHU`, `OHU_HU`, `OHU_OHU`), and an exact closing-percentile table. |

| Guest & Synced CAP Option Form | Mobile Stacked Ledger (`390×844`) |
|---|---|
| ![Shortlist Desktop](docs/assets/shortlist-desktop.png) | ![Mobile Explorer](docs/assets/explorer-mobile.png) |
| Saves up to 100 choices locally with zero login wall, exposes 10-digit DTE Choice Codes, supports `@dnd-kit` + button reordering, CSV export (`^[=+\-@]` formula-escaped), A4 print, and one-click account import. | Built for 80%+ mobile traffic on 4G Android devices with decimal keypads (`inputMode="decimal"`), `44px` touch targets, and URL-synchronized filter state. |

---

## System Architecture

```mermaid
flowchart LR
    subgraph ETL["Batch ETL Pipeline (python -m etl)"]
        PDFs["CAP Cutoff PDFs"] --> Extract["etl/extract.py\nPoppler pdftotext -layout"]
        Extract --> Transform["etl/transform.py\nZero-pad + Division Map"]
        Transform --> Validate["etl/validate.py\nFail-closed Decimal Gate"]
        Validate --> Load["etl/load.py\n2,000-row MySQL Upsert"]
    end

    subgraph AWS["AWS Production Backend (ap-south-1)"]
        ECS["Amazon ECS Express Mode (Fargate)\nFastAPI + Async SQLAlchemy (asyncmy)\nAmazon ECR Image + Secrets Manager"]
        RDS[("Amazon RDS for MySQL 8.0\ndb.t4g.micro · TLS Verified\nAlembic Migrations 0001–0004")]
        ECS <-->|"mysql+asyncmy:// (TLS)"| RDS
    end

    subgraph Edge["Client SPA (Vercel)"]
        SPA["React 19 + TypeScript + Vite\nTanStack Query · Recharts · @dnd-kit\nLocal Shortlist + Account Sync"]
    end

    Load -->|"mysql-connector-python"| RDS
    SPA <-->|"HTTPS / JSON + Bearer JWT"| ECS
```

---

## Engineering Highlights

1. **Layout-Aware Fail-Closed PDF ETL (`etl/`):** Runs single-pass Poppler `pdftotext -layout` (rejecting misaligned Xpdf builds), merges wrapped category headers by 0-based character coordinate, preserves leading zeros on 5-digit college and 10+ digit branch codes, validates every row against `Decimal` bounds and composite keys before touching MySQL, and commits 2,000-row `ON DUPLICATE KEY UPDATE` chunks.
2. **Schema & Query Design (`backend/app/modules/`):** Stores cutoffs as `DECIMAL(10, 7)` with covering composite indexes (`ix_admission_cutoffs_recommender`, `ix_admission_cutoffs_trends`), paginates recommendations in a single `COUNT(*) OVER()` query, and tests `0001 -> head -> 0003 -> head` Alembic roundtrips against real MySQL 8.0 in CI.
3. **Local-First Option Form & Concurrency-Safe Sync:** Unauthenticated drafts persist in `localStorage` (`core_local_shortlist_v1`) with an in-memory fallback; signing in enables `/saved-lists/` sync with idempotent priority-ordered draft import, parent-row `SELECT ... FOR UPDATE` locking on `users` to serialize account mutations, and single-statement `UPDATE ... CASE` bulk reordering.
4. **Security Hardening:** Offloads `Argon2id` verification via `asyncio.to_thread`, equalizes unknown-username login latency with a precomputed dummy hash, enforces strict `HS256` JWT claims (`iss`, `aud`, `exp`, `type`), bounds in-memory rate limiting with a 10,000-key LRU sliding window + CIDR/proxy-hop extraction, and runs a multi-stage non-root [`Dockerfile`](Dockerfile).
5. **Intentional Trade-offs:** Uses dual MySQL drivers (`asyncmy` for FastAPI, `mysql-connector-python` for batch ETL) to avoid event-loop blocking; keeps rate-limiting and 600s filter caches process-local (recommended behind AWS WAF for multi-task ECS scaling); and denormalizes `college_code`, `college_name`, and `branch_name` on `saved_list_items` so `GET /saved-lists/` executes as a single-table read.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS v4, TanStack Query v5, Recharts, `@dnd-kit`, Vitest, Vercel |
| **Backend API** | FastAPI, Pydantic v2, SQLAlchemy 2.x (`asyncio` + `asyncmy`), Alembic, `pwdlib[argon2]`, `PyJWT[crypto]` |
| **Database & ETL** | MySQL 8.0, Python 3.12 (`python -m etl`), Poppler `pdftotext`, `mysql-connector-python` |
| **Cloud & CI** | Amazon ECS Express Mode (Fargate), Amazon ECR, Amazon RDS, AWS Secrets Manager, Docker, GitHub Actions (`ruff`, `pyright`, `pytest`) |

---

## Quick Start (1 Command)

Run the full stack locally with Docker Compose—MySQL 8.0 starts, Alembic applies migrations `0001–0004`, and `etl` seeds [`data/sample_cutoffs.csv`](data/sample_cutoffs.csv) (276 representative Stage I cutoffs across 12 Maharashtra colleges and all 6 divisions):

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

- [Architecture Overview](docs/ARCHITECTURE.md) · [API Contracts](docs/API.md) · [Database Schema & Migrations](docs/DATABASE.md)
- [Architecture Decisions (ADRs)](docs/DECISIONS.md) · [Deployment & Env Vars](docs/DEPLOYMENT.md) · [Testing Guide](docs/TESTING.md)
- [Product Requirements](docs/PRD.md) · [Frontend Product Spec](frontend/PRODUCT.md) · [Frontend Design System](frontend/DESIGN.md)

Licensed under the [MIT License](LICENSE).
