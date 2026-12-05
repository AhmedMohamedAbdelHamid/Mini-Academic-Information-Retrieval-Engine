"""Efficiency experiments: standard versus skip-pointer intersection, and scaling."""
import gc
import random
import statistics
import time

from .corpus import load_documents
from .index import Config, InvertedIndex
from .postings import build_skips, intersect, intersect_skip

BANDS = {"short": (5, 49), "medium": (50, 299), "long": (300, 10**9)}


def sample_queries(index, count=90, seed=42) -> list[tuple[str, str, str]]:
    """Stratified (term1, term2, category) pairs over short/medium/long postings lists."""
    rng = random.Random(seed)
    pools = {name: sorted(t for t, p in index.postings.items()
                          if lo <= len(p) <= hi and t.isalpha())
             for name, (lo, hi) in BANDS.items()}
    categories = [("short", "short"), ("short", "medium"), ("short", "long"),
                  ("medium", "medium"), ("medium", "long"), ("long", "long")]
    chosen, seen, i = [], set(), 0
    while len(chosen) < count and i < count * 20:
        a, b = categories[i % len(categories)]
        i += 1
        t1, t2 = rng.choice(pools[a]), rng.choice(pools[b])
        key = tuple(sorted((t1, t2)))
        if t1 != t2 and key not in seen:
            seen.add(key)
            chosen.append((t1, t2, f"{a}-{b}"))
    return chosen


def _time_ms(fn, loops) -> float:
    started = time.perf_counter_ns()
    for _ in range(loops):
        fn()
    return (time.perf_counter_ns() - started) / loops / 1e6


def measure_pair(index, t1, t2, strategy="sqrt", repeats=7, loops=20) -> dict:
    """Median over `repeats` batches of `loops` runs. Skip tables are built beforehand.

    The order of the two algorithms alternates between batches to reduce drift.
    """
    p1, p2 = index.get(t1), index.get(t2)
    s1, s2 = build_skips(len(p1), strategy), build_skips(len(p2), strategy)
    out_a, comp_a = intersect(p1, p2)
    out_b, comp_b = intersect_skip(p1, p2, s1, s2)
    if out_a != out_b:
        raise AssertionError(f"skip intersection differs for {t1} AND {t2}")
    standard = lambda: intersect(p1, p2)
    skipping = lambda: intersect_skip(p1, p2, s1, s2)
    times_a, times_b = [], []
    for r in range(repeats):
        order = [(standard, times_a), (skipping, times_b)]
        for fn, bucket in order if r % 2 == 0 else reversed(order):
            bucket.append(_time_ms(fn, loops))
    return {"query": f"{t1} AND {t2}", "len1": len(p1), "len2": len(p2), "matches": len(out_a),
            "standard_comparisons": comp_a, "skip_comparisons": comp_b,
            "standard_ms": statistics.median(times_a), "skip_ms": statistics.median(times_b)}


def summarise(rows) -> dict:
    def mean(key, subset):
        return sum(r[key] for r in subset) / len(subset)

    def block(subset):
        keys = ("standard_comparisons", "skip_comparisons", "standard_ms", "skip_ms")
        out = {k: mean(k, subset) for k in keys}
        out["queries"] = len(subset)
        out["fewer_comparisons"] = sum(r["skip_comparisons"] < r["standard_comparisons"] for r in subset)
        out["faster"] = sum(r["skip_ms"] < r["standard_ms"] for r in subset)
        return out

    categories = {}
    for row in rows:
        categories.setdefault(row.get("category", "custom"), []).append(row)
    return {"overall": block(rows), "by_category": {k: block(v) for k, v in categories.items()}}


def run_efficiency(index, count=90, strategy="sqrt", repeats=7, loops=20, seed=42,
                   pairs=None) -> dict:
    pairs = pairs or sample_queries(index, count, seed)
    enabled = gc.isenabled()
    gc.disable()
    try:
        rows = []
        for t1, t2, category in pairs:
            row = measure_pair(index, t1, t2, strategy, repeats, loops)
            row["category"] = category
            rows.append(row)
    finally:
        if enabled:
            gc.enable()
    return {"strategy": strategy, "repeats": repeats, "loops": loops, "seed": seed,
            "rows": rows, "summary": summarise(rows)}


def run_scaling(sizes=(500, 1000, 2000, 3500, 5183), config=Config(), repeats=3) -> list[dict]:
    """Build time is the median of `repeats` builds, after one build to warm the stem cache."""
    documents = load_documents()
    InvertedIndex(documents, config)
    out = []
    enabled = gc.isenabled()
    try:
        for size in sizes:
            times = []
            for _ in range(repeats):
                gc.collect()
                gc.disable()
                index = InvertedIndex(documents[:size], config)
                gc.enable()
                times.append(index.build_seconds)
            sizes_bytes = index.size_bytes()
            out.append({"documents": len(index.all_ids), "build_seconds": statistics.median(times),
                        "vocabulary": len(index.postings), "tokens": index.total_tokens,
                        "inverted_bytes": sizes_bytes["inverted_compact"],
                        "positional_bytes": sizes_bytes["positional_compact"]})
    finally:
        if enabled:
            gc.enable()
        else:
            gc.disable()
    return out
