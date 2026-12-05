"""Retrieval effectiveness: Precision, Recall, F1 (plus MRR and nDCG for rankings)."""
import math
from functools import lru_cache

from .boolean import BooleanEvaluator
from .corpus import load_queries, load_qrels
from .engine import rank

SYSTEMS = {
    "bool_and_all": "Boolean: AND of all query terms",
    "bool_and_rare3": "Boolean: AND of the 3 rarest query terms",
    "bool_and_rare2": "Boolean: AND of the 2 rarest query terms",
    "bool_or_all": "Boolean: OR of all query terms",
    "bm25": "Ranked: BM25",
    "semantic": "Semantic: MiniLM cosine",
    "hybrid": "Hybrid: BM25 + semantic (RRF)",
}
RANKED = ("bm25", "semantic", "hybrid")


def prf(retrieved, relevant) -> dict:
    hits = sum(1 for d in retrieved if d in relevant)
    precision = hits / len(retrieved) if retrieved else 0.0
    recall = hits / len(relevant) if relevant else 0.0
    f1 = 2 * precision * recall / (precision + recall) if hits else 0.0
    return {"retrieved": len(retrieved), "relevant": len(relevant), "hits": hits,
            "precision": precision, "recall": recall, "f1": f1}


def boolean_query(index, text: str, system: str) -> str:
    """Turn a natural-language claim into a Boolean query automatically."""
    words, seen = [], set()
    for word in text.replace("(", " ").replace(")", " ").replace('"', " ").split():
        for token, _ in index.terms_of(word):
            if token not in seen and index.df(token):
                seen.add(token)
                words.append((index.df(token), token, word))
    if system in ("bool_and_rare2", "bool_and_rare3"):
        words = sorted(words)[: int(system[-1])]
    joiner = " OR " if system == "bool_or_all" else " AND "
    # lower-case so that words such as "not" are never read as operators
    parts = [w.lower() for _, _, w in words]
    return joiner.join(f'"{p}"' if p in ("and", "or", "not") else p for p in parts)


def retrieve(index, text: str, system: str, k: int) -> list[int]:
    if system in RANKED:
        return [d for d, _ in rank(index, text, system, k)]
    query = boolean_query(index, text, system)[:5000]
    if not query:
        return []
    evaluator = BooleanEvaluator(index)
    try:
        return evaluator.search(query)["doc_ids"]
    except ValueError:
        return []


def ranking_measures(retrieved, relevant) -> dict:
    mrr = next((1 / i for i, d in enumerate(retrieved, 1) if d in relevant), 0.0)
    dcg = sum(1 / math.log2(i + 1) for i, d in enumerate(retrieved, 1) if d in relevant)
    ideal = sum(1 / math.log2(i + 1) for i in range(1, min(len(relevant), len(retrieved)) + 1))
    return {"mrr": mrr, "ndcg": dcg / ideal if ideal else 0.0}


def evaluate(index, system: str, split="test", k=10, limit=None) -> dict:
    """Macro-average over the judged queries. Ranked systems are cut at k."""
    queries, qrels = load_queries(), load_qrels(split)
    rows = []
    for qid in sorted(qrels)[:limit]:
        got = retrieve(index, queries[qid], system, k)
        row = {"query_id": qid, "system": system, **prf(got, qrels[qid])}
        if system in RANKED:
            row.update(ranking_measures(got, qrels[qid]))
        rows.append(row)
    keys = ["precision", "recall", "f1", "retrieved"] + (["mrr", "ndcg"] if system in RANKED else [])
    mean = {key: sum(r[key] for r in rows) / len(rows) for key in keys}
    mean["empty_results"] = sum(1 for r in rows if not r["retrieved"])
    return {"system": system, "label": SYSTEMS[system], "queries": len(rows),
            "k": k if system in RANKED else None, "mean": mean, "rows": rows}
