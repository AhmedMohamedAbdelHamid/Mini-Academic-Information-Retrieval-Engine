"""Reproduce every number and figure in the report: python scripts/run_experiments.py"""
import csv
import json
import platform
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from ir import engine, evaluation, experiments, testcases  # noqa: E402
from ir.postings import SKIP_STRATEGIES  # noqa: E402

OUT = ROOT / "results"
FIG = OUT / "figures"
BLUE, ORANGE = "#2a78d6", "#eb6834"


def write_csv(name, rows):
    keys = list(dict.fromkeys(k for r in rows for k in r))
    with open(OUT / name, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=keys)
        writer.writeheader()
        writer.writerows(rows)


def save(name):
    plt.tight_layout()
    plt.savefig(FIG / f"{name}.png", dpi=150)
    plt.close()


def grouped(ax, labels, a, b, names):
    x = range(len(labels))
    ax.bar([i - 0.2 for i in x], a, 0.38, label=names[0], color=BLUE)
    ax.bar([i + 0.2 for i in x], b, 0.38, label=names[1], color=ORANGE, hatch="//")
    ax.set_xticks(list(x), labels)
    ax.legend(frameon=False)
    ax.spines[["top", "right"]].set_visible(False)


def main():
    FIG.mkdir(parents=True, exist_ok=True)
    index = engine.get_index()

    configs = []
    for stop, stem in [(True, True), (True, False), (False, True), (False, False)]:
        idx = engine.get_index(stop, stem)
        s = idx.stats()
        mean = evaluation.evaluate(idx, "bm25")["mean"]
        configs.append({"remove_stopwords": stop, "stemming": stem, "documents": s["documents"],
                        "vocabulary": s["vocabulary"], "indexed_tokens": s["indexed_tokens"],
                        "postings": s["postings"], **s["size_bytes"],
                        "build_seconds": s["build_seconds"], "bm25_recall@10": mean["recall"],
                        "bm25_mrr@10": mean["mrr"], "bm25_ndcg@10": mean["ndcg"]})
    write_csv("index_stats.csv", configs)

    eff = experiments.run_efficiency(index, count=90, repeats=9, loops=30)
    write_csv("efficiency.csv", eff["rows"])

    strategies = []
    for strategy in SKIP_STRATEGIES:
        o = experiments.run_efficiency(index, count=90, strategy=strategy)["summary"]["overall"]
        strategies.append({"strategy": strategy, **o})
    write_csv("skip_strategies.csv", strategies)

    summary, per_query = [], []
    for system in evaluation.SYSTEMS:
        r = evaluation.evaluate(index, system, "test", 10)
        summary.append({"system": system, "label": r["label"], "queries": r["queries"], **r["mean"]})
        per_query += r["rows"]
    write_csv("effectiveness_summary.csv", summary)
    write_csv("effectiveness_per_query.csv", per_query)

    scaling = experiments.run_scaling()
    write_csv("scaling.csv", scaling)

    tests = testcases.run(index)
    write_csv("test_cases.csv", tests)

    cats = eff["summary"]["by_category"]
    fig, ax = plt.subplots(figsize=(8, 4))
    grouped(ax, list(cats), [v["standard_ms"] for v in cats.values()],
            [v["skip_ms"] for v in cats.values()], ["Standard", "Skip pointers"])
    ax.set(title="Average query processing time", ylabel="milliseconds", xlabel="posting-list lengths")
    save("time_by_category")

    fig, ax = plt.subplots(figsize=(8, 4.5))
    x = [r["len1"] + r["len2"] for r in eff["rows"]]
    ax.scatter(x, [r["standard_comparisons"] for r in eff["rows"]], s=22, color=BLUE, label="Standard")
    ax.scatter(x, [r["skip_comparisons"] for r in eff["rows"]], s=26, marker="s", facecolors="none",
               edgecolors=ORANGE, label="Skip pointers")
    ax.set(title="Comparisons vs posting-list length", xlabel="len(P1) + len(P2)",
           ylabel="document-ID comparisons")
    ax.legend(frameon=False)
    ax.spines[["top", "right"]].set_visible(False)
    save("comparisons_vs_length")

    fig, ax = plt.subplots(figsize=(9, 4.5))
    grouped(ax, [s["system"].replace("bool_", "") for s in summary], [s["precision"] for s in summary],
            [s["recall"] for s in summary], ["Precision", "Recall"])
    ax.set(title="Effectiveness on 300 SciFact test queries (ranked systems at k=10)", ylim=(0, 1.15))
    save("effectiveness")

    fig, axes = plt.subplots(1, 2, figsize=(10, 4))
    n = [r["documents"] for r in scaling]
    axes[0].plot(n, [r["build_seconds"] for r in scaling], "o-", color=BLUE)
    axes[0].set(title="Indexing time", xlabel="documents", ylabel="seconds", ylim=0)
    axes[1].plot(n, [r["inverted_bytes"] / 2**20 for r in scaling], "o-", color=BLUE, label="Inverted")
    axes[1].plot(n, [r["positional_bytes"] / 2**20 for r in scaling], "s--", color=ORANGE, label="Positional")
    axes[1].set(title="Compact index size", xlabel="documents", ylabel="MB", ylim=0)
    axes[1].legend(frameon=False)
    save("scaling")

    meta = {"python": platform.python_version(), "machine": platform.machine(),
            "system": platform.system(), "efficiency": eff["summary"]}
    (OUT / "experiment_summary.json").write_text(json.dumps(meta, indent=2))
    print(json.dumps({"configs": configs, "strategies": strategies, "summary": summary,
                      "efficiency": eff["summary"], "tests": [(t["query"], t["matches"], t["passed"]) for t in tests]},
                     default=str))


if __name__ == "__main__":
    main()
