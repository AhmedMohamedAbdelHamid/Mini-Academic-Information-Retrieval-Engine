import pytest
from fastapi.testclient import TestClient

from app import app

client = TestClient(app)


@pytest.mark.parametrize("url", [
    "/", "/static/app.js", "/api/health", "/api/stats", "/api/term?term=cells",
    "/api/vocabulary?prefix=neur", "/api/intersect?a=cancer&b=therapy", "/api/systems",
    "/api/queries", "/api/testcases", "/api/phrase-compare?phrase=stem+cells",
    "/api/search?q=cancer+AND+mouse&sort=relevance&skips=true",
    "/api/search?q=stem+cells&mode=phrase", "/api/search?q=gene+therapy&mode=bm25",
    "/api/search?q=gene+therapy&mode=semantic", "/api/search?q=gene+therapy&mode=hybrid",
    "/api/evaluate?system=bm25",
])
def test_get(url):
    assert client.get(url).status_code == 200


def test_all_minimum_cases_pass():
    assert all(case["passed"] for case in client.get("/api/testcases").json())


def test_post_endpoints():
    assert client.post("/api/preprocess", json={"text": "The cells"}).json()["terms"] == ["cell"]
    r = client.post("/api/experiments/efficiency", json={"count": 6, "repeats": 1, "loops": 1})
    assert len(r.json()["rows"]) == 6
    r = client.post("/api/experiments/efficiency", json={"queries": ["cell AND cancer"]})
    assert r.json()["rows"][0]["matches"] > 0
    r = client.post("/api/sandbox", json={"documents": ["deep learning", "learning deep"],
                                          "query": "deep learning", "mode": "phrase"})
    assert r.json()["matches"] == [1]
    r = client.post("/api/evaluate/custom", json={"query": "cancer", "relevant": [1]})
    assert r.json()["recall"] == 0


@pytest.mark.parametrize("url,status", [
    ("/api/search?q=(cancer", 400), ("/api/search?q=%20", 400), ("/api/search?q=a&limit=0", 422),
    ("/api/document/1", 404), ("/api/intersect?a=the&b=cell", 400),
])
def test_errors(url, status):
    assert client.get(url).status_code == status


def test_document_highlight():
    doc_id = client.get("/api/search?q=cancer").json()["results"][0]["doc_id"]
    body = client.get(f"/api/document/{doc_id}?q=cancer+AND+cells").json()
    assert body["title"] and body["text"]
    assert any("cancer" in word for word in body["highlight"])
    assert client.get(f"/api/document/{doc_id}").json()["highlight"] == []
