"""BM25 ranking (an extension beyond the required unranked retrieval)."""
import heapq

K1, B = 1.2, 0.75


def bm25_scores(index, terms, restrict=None) -> dict[int, float]:
    allowed = None if restrict is None else frozenset(restrict)
    scores: dict[int, float] = {}
    for term in terms:
        by_doc = index.positions.get(term)
        if not by_doc:
            continue
        idf = index.idf(term)
        for doc_id, where in by_doc.items():
            if allowed is not None and doc_id not in allowed:
                continue
            tf = len(where)
            norm = K1 * (1 - B + B * index.doc_length[doc_id] / index.avg_length)
            scores[doc_id] = scores.get(doc_id, 0.0) + idf * tf * (K1 + 1) / (tf + norm)
    return scores


def top_k(scores: dict[int, float], k: int) -> list[tuple[int, float]]:
    return heapq.nsmallest(k, scores.items(), key=lambda kv: (-kv[1], kv[0]))
