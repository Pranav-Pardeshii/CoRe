# Database & API Benchmarks (277,424 Rows)

All measurements below were captured directly against a local **MySQL 8.0.46** Docker container loaded with the full `cutoffs_flat.csv` dataset via [`scripts/benchmark_db_and_api.py`](../scripts/benchmark_db_and_api.py). No numbers are extrapolated or mocked.

---

## Test Environment & Dataset Profile

- **Database:** Local Docker `mysql:8.0` (`8.0.46`), `ANALYZE TABLE colleges, branches, admission_cutoffs` executed post-load.
- **API Server:** Local `uvicorn backend.main:create_app --factory --workers 1` with production-matching pool settings (`CORE_DB_POOL_SIZE=2`, `CORE_DB_MAX_OVERFLOW=3`) and public rate limiting raised (`CORE_PUBLIC_RATE_LIMIT_MAX_REQUESTS=100000`) for load measurement.
- **Note on Locality:** Because both the API server and Docker MySQL ran on localhost on the same Windows host, network RTT is sub-millisecond; production ECS-to-RDS intra-VPC latency adds ~1–2 ms per DB round-trip.

| Table | Verified Row Count |
|---|---|
| `colleges` | `386` |
| `branches` | `2,371` |
| `admission_cutoffs` | `277,424` |

### End-to-End Batch ETL Load (`python -m etl load`)

- **Total rows upserted:** `277,424` (2,000-row chunked `ON DUPLICATE KEY UPDATE`)
- **Elapsed wall-clock time:** `24.81 s` (`23.10 s` prior to migration `0005`)
- **Sustained throughput:** `11,183.5 rows/sec` (`12,009.7 rows/sec` prior to migration `0005`)

---

## Part A — MySQL 8.0 `EXPLAIN ANALYZE` (Post-`0005` Covering Index Fix vs `IGNORE INDEX`)

Each query was warmed once and timed across 5 consecutive runs against schema revision `0005_covering_index_merit_rank`; medians and real `EXPLAIN ANALYZE` operator metrics are reported below.

| Query Scenario | Indexed Median (ms) | Unindexed Baseline (ms) | Speedup / Notes |
|---|---|---|---|
| **Q1:** `/recommender/` (`category='GOPENS'`, `division='Pune Division'`, `percentile <= 95.0`) | **19.08 ms** | 122.93 ms | **6.4× faster** (`1,796` rows joined via index vs `277,424` full scan) |
| **Q2:** `/recommender/` full wildcard (`category=All`, `branch=All`, `division=All`, incl. `MIN`/`MAX(merit_rank)`) | **1,324.59 ms** | 1,202.03 ms | **Covering index lookup** (`0` heap lookups on `admission_cutoffs`, `165,459` rows aggregated into `2,260` branches) |
| **Q3:** `/trends/` (`branch_code='0100219110'`, `category='GOPENS'`) | **2.39 ms** | 96.20 ms | **40.3× faster** (`13` rows via `ix_admission_cutoffs_trends` vs `277,424` scan) |
| **Q4:** Pagination on Q1: `COUNT(*) OVER()` vs 2-query (`SELECT` + `COUNT(*)`) | **19.08 ms** | 27.17 ms (2-query) | **1 DB round-trip** vs 2 (~29.8% faster, half the round-trips) |

### Optimization Case Study: Catching & Fixing a Covering-Index Regression (`0005`)

1. **Regression caught in Phase 2A:** Adding `MIN(ac.merit_rank)` and `MAX(ac.merit_rank)` to `/recommender/` pushed Q2's wildcard aggregation (`165,459` Stage I rows in `2024–2025`) off the covering index (`ix_admission_cutoffs_recommender`), forcing `165,459` random primary-key heap lookups (`1,448.73 ms` indexed vs `1,265.38 ms` full scan).
2. **Root-cause fix (Alembic `0005_covering_index_merit_rank`):** Extended `ix_admission_cutoffs_recommender` to `(admission_stage, category, admission_year, branch_code, percentile, merit_rank)` and `ix_admission_cutoffs_stage_year_branch` to `(admission_stage, admission_year, branch_code, percentile, merit_rank)`.
3. **Measured before/after impact:** Restored `Covering index lookup on ac using ix_admission_cutoffs_recommender (actual time=0.114..98.5 rows=267850)` with zero heap lookups on `admission_cutoffs`, cutting Q2 median latency from `1,448.73 ms` to `1,324.59 ms` (**8.6% faster** on Q2, while still carrying `merit_rank`, `division`, and `status`) and lifting search+type filtered concurrency throughput (`recommender_search_type`) from `76.4 req/s` (`p99: 988.10 ms`) to `95.7 req/s` (`p99: 802.91 ms`).

### Key `EXPLAIN ANALYZE` Plan Snippets

**Q1 (Indexed — `19.08 ms` median):**
```text
-> Limit: 20 row(s)
    -> Window aggregate with buffering: count(0) OVER ()
        -> Nested loop inner join (`1,796` rows)
            -> Index lookup on c using ix_colleges_division (division='Pune Division')
            -> Index lookup on b using ix_branches_college_code (college_code=c.college_code)
            -> Index lookup on ac using ix_admission_cutoffs_trends (branch_code=b.branch_code, category='GOPENS', admission_stage='I'), with index condition: (ac.admission_year in (2025,2024))
```

**Q2 (`0005` Covering Index — `1,324.59 ms` median):**
```text
-> Covering index lookup on ac using ix_admission_cutoffs_recommender (admission_stage='I')  (actual time=0.114..98.5 rows=267850)
```
Even with index-only scans restored, all-wildcard queries still aggregate `165,459` Stage I rows from `2024–2025` into `2,260` branch groups inside a temporary table (~1.32 s), which is why the frontend defaults to `GOPENS` and advises users to pick their exact category rather than `All`.

**Q3 (Indexed — `2.39 ms` median):**
```text
-> Sort: admission_cutoffs.admission_year, admission_cutoffs.cap_round, admission_cutoffs.`level` (`13` rows)
    -> Index lookup on admission_cutoffs using ix_admission_cutoffs_trends (branch_code='0100219110', category='GOPENS', admission_stage='I')
```

---

## Part B — Concurrent Async HTTP Load Test (25 Concurrent Clients)

Executed with `httpx.AsyncClient` at `concurrency=25`, `250` requests per endpoint (`1,000` total requests) against single-worker Uvicorn (`DB_POOL_SIZE=2`, `DB_MAX_OVERFLOW=3`):

| Endpoint & Query | Requests | Errors | Throughput (req/s) | p50 (ms) | p95 (ms) | p99 (ms) |
|---|---|---|---|---|---|---|
| `GET /catalog/filters` (warm 600s cache) | 250 | `0 (0.0%)` | `181.4` | `97.16` | `351.13` | `546.65` |
| `GET /recommender/?percentile=95.5000000&category=GOPENS&division=Pune%20Division&page_size=20` | 250 | `0 (0.0%)` | `94.0` | `253.99` | `336.42` | `492.39` |
| `GET /recommender/?percentile=95.5000000&category=GOPENS&search=Pune&institute_type=Autonomous&page_size=20` | 250 | `0 (0.0%)` | `95.7` | `205.91` | `592.72` | `802.91` |
| `GET /trends/?branch_code=0100219110&category=GOPENS` | 250 | `0 (0.0%)` | `125.8` | `137.91` | `481.60` | `766.34` |

---

## Part C — Frontend Production JS Bundle Optimization (`vite build`)

Replacing deprecated `recharts` (`v2.15.4`, which pulled `lodash`, `d3-*`, and `victory-vendor`, totaling 38 npm packages) with our zero-dependency accessible SVG `<CutoffLineChart />` component cut the production JS payload in half, leaving generous headroom even after adding Side-by-Side Comparison, Explorer Search/Sort/Type filters, Quick-Jump Shortlist reordering, Keyboard Combobox navigation, and the root `ErrorBoundary`:

| Build Milestone | Modules Transformed | Raw JS Bundle | Gzipped JS Bundle | Delta vs Baseline (Gzipped) |
|---|---|---|---|---|
| **Baseline** (`recharts v2.15.4`) | `2,113` | `783.55 kB` | `228.65 kB` | — |
| **Pure Chart Replacement** (`<CutoffLineChart />` SVG) | `1,699` | `379.76 kB` | `117.37 kB` | **−48.7%** (`−111.28 kB`) |
| **Final Phase 2B Build** (SVG Chart + Compare Drawer + Filters + UX) | `1,701` | `405.36 kB` | `123.57 kB` | **−46.0%** (`−105.08 kB`) |

---

## Reproducing Locally

Start a local MySQL 8.0 instance (e.g. Docker on port `13306`) with `cutoffs_flat.csv` at the repository root, then run:

```powershell
$env:BENCH_DB_HOST = "127.0.0.1"
$env:BENCH_DB_PORT = "13306"
$env:BENCH_DB_USER = "root"
$env:BENCH_DB_PASS = "testpass"
$env:BENCH_DB_NAME = "core_bench"
uv run --group etl python scripts/benchmark_db_and_api.py
```

---

## PR #2 — `branch_cutoff_summary` Benchmark (`2022–2026`, `377,999` Raw Rows)

Measured directly against a disposable local Docker `mysql:8.0` container (`core_bench`) migrated to `0006_branch_cutoff_summary` and loaded read-only from `d:\CoRe\cutoffs_flat.csv` (`load_time_s = 25.36 s`, `colleges = 404`, `branches = 2,548`, `admission_cutoffs = 377,999`, `branch_cutoff_summary = 197,286`, active Stage I years `[2026, 2025]`). Each query ran 1 warmup plus 15 timed executions:

| Query Scenario | Old `0005` (`admission_cutoffs`) | New `0006` (`branch_cutoff_summary`) | Speedup / Parity |
|---|---:|---:|---|
| **Q1:** `category='GOPENS'`, `admission_stage='I'`, `years=[2026,2025]`, `percentile <= 95.0` (`total=857`) | `p50: 57.26 ms` / `p95: 63.82 ms` | **`p50: 17.24 ms` / `p95: 19.65 ms`** | **3.3× / 3.2× faster** (exact top-10 `branch_code` parity) |
| **Q2:** `category='All'`, `admission_stage='I'`, `years=[2026,2025]`, `percentile <= 95.0` (`total=2,369`) | `p50: 1,316.72 ms` / `p95: 1,488.76 ms` | **`p50: 584.40 ms` / `p95: 660.02 ms`** | **2.3× / 2.3× faster** (exact top-10 `branch_code` parity) |

`/catalog/filters` scoping (active Stage I `[2026, 2025]` vs full table):
- `categories`: `99` → **`96`**
- `branches`: `126` → **`113`**
- `levels`: **`5`** (`SL`, `HU_HU`, `HU_OHU`, `OHU_HU`, `OHU_OHU`)

### Why the Old `0005` Q2 Indexed Scan Was Slower Than Unindexed & Why `584 ms` Is Acceptable on `db.t4g.micro`
- In the earlier `277,424`-row `0005` baseline above, Q2 (`category='All'`) ran slower with an index (`1,324.59 ms`–`1,448.73 ms`) than an unindexed full scan (`1,202.03 ms`–`1,265.38 ms`) because MySQL chose the `ix_admission_cutoffs_recommender` covering index whose leading key `(admission_stage, category, ...)` forced scanning across all categories rather than filtering tightly on `(admission_stage, admission_year)`.
- Aggregating into `branch_cutoff_summary` shrinks the scanned rows by nearly half (`377,999` → `197,286`) and removes per-round rows from the hot path, cutting worst-case wildcard Q2 latency to **`584.40 ms` p50 (`660.02 ms` p95)**. Combined with the `/*+ MAX_EXECUTION_TIME(3000) */` MySQL hint (mapped to HTTP `503` on errno `3024`) and defaulting the UI to `GOPENS` (`17.24 ms`), worst-case wildcard queries cannot exhaust the 5-connection pool on `db.t4g.micro`.
