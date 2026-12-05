"""Section 12 minimum test cases, each checked against a brute-force oracle."""
from .boolean import BooleanEvaluator
from .phrase import phrase_search
from .preprocess import analyze

CASES = [
    ("Single term", "robot", "Documents containing the processed term",
     lambda h: h("robot")),
    ("AND", "medical AND image", "Intersection of postings lists",
     lambda h: h("medical") and h("image")),
    ("OR", "robot OR vision", "Union without duplicate IDs",
     lambda h: h("robot") or h("vision")),
    ("NOT", "NOT medical NOT MRI", "Documents containing neither term",
     lambda h: not h("medical") and not h("MRI")),
    ("AND NOT", "MRI NOT medical", "MRI documents without 'medical'",
     lambda h: h("MRI") and not h("medical")),
    ("Multi-operator", "deep AND learning NOT survey", "NOT, then AND, then OR",
     lambda h: h("deep") and h("learning") and not h("survey")),
    ("Exact phrase", '"deep learning"', "Adjacent positions, not co-occurrence", None),
    ("Exact phrase", '"stem cells"', "Adjacent positions (a phrase that does occur)", None),
    ("No result", "zzzrareterm AND unrelatedterm", "Empty result without failure",
     lambda h: h("zzzrareterm") and h("unrelatedterm")),
]


def run(index) -> list[dict]:
    remove, stemming = index.config.remove_stopwords, index.config.stemming
    streams = {i: [[t for t, _ in analyze(part, remove, stemming)] for part in (d.title, d.text)]
               for i, d in index.documents.items()}
    sets = {i: frozenset(a) | frozenset(b) for i, (a, b) in streams.items()}
    out = []
    for name, query, expected, predicate in CASES:
        got = BooleanEvaluator(index).search(query)["doc_ids"]
        if predicate is None:
            words = [t for t, _ in analyze(query, remove, stemming)]
            oracle = [i for i, parts in streams.items()
                      if any(p[j:j + len(words)] == words for p in parts for j in range(len(p)))]
        else:
            def has(word, doc_id):
                return analyze(word, remove, stemming)[0][0] in sets[doc_id]
            oracle = [i for i in sets if predicate(lambda w: has(w, i))]
        out.append({"category": name, "query": query, "expected": expected,
                    "matches": len(got), "oracle_matches": len(oracle),
                    "sample": got[:5], "passed": got == oracle})
    return out


def phrase_vs_and(index, phrase: str, limit=8) -> dict:
    """Documents containing all the words, split into true phrase hits and co-occurrences."""
    terms = [t for t, _ in index.terms_of(phrase)]
    if not terms:
        return {"phrase": phrase, "and_total": 0, "phrase_total": 0, "matched": [], "rejected": []}
    both = BooleanEvaluator(index).search(
        " AND ".join(f'"{t}"' if t.upper() in ("AND", "OR", "NOT") else t for t in phrase.split()
                     if index.terms_of(t)))["doc_ids"]
    hits = phrase_search(index, phrase)

    def row(doc_id):
        return {"doc_id": doc_id, "title": index.documents[doc_id].title,
                "positions": {t: index.positions[t][doc_id][:12]
                              for t in terms if doc_id in index.positions.get(t, {})}}

    return {"phrase": phrase, "and_total": len(both), "phrase_total": len(hits),
            "matched": [row(d) for d in sorted(hits)[:limit]],
            "rejected": [row(d) for d in both if d not in hits][:limit]}
