"""FastAPI application (Vercel entry point). Local run: uvicorn app:app --reload"""
import time
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from ir import engine, evaluation, experiments, testcases
from ir.boolean import BooleanEvaluator, QueryError
from ir.corpus import Document, load_queries, load_qrels
from ir.index import Config, InvertedIndex
from ir.phrase import phrase_search
from ir.postings import SKIP_STRATEGIES, build_skips, intersect, trace_intersection
from ir.preprocess import explain

ROOT = Path(__file__).resolve().parent
app = FastAPI(title="Mini Academic IR Engine", version="1.0.0")
app.add_middleware(GZipMiddleware, minimum_size=1000)

Strategy = Literal["sqrt", "half_sqrt", "double_sqrt", "fixed8", "fixed32"]
Mode = Literal["boolean", "phrase", "bm25", "semantic", "hybrid"]


def index_for(stopwords: bool = True, stemming: bool = True):
    return engine.get_index(stopwords, stemming)


@app.exception_handler(QueryError)
def query_error(_: Request, exc: QueryError):
    return JSONResponse({"detail": str(exc)}, status_code=400)


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/stats")
def stats(stopwords: bool = True, stemming: bool = True):
    index = index_for(stopwords, stemming)
    top = sorted(index.postings, key=lambda t: (-index.df(t), t))[:20]
    return {**index.stats(), "top_terms": [{"term": t, "df": index.df(t)} for t in top],
            "skip_strategies": SKIP_STRATEGIES}


@app.post("/api/rebuild")
def rebuild(stopwords: bool = True, stemming: bool = True):
    engine.clear_indexes()
    return index_for(stopwords, stemming).stats()


@app.get("/api/search")
def search(q: str = Query(..., max_length=500), mode: Mode = "boolean",
           limit: int = Query(10, ge=1, le=100), offset: int = Query(0, ge=0),
           sort: Literal["docid", "relevance"] = "docid", skips: bool = False,
           strategy: Strategy = "sqrt", stopwords: bool = True, stemming: bool = True):
    return engine.search(q, mode, limit, offset, sort, skips, strategy, stopwords, stemming)


@app.get("/api/document/{doc_id}")
def document(doc_id: int, q: str = Query("", max_length=500), stopwords: bool = True,
             stemming: bool = True):
    """One document. With `q`, also the surface words of the document that match the query."""
    index = index_for(stopwords, stemming)
    doc = index.documents.get(doc_id)
    if not doc:
        raise HTTPException(404, "No document with that ID.")
    terms = [t for t, _ in index.terms_of(q)] if q.strip() else []
    return {"doc_id": doc.doc_id, "title": doc.title, "text": doc.text,
            "highlight": engine.matched_words(index, doc.title + " " + doc.text, terms)}


@app.get("/api/term")
def term_info(term: str = Query(..., max_length=100), strategy: Strategy = "sqrt",
              stopwords: bool = True, stemming: bool = True,
              limit: int = Query(200, ge=1, le=1000)):
    index = index_for(stopwords, stemming)
    analyzed = index.terms_of(term)
    if not analyzed:
        return {"input": term, "term": None, "df": 0, "postings": [], "positions": {}, "skips": []}
    key = analyzed[0][0]
    postings = index.get(key)
    skips = build_skips(len(postings), strategy)
    return {
        "input": term, "term": key, "df": len(postings),
        "idf": round(index.idf(key), 4) if postings else None,
        "postings": postings[:limit],
        "positions": {d: index.positions[key][d] for d in postings[:min(limit, 50)]},
        "skips": [{"from": postings[i], "to": postings[j]} for i, j in skips.items()][:100],
        "skip_count": len(skips),
    }


@app.get("/api/vocabulary")
def vocabulary(prefix: str = Query("", max_length=50), limit: int = Query(50, ge=1, le=500),
               stopwords: bool = True, stemming: bool = True):
    index = index_for(stopwords, stemming)
    matches = [t for t in index.postings if t.startswith(prefix.lower())]
    matches.sort(key=lambda t: (-index.df(t), t))
    return {"total": len(matches), "terms": [{"term": t, "df": index.df(t)} for t in matches[:limit]]}


class TextIn(BaseModel):
    text: str = Field(..., max_length=5000)
    stopwords: bool = True
    stemming: bool = True


@app.post("/api/preprocess")
def preprocess(body: TextIn):
    return explain(body.text, body.stopwords, body.stemming)


@app.get("/api/intersect")
def intersection(a: str = Query(..., max_length=100), b: str = Query(..., max_length=100),
                 strategy: Strategy = "sqrt", stopwords: bool = True, stemming: bool = True):
    index = index_for(stopwords, stemming)
    terms = []
    for word in (a, b):
        analyzed = index.terms_of(word)
        if not analyzed:
            raise QueryError(f"'{word}' has no indexable term (it may be a stop word).")
        terms.append(analyzed[0][0])
    p1, p2 = index.get(terms[0]), index.get(terms[1])
    s1, s2 = build_skips(len(p1), strategy), build_skips(len(p2), strategy)
    return {"terms": terms, "lengths": [len(p1), len(p2)],
            "p1": p1[:100], "p2": p2[:100],
            "standard": trace_intersection(p1, p2), "skip": trace_intersection(p1, p2, s1, s2)}


class EfficiencyIn(BaseModel):
    count: int = Field(90, ge=1, le=150)
    repeats: int = Field(5, ge=1, le=15)
    loops: int = Field(10, ge=1, le=50)
    seed: int = 42
    strategy: Strategy = "sqrt"
    queries: list[str] = Field(default_factory=list, max_length=150)
    stopwords: bool = True
    stemming: bool = True


@app.post("/api/experiments/efficiency")
def efficiency(body: EfficiencyIn):
    index = index_for(body.stopwords, body.stemming)
    pairs = []
    for line in body.queries:
        words = [w for w in line[:200].split() if w.upper() != "AND"]
        terms = [index.terms_of(w) for w in words]
        if len(words) != 2 or not all(terms):
            raise QueryError(f"Each custom query needs two terms, e.g. 'cell AND cancer': {line[:60]}")
        pairs.append((terms[0][0][0], terms[1][0][0], "custom"))
    return experiments.run_efficiency(index, body.count, body.strategy, body.repeats,
                                      body.loops, body.seed, pairs or None)


@app.get("/api/experiments/scaling")
def scaling():
    return experiments.run_scaling()


@app.get("/api/evaluate")
def evaluate(system: str = "bm25", split: Literal["test", "train"] = "test",
             k: int = Query(10, ge=1, le=100), stopwords: bool = True, stemming: bool = True):
    if system not in evaluation.SYSTEMS:
        raise HTTPException(400, "Unknown system.")
    started = time.perf_counter()
    result = evaluation.evaluate(index_for(stopwords, stemming), system, split, k)
    result["seconds"] = round(time.perf_counter() - started, 2)
    return result


@app.get("/api/systems")
def systems():
    return evaluation.SYSTEMS


@app.get("/api/queries")
def queries(split: Literal["test", "train"] = "test", contains: str = Query("", max_length=100),
            limit: int = Query(25, ge=1, le=300)):
    texts, qrels = load_queries(), load_qrels(split)
    found = [{"query_id": q, "text": texts[q], "relevant": sorted(qrels[q])}
             for q in sorted(qrels) if contains.lower() in texts[q].lower()]
    return {"total": len(found), "queries": found[:limit]}


class JudgedIn(BaseModel):
    query: str = Field(..., max_length=500)
    mode: Mode = "boolean"
    relevant: list[int] = Field(..., min_length=1, max_length=500)
    k: int = Field(10, ge=1, le=100)


@app.post("/api/evaluate/custom")
def evaluate_custom(body: JudgedIn):
    """P/R/F1 against judgments supplied by the user."""
    index = index_for()
    if body.mode == "boolean":
        got = BooleanEvaluator(index).search(body.query)["doc_ids"]
    elif body.mode == "phrase":
        got = sorted(phrase_search(index, body.query.strip('" ')))
    else:
        got = [d for d, _ in engine.rank(index, body.query, body.mode, body.k)]
    relevant = set(body.relevant)
    return {**evaluation.prf(got, relevant), "retrieved_ids": got[:100],
            "false_positives": [d for d in got if d not in relevant][:50],
            "missed": sorted(relevant - set(got))}


@app.get("/api/testcases")
def test_cases(stopwords: bool = True, stemming: bool = True):
    return testcases.run(index_for(stopwords, stemming))


@app.get("/api/phrase-compare")
def phrase_compare(phrase: str = Query(..., max_length=200)):
    return testcases.phrase_vs_and(index_for(), phrase.strip('" '))


class SandboxIn(BaseModel):
    documents: list[str] = Field(..., min_length=1, max_length=200)
    query: str = Field(..., max_length=500)
    mode: Literal["boolean", "phrase"] = "boolean"
    stopwords: bool = True
    stemming: bool = True


@app.post("/api/sandbox")
def sandbox(body: SandboxIn):
    """Temporary index over the user's own documents (one line each). Nothing is stored."""
    if sum(map(len, body.documents)) > 200_000:
        raise HTTPException(413, "Keep the documents under 200,000 characters in total.")
    docs = [Document(i, "", text) for i, text in enumerate(body.documents, 1)]
    index = InvertedIndex(docs, Config(body.stopwords, body.stemming))
    if body.mode == "boolean":
        ids = BooleanEvaluator(index).search(body.query)["doc_ids"]
    else:
        ids = sorted(phrase_search(index, body.query.strip('" ')))
    return {"matches": ids, "vocabulary": len(index.postings),
            "index": [{"term": t, "postings": p,
                       "positions": index.positions[t]}
                      for t, p in sorted(index.postings.items())[:300]]}


@app.get("/")
def home():
    return FileResponse(ROOT / "static" / "index.html")


app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")
app.mount("/results", StaticFiles(directory=ROOT / "results"), name="results")
app.mount("/report", StaticFiles(directory=ROOT / "report"), name="report")
