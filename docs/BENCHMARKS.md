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
- **Elapsed wall-clock time:** `23.10 s`
- **Sustained throughput:** `12,009.7 rows/sec`

---

## Part A — MySQL 8.0 `EXPLAIN ANALYZE` (Indexed vs `IGNORE INDEX`)

Each query was warmed once and timed across 5 consecutive runs; medians and real `EXPLAIN ANALYZE` operator metrics are reported below.

| Query Scenario | Indexed Median (ms) | Unindexed Baseline (ms) | Speedup / Notes |
|---|---|---|---|
| **Q1:** `/recommender/` (`category='GOPENS'`, `division='Pune Division'`, `percentile <= 95.0`) | **22.94 ms** | 115.07 ms | **5.0× faster** (`1,796` rows joined vs `277,424` full scan) |
| **Q2:** `/recommender/` full wildcard (`category=All`, `branch=All`, `division=All`) | **1,448.73 ms** | 1,265.38 ms | ~60% selectivity (`165,459` rows aggregated into `2,260` branches) |
| **Q3:** `/trends/` (`branch_code='0100219110'`, `category='GOPENS'`) | **1.99 ms** | 92.04 ms | **46.3× faster** (`13` rows via `ix_admission_cutoffs_trends` vs `277,424` scan) |
| **Q4:** Pagination on Q1: `COUNT(*) OVER()` vs 2-query (`SELECT` + `COUNT(*)`) | **22.94 ms** | 25.13 ms (2-query) | **1 DB round-trip** vs 2 (~8.7% faster, half the round-trips) |

### Key `EXPLAIN ANALYZE` Plan Snippets

**Q1 (Indexed — `22.94 ms` median):**
```text
-> Limit: 20 row(s)  (actual time=22.5..22.5 rows=20 loops=1)
    -> Window aggregate with buffering: count(0) OVER ()  (actual time=21.9..22.2 rows=245 loops=1)
        -> Nested loop inner join  (actual time=0.176..13.3 rows=1796 loops=1)
            -> Index lookup on c using ix_colleges_division (division='Pune Division')  (actual time=0.0562..0.348 rows=140 loops=1)
            -> Index lookup on b using ix_branches_college_code (college_code=c.college_code)  (rows=6.13 loops=140)
            -> Index lookup on ac using ix_admission_cutoffs_trends (branch_code=b.branch_code, category='GOPENS', admission_stage='I'), with index condition: (ac.admission_year in (2025,2024))  (rows=2.09 loops=858)
```

**Q1 (`IGNORE INDEX` Baseline — `115.07 ms` median):**
```text
-> Filter: ((ac.category = 'GOPENS') and (ac.admission_stage = 'I') and (ac.admission_year in (2025,2024)))  (actual time=41.2..109 rows=4681 loops=1)
    -> Table scan on ac  (cost=27914 rows=276181) (actual time=0.121..83.9 rows=277424 loops=1)
```

**Q3 (Indexed — `1.99 ms` median):**
```text
-> Sort: admission_cutoffs.admission_year, admission_cutoffs.cap_round, admission_cutoffs.`level`  (actual time=0.0872..0.0881 rows=13 loops=1)
    -> Index lookup on admission_cutoffs using ix_admission_cutoffs_trends (branch_code='0100219110', category='GOPENS', admission_stage='I')  (actual time=0.0627..0.0665 rows=13 loops=1)
```

**Why Q2 (`category=All, branch=All, division=All`) takes ~1.45s:**
When all three filters are wildcards, Stage I records for the latest two years (`2024–2025`) span `165,459` of `277,424` rows (~60% of the table). Although `ix_admission_cutoffs_recommender` serves as a covering index scan (`84.1 ms` for `267,850` Stage I entries), MySQL still aggregates all `165,459` rows into `2,260` branch groups inside a temporary table (`~1.4s`). This is why the frontend defaults to `GOPENS` and advises users to select their exact category rather than `All`.

---

## Part B — Concurrent Async HTTP Load Test (25 Concurrent Clients)

Executed with `httpx.AsyncClient` at `concurrency=25`, `250` requests per endpoint (`1,000` total requests) against single-worker Uvicorn (`DB_POOL_SIZE=2`, `DB_MAX_OVERFLOW=3`):

| Endpoint & Query | Requests | Errors | Throughput (req/s) | p50 (ms) | p95 (ms) | p99 (ms) |
|---|---|---|---|---|---|---|
| `GET /catalog/filters` (warm 600s cache) | 250 | `0 (0.0%)` | `236.6` | `79.30` | `235.83` | `341.54` |
| `GET /recommender/?percentile=95.5000000&category=GOPENS&division=Pune%20Division&page_size=20` | 250 | `0 (0.0%)` | `91.9` | `255.72` | `468.62` | `534.32` |
| `GET /recommender/?percentile=95.5000000&category=GOPENS&search=Pune&institute_type=Autonomous&page_size=20` | 250 | `0 (0.0%)` | `76.4` | `240.89` | `810.36` | `988.10` |
| `GET /trends/?branch_code=0100219110&category=GOPENS` | 250 | `0 (0.0%)` | `121.4` | `151.55` | `493.03` | `665.65` |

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
