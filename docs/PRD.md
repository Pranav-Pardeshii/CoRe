# Product Requirements Document (PRD) — CoRe

## Overview

CoRe helps MHT-CET engineering aspirants in Maharashtra explore eligible colleges and branches based on their percentile, category, branch preference, and educational division, using historical CAP round cutoff data.

## Implemented Capabilities

1. **College Recommender (`GET /recommender/`)**:
   - Filters Stage I cutoffs across the latest 2 distinct admission years in MySQL (or `CORE_RECOMMENDER_YEARS`).
   - Supports `All` wildcard for `category`, `branch`, `division`, and `institute_type` (multi-attribute classification tags: `Government`, `Autonomous`, `University`, `Minority`, `Private / Unaided`), plus `search` matching college names or 10-digit DTE choice codes and `sort_by` (`max_cutoff_desc`, `min_cutoff_asc`, `name_asc`).
   - Evaluates eligibility via `MIN(percentile) <= user_percentile` per `(college_name, branch_name, branch_code)` using exact `Decimal` comparison.
   - Returns `college_code`, `min_cutoff`, `max_cutoff`, `division`, `status`, `best_merit_rank`, `closing_merit_rank`, and total match count with single-query windowed pagination (`page >= 1`, `5 <= page_size <= 30`).
2. **Catalog Filters (`GET /catalog/filters`)**:
   - Returns distinct `categories`, `branches`, `divisions`, `institute_types`, `years`, and `levels` queried from MySQL.
3. **Historical Cutoff Trends (`GET /trends/`)**:
   - Returns Stage I cutoff points `(year, round, level, percentile)` ordered by `(year, round, level)` for a `branch_code`, `category` (`All` maps to `GOPENS`), and optional `level`.
4. **User Accounts & Saved Shortlists (`POST /auth/*`, `/saved-lists/*`)**:
   - Username/password registration and OAuth2 password-flow login returning `HS256` JWTs (`Argon2id` password hashes) with case-normalized login throttling and dedicated `/saved-lists/*` rate limiting.
   - Authenticated users can save up to 100 branches, view their ordered shortlist (including `college_code` and `branch_code`), bulk-reorder items, and delete items.
5. **ETL Batch Pipeline (`etl/`)**:
   - Single-pass `pdftotext -layout` extraction, leading-zero-preserving division mapping, fail-closed validation, and chunked `ON DUPLICATE KEY UPDATE` MySQL loading via `uv run python -m etl`.
6. **React 19 SPA (`frontend/`)**:
   - Built with React 19 + TypeScript + Vite + Tailwind CSS v4 + TanStack Query + `@dnd-kit` and a zero-dependency accessible SVG chart (`<CutoffLineChart />`), protected by a root React `ErrorBoundary`.
   - Dynamic filter loading via `VITE_API_BASE_URL`, `GOPENS` default category, URL-synced query filters (search, institute type, sort order, page size), plain-English category and seat-level decoding (`frontend/src/lib/categoryLabels.ts`), keyboard-navigable `SearchableSelect` comboboxes, slide-over trend charts isolated by seat level, and a **Side-by-Side 3-College Comparison Drawer (`CompareDrawer`)** with shared round curves and merit rank ranges.
   - **Local Saved List (Guest Draft Mode) & Account Sync**: Unauthenticated visitors save, reorder (via `@dnd-kit`, `Move Up`/`Move Down`, or `Move to Position #N` quick-jump), export CSV (with Choice Code and formula-injection escaping), and print (A4) up to 100 choices in `localStorage` (`core_local_shortlist_v1`) with zero login wall; signing in enables `/saved-lists/` persistence with one-click idempotent local-draft import that skips duplicates and respects the 100-item limit.
