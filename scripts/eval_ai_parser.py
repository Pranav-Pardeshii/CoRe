"""Golden evaluation harness for MHT-CET natural-language search parsing.

Usage (PowerShell):
  uv run python scripts/eval_ai_parser.py --mode basic
  uv run python scripts/eval_ai_parser.py --mode basic --dataset scripts/eval_queries_holdout.json
  uv run python scripts/eval_ai_parser.py --mode groq --limit 10
  uv run python scripts/eval_ai_parser.py --mode groq --limit 10 --model openai/gpt-oss-120b
"""

import argparse
import asyncio
import csv
import json
import os
import statistics
import sys
import time
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.app.core.config import Settings  # noqa: E402
from backend.app.modules.ai_search.groq_client import GroqClient  # noqa: E402
from backend.app.modules.ai_search.resolver import (  # noqa: E402
    basic_parse_query,
    resolve_extraction,
)
from backend.app.modules.catalog.institute_types import (  # noqa: E402
    extract_available_institute_types,
)
from backend.app.modules.catalog.schemas import CatalogFiltersResponse  # noqa: E402


def _load_catalog_from_csv() -> CatalogFiltersResponse:
    csv_path = REPO_ROOT / "cutoffs_flat.csv"
    if not csv_path.exists():
        csv_path = REPO_ROOT / "data" / "sample_cutoffs.csv"
    if not csv_path.exists():
        raise FileNotFoundError("Neither cutoffs_flat.csv nor data/sample_cutoffs.csv found.")

    years_set: set[int] = set()
    rows: list[tuple[int, str, str, str, str, str, str]] = []
    with csv_path.open(encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            year = int(row["year"])
            years_set.add(year)
            rows.append(
                (
                    year,
                    row.get("stage", ""),
                    row.get("category", ""),
                    row.get("branch_name", ""),
                    row.get("division", ""),
                    row.get("level", ""),
                    row.get("status", ""),
                )
            )
    all_years = sorted(years_set, reverse=True)
    active_years = set(all_years[:2])
    cats: set[str] = set()
    branches: set[str] = set()
    divisions: set[str] = set()
    levels: set[str] = set()
    statuses: set[str] = set()
    for year, stage, cat, branch, div, level, status in rows:
        if div:
            divisions.add(div)
        if status:
            statuses.add(status)
        if year in active_years and stage == "I":
            if cat:
                cats.add(cat)
            if branch:
                branches.add(branch)
            if level:
                levels.add(level)
    return CatalogFiltersResponse(
        categories=sorted(cats),
        branches=sorted(branches),
        divisions=sorted(divisions),
        years=all_years,
        levels=sorted(levels),
        institute_types=extract_available_institute_types(statuses),
    )


def _p95(values: list[float]) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = max(0, min(len(ordered) - 1, int(round(0.95 * (len(ordered) - 1)))))
    return ordered[idx]


def _build_eval_settings(model: str | None) -> Settings:
    api_key = os.getenv("CORE_GROQ_API_KEY") or os.getenv("GROQ_API_KEY")
    models = [model] if model else ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b"]
    return Settings(
        _env_file=REPO_ROOT / "backend" / ".env",  # type: ignore[call-arg]
        DB_HOST=os.getenv("CORE_DB_HOST", "localhost"),
        DB_USER=os.getenv("CORE_DB_USER", "eval_user"),
        DB_PASS=os.getenv("CORE_DB_PASS", "eval_pass"),
        DB_NAME=os.getenv("CORE_DB_NAME", "core_test"),
        SECRET_KEY=os.getenv("CORE_SECRET_KEY", "eval-harness-placeholder-secret-32chars"),
        GROQ_API_KEY=api_key,
        GROQ_MODELS=models,
    )


async def run_eval(
    *,
    mode: str,
    limit: int | None,
    model: str | None,
    queries_path: Path,
) -> int:
    catalog = _load_catalog_from_csv()
    cases: list[dict[str, Any]] = json.loads(queries_path.read_text(encoding="utf-8"))
    if limit is not None:
        cases = cases[: max(0, limit)]

    valid_cats = set(catalog.categories)
    valid_branches = set(catalog.branches)
    valid_divs = set(catalog.divisions)

    pct_hits = 0
    cat_recall_sum = 0.0
    cat_total = 0
    branch_recall_sum = 0.0
    branch_total = 0
    div_hits = 0
    inst_hits = 0
    invalid_values_found = 0
    latencies_ms: list[float] = []
    source_counts: dict[str, int] = {"ai": 0, "basic": 0}

    settings = _build_eval_settings(model) if mode == "groq" else None
    if mode == "groq" and (settings is None or not settings.GROQ_API_KEY):
        print("ERROR: CORE_GROQ_API_KEY is not set; cannot run --mode groq.", file=sys.stderr)
        return 1

    async with GroqClient() as groq:
        for case in cases:
            query: str = case["query"]
            expected: dict[str, Any] = case["expected"]

            start = time.monotonic()
            if mode == "groq" and settings is not None:
                raw, _used, _ms = await groq.extract_filters(
                    query,
                    settings=settings,
                    models=[model] if model else None,
                )
                if raw is not None:
                    parsed, clarifications, _matched = resolve_extraction(
                        raw,
                        catalog,
                        query_text=query,
                    )
                    source = "ai"
                else:
                    fallback = basic_parse_query(query, catalog)
                    parsed = fallback.parsed
                    clarifications = fallback.clarifications
                    source = "basic"
            else:
                res = basic_parse_query(query, catalog)
                parsed = res.parsed
                clarifications = res.clarifications
                source = "basic"

            elapsed_ms = (time.monotonic() - start) * 1000.0
            latencies_ms.append(elapsed_ms)
            source_counts[source] = source_counts.get(source, 0) + 1

            # Verify zero hallucinated catalog values leak past resolver
            for cat in parsed.categories:
                if cat not in valid_cats:
                    invalid_values_found += 1
            for br in parsed.branches:
                if br not in valid_branches:
                    invalid_values_found += 1
            if parsed.division is not None and parsed.division not in valid_divs:
                invalid_values_found += 1

            # Field checks
            exp_pct = expected.get("percentile")
            pct_ok = parsed.percentile == exp_pct or (
                isinstance(exp_pct, (int, float))
                and isinstance(parsed.percentile, float)
                and abs(parsed.percentile - float(exp_pct)) < 1e-5
            )
            if pct_ok:
                pct_hits += 1

            exp_cats: list[str] = expected.get("categories", [])
            if exp_cats:
                cat_total += 1
                hits = sum(1 for c in exp_cats if c in parsed.categories)
                cat_recall_sum += hits / len(exp_cats)

            exp_branches_all: list[str] = expected.get("branches_all_terms", [])
            exp_branches_any: list[str] = expected.get("branches_any", [])
            if exp_branches_all:
                branch_total += 1
                hits = sum(1 for b in exp_branches_all if b in parsed.branches)
                branch_recall_sum += hits / len(exp_branches_all)
            elif exp_branches_any:
                branch_total += 1
                branch_recall_sum += (
                    1.0 if any(b in parsed.branches for b in exp_branches_any) else 0.0
                )

            div_ok = parsed.division == expected.get("division")
            if div_ok:
                div_hits += 1

            inst_ok = parsed.institute_type == expected.get("institute_type")
            if inst_ok:
                inst_hits += 1

            exp_branches_excluded: list[str] = expected.get("branches_excluded", [])
            excluded_hits = [b for b in exp_branches_excluded if b in parsed.branches]

            exp_sort = expected.get("sort_by")
            sort_ok = exp_sort is None or parsed.sort_by == exp_sort

            status_flags = []
            if not pct_ok:
                status_flags.append(f"pct={parsed.percentile}!={exp_pct}")
            if exp_cats and any(c not in parsed.categories for c in exp_cats):
                status_flags.append(f"cats={parsed.categories}!={exp_cats}")
            if excluded_hits:
                status_flags.append(f"excluded_present={excluded_hits}")
            if not div_ok:
                status_flags.append(f"div={parsed.division}!={expected.get('division')}")
            if not inst_ok:
                status_flags.append(
                    f"inst={parsed.institute_type}!={expected.get('institute_type')}"
                )
            if not sort_ok:
                status_flags.append(f"sort={parsed.sort_by}!={exp_sort}")
            if expected.get("search_is_null") and parsed.search is not None:
                status_flags.append(f"search_not_null={parsed.search!r}")
            search_contains = expected.get("search_contains")
            if search_contains and (
                parsed.search is None or search_contains.lower() not in parsed.search.lower()
            ):
                status_flags.append(f"search={parsed.search!r}")

            tag = "OK" if not status_flags else "MISS(" + ", ".join(status_flags) + ")"
            print(
                f"[{case['id']}] src={source:5s} {elapsed_ms:6.1f}ms {tag} | "
                f"clarifications={len(clarifications)}"
            )

    total = max(1, len(cases))
    median_ms = statistics.median(latencies_ms) if latencies_ms else 0.0
    p95_ms = _p95(latencies_ms)
    print("\n--- Eval Summary ---")
    print(f"Mode: {mode} | Queries: {len(cases)} | Sources: {source_counts}")
    print(f"Percentile exact accuracy : {pct_hits}/{len(cases)} ({pct_hits / total:.1%})")
    if cat_total:
        print(f"Category recall           : {cat_recall_sum / cat_total:.1%} (n={cat_total})")
    if branch_total:
        print(
            f"Branch recall             : {branch_recall_sum / branch_total:.1%} (n={branch_total})"
        )
    print(f"Division exact accuracy   : {div_hits}/{len(cases)} ({div_hits / total:.1%})")
    print(f"Institute type accuracy   : {inst_hits}/{len(cases)} ({inst_hits / total:.1%})")
    print(f"Invalid-value rejections  : {invalid_values_found} leaked (must be 0)")
    print(f"Latency median / p95      : {median_ms:.2f} ms / {p95_ms:.2f} ms")
    return 0 if invalid_values_found == 0 else 2


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Evaluate MHT-CET natural-language search parsing."
    )
    parser.add_argument("--mode", choices=["basic", "groq"], default="basic")
    parser.add_argument("--limit", type=int, default=None, help="Limit number of eval queries.")
    parser.add_argument("--model", type=str, default=None, help="Override Groq model ID.")
    parser.add_argument(
        "--dataset",
        "--queries",
        dest="queries",
        type=Path,
        default=REPO_ROOT / "scripts" / "eval_queries.json",
        help="Path to golden or holdout query JSON file.",
    )
    args = parser.parse_args()
    exit_code = asyncio.run(
        run_eval(
            mode=args.mode,
            limit=args.limit,
            model=args.model,
            queries_path=args.queries,
        )
    )
    raise SystemExit(exit_code)


if __name__ == "__main__":
    main()
