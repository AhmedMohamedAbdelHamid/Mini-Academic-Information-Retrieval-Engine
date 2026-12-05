"""Ties the index, query processors and rankers together for the API and scripts."""
import re
import threading
import time
from functools import lru_cache

from .boolean import BooleanEvaluator, QueryError
from .corpus import load_documents
from .index import Config, InvertedIndex
from .phrase import phrase_search
from .preprocess import TOKEN_RE, normalise, stem
from .ranking import bm25_scores, top_k
from .semantic import SemanticIndex

MODES = ("boolean", "phrase", "bm25", "semantic", "hybrid")
_lock = threading.Lock()


@lru_cache(maxsize=4)
def _build(remove_stopwords: bool, stemming: bool) -> InvertedIndex:
    return InvertedIndex(load_documents(), Config(remove_stopwords, stemming))


def get_index(remove_stopwords=True, stemming=True) -> InvertedIndex:
    with _lock:
        return _build(bool(remove_stopwords), bool(stemming))


def clear_indexes():
    with _lock:
        _build.cache_clear()


@lru_cache(maxsize=1)
def get_semantic() -> SemanticIndex:
    return SemanticIndex()


def snippet(index, doc, terms, width=260) -> str:
    """Window of the abstract containing the most query terms."""
    text = doc.text
    wanted = frozenset(terms)
    hits = []
    for match in re.finditer(r"[^\W_]+", text):
        token = normalise(match.group())
        if (stem(token) if index.config.stemming else token) in wanted:
            hits.append(match.start())
    start = 0
    if hits:
        best = max(hits, key=lambda h: sum(1 for x in hits if h <= x < h + width - 60))
        start = max(0, best - 60)
        if start:
            start = text.find(" ", start) + 1
    piece = text[start:start + width]
    return ("… " if start else "") + piece + (" …" if start + width < len(text) else "")


def matched_words(index, text, terms) -> list[str]:
    """Surface words of `text` that match a query term (the UI highlights these)."""
    wanted = frozenset(terms)
    found = {}
    for match in re.finditer(r"[^\W_]+", text):
        word = match.group()
        for token in TOKEN_RE.findall(normalise(word)):
            if (stem(token) if index.config.stemming else token) in wanted:
                found[word.lower()] = True
    return list(found)


def rank(index, query: str, mode: str, k: int) -> list[tuple[int, float]]:
    terms = [t for t, _ in index.terms_of(query)]
    if mode == "bm25":
        return top_k(bm25_scores(index, terms), k)
    if mode == "semantic":
        return get_semantic().search(query, k)
    if mode == "hybrid":  # reciprocal rank fusion of the two rankings
        fused: dict[int, float] = {}
        for ranking in (top_k(bm25_scores(index, terms), 100), get_semantic().search(query, 100)):
            for position, (doc_id, _) in enumerate(ranking, 1):
                fused[doc_id] = fused.get(doc_id, 0.0) + 1 / (60 + position)
        return top_k(fused, k)
    raise QueryError(f"Unknown ranking mode: {mode}")


def search(query: str, mode="boolean", limit=10, offset=0, sort="docid", use_skips=False,
           skip_strategy="sqrt", remove_stopwords=True, stemming=True) -> dict:
    if mode not in MODES:
        raise QueryError(f"Unknown search mode: {mode}")
    if not query.strip():
        raise QueryError("Empty query.")
    index = get_index(remove_stopwords, stemming)
    started = time.perf_counter()
    extra: dict = {}
    scores: dict[int, float] = {}
    positions: dict[int, list[int]] = {}

    if mode == "boolean":
        found = BooleanEvaluator(index, use_skips, skip_strategy).search(query)
        ids, terms = found["doc_ids"], found["terms"]
        extra = {k: found[k] for k in ("comparisons", "plan", "ignored")}
    elif mode == "phrase":
        positions = phrase_search(index, query.strip().strip('"'))
        ids = sorted(positions)
        terms = [t for t, _ in index.terms_of(query)]
    else:
        ranked = rank(index, query, mode, 100)
        ids, scores = [d for d, _ in ranked], dict(ranked)
        terms = [t for t, _ in index.terms_of(query)]

    if mode in ("boolean", "phrase") and sort == "relevance":
        scores = bm25_scores(index, terms, restrict=ids)
        ids = sorted(ids, key=lambda d: (-scores.get(d, 0.0), d))
    elapsed = (time.perf_counter() - started) * 1000

    results = []
    for doc_id in ids[offset:offset + limit]:
        doc = index.documents[doc_id]
        text = snippet(index, doc, terms)
        results.append({
            "doc_id": doc_id, "title": doc.title, "snippet": text,
            "highlight": matched_words(index, doc.title + " " + text, terms),
            "score": round(scores[doc_id], 4) if doc_id in scores else None,
            "positions": positions.get(doc_id),
        })
    return {"query": query, "mode": mode, "total": len(ids), "offset": offset,
            "time_ms": round(elapsed, 3), "terms": terms, "results": results, **extra}
