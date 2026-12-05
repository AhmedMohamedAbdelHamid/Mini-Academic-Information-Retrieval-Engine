"""Tasks 2 and 6 - dictionary, inverted index and positional index."""
import math
import sys
import time
from dataclasses import dataclass

from .corpus import Document
from .preprocess import analyze
from .postings import build_skips

# Positions skipped between title and abstract so a phrase cannot span the two fields.
FIELD_GAP = 100


@dataclass(frozen=True)
class Config:
    remove_stopwords: bool = True
    stemming: bool = True


class InvertedIndex:
    def __init__(self, documents, config: Config = Config()):
        started = time.perf_counter()
        self.config = config
        self.documents: dict[int, Document] = {}
        self.postings: dict[str, list[int]] = {}              # term -> ordered doc IDs
        self.positions: dict[str, dict[int, list[int]]] = {}  # term -> doc -> positions
        self.doc_length: dict[int, int] = {}
        self.total_tokens = 0
        self._skips: dict[tuple[str, str], dict[int, int]] = {}

        for doc in sorted(documents, key=lambda d: d.doc_id):  # keeps postings sorted
            if doc.doc_id in self.documents:
                raise ValueError(f"duplicate document ID {doc.doc_id}")
            self.documents[doc.doc_id] = doc
            terms = self._analyze_document(doc)
            self.doc_length[doc.doc_id] = len(terms)
            self.total_tokens += len(terms)
            for term, position in terms:
                by_doc = self.positions.get(term)
                if by_doc is None:
                    by_doc = self.positions[term] = {}
                    self.postings[term] = []
                where = by_doc.get(doc.doc_id)
                if where is None:
                    by_doc[doc.doc_id] = [position]
                    self.postings[term].append(doc.doc_id)
                else:
                    where.append(position)

        self.all_ids: list[int] = list(self.documents)
        self.avg_length = self.total_tokens / max(1, len(self.all_ids))
        self.build_seconds = time.perf_counter() - started

    def _analyze_document(self, doc):
        opts = (self.config.remove_stopwords, self.config.stemming)
        title = analyze(doc.title, *opts)
        offset = (title[-1][1] + 1 if title else 0) + FIELD_GAP
        return title + [(t, p + offset) for t, p in analyze(doc.text, *opts)]

    def terms_of(self, text: str) -> list[tuple[str, int]]:
        """Preprocess a query exactly as documents were preprocessed."""
        return analyze(text, self.config.remove_stopwords, self.config.stemming)

    def get(self, term: str) -> list[int]:
        return self.postings.get(term, [])

    def df(self, term: str) -> int:
        return len(self.get(term))

    def skips(self, term: str, strategy: str = "sqrt") -> dict[int, int]:
        key = (term, strategy)
        if key not in self._skips:
            self._skips[key] = build_skips(self.df(term), strategy)
        return self._skips[key]

    def idf(self, term: str) -> float:
        n, df = len(self.all_ids), self.df(term)
        return math.log(1 + (n - df + 0.5) / (df + 0.5))

    def size_bytes(self) -> dict[str, int]:
        """Approximate sizes: in-memory (CPython) and a 4-bytes-per-integer encoding."""
        term_bytes = sum(len(t.encode()) for t in self.postings)
        n_postings = sum(map(len, self.postings.values()))
        n_positions = self.total_tokens
        memory = sys.getsizeof(self.postings) + sys.getsizeof(self.positions)
        for term, plist in self.postings.items():
            memory += sys.getsizeof(term) + sys.getsizeof(plist) + 28 * len(plist)
            by_doc = self.positions[term]
            memory += sys.getsizeof(by_doc) + sum(sys.getsizeof(v) for v in by_doc.values())
        return {
            "inverted_compact": term_bytes + 4 * n_postings,
            "positional_compact": term_bytes + 8 * n_postings + 4 * n_positions,
            "memory_estimate": memory,
        }

    def stats(self) -> dict:
        n_postings = sum(map(len, self.postings.values()))
        return {
            "documents": len(self.all_ids),
            "vocabulary": len(self.postings),
            "indexed_tokens": self.total_tokens,
            "postings": n_postings,
            "average_document_length": round(self.avg_length, 2),
            "build_seconds": round(self.build_seconds, 3),
            "size_bytes": self.size_bytes(),
            "config": {"remove_stopwords": self.config.remove_stopwords,
                       "stemming": self.config.stemming},
        }
