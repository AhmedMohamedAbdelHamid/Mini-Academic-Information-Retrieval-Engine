"""Dataset loading (BEIR SciFact layout)."""
import csv
import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data" / "scifact"


@dataclass(frozen=True)
class Document:
    doc_id: int
    title: str
    text: str


@lru_cache(maxsize=1)
def load_documents() -> tuple[Document, ...]:
    with open(DATA_DIR / "corpus.jsonl", encoding="utf-8") as f:
        rows = [json.loads(line) for line in f if line.strip()]
    docs = [Document(int(r["_id"]), r["title"], r["text"]) for r in rows]
    return tuple(sorted(docs, key=lambda d: d.doc_id))


@lru_cache(maxsize=1)
def load_queries() -> dict[int, str]:
    with open(DATA_DIR / "queries.jsonl", encoding="utf-8") as f:
        return {int(r["_id"]): r["text"] for r in map(json.loads, f)}


@lru_cache(maxsize=2)
def load_qrels(split: str = "test") -> dict[int, set[int]]:
    if split not in ("test", "train"):
        raise ValueError("split must be 'test' or 'train'")
    qrels: dict[int, set[int]] = {}
    with open(DATA_DIR / "qrels" / f"{split}.tsv", encoding="utf-8") as f:
        for row in csv.DictReader(f, delimiter="\t"):
            if int(row["score"]) > 0:
                qrels.setdefault(int(row["query-id"]), set()).add(int(row["corpus-id"]))
    return qrels
