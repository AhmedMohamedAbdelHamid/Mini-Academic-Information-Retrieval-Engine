import random

import pytest

from ir import boolean, engine, postings
from ir.corpus import Document, load_documents
from ir.index import Config, InvertedIndex
from ir.phrase import phrase_search
from ir.preprocess import analyze, tokenize

DOCS = [
    Document(1, "Deep learning for medical image analysis", "A survey of deep neural networks."),
    Document(2, "Robot vision", "Learning that is deep helps a robot see medical images."),
    Document(3, "Underwater navigation", "Vision and navigation for underwater robots."),
    Document(5, "MRI scans", "Medical MRI image segmentation with deep learning."),
]


@pytest.fixture(scope="module")
def small():
    return InvertedIndex(DOCS)


def run(index, query, **kw):
    return boolean.BooleanEvaluator(index, **kw).search(query)["doc_ids"]


def test_preprocessing():
    assert tokenize("T-cell, naïve!") == ["t", "cell", "naive"]
    assert tokenize("TNF-α receptor") == ["tnf", "α", "receptor"]
    assert analyze("The cells of the body") == [("cell", 1), ("bodi", 4)]


def test_postings_sorted_unique(small):
    for term, plist in small.postings.items():
        assert plist == sorted(set(plist))
        assert plist == sorted(small.positions[term])


@pytest.mark.parametrize("strategy", postings.SKIP_STRATEGIES)
def test_merges_match_set_oracle(strategy):
    rng = random.Random(1)
    for _ in range(600):
        a = sorted(rng.sample(range(3000), rng.randint(0, 400)))
        b = sorted(rng.sample(range(3000), rng.randint(0, 400)))
        both = sorted(set(a) & set(b))
        assert postings.intersect(a, b)[0] == both
        sa, sb = postings.build_skips(len(a), strategy), postings.build_skips(len(b), strategy)
        out, comparisons = postings.intersect_skip(a, b, sa, sb)
        assert out == both
        trace = postings.trace_intersection(a, b, sa, sb)
        assert (trace["result"], trace["comparisons"]) == (out, comparisons)
        assert postings.union(a, b)[0] == sorted(set(a) | set(b))
        assert postings.difference(a, b)[0] == sorted(set(a) - set(b))


def test_boolean(small):
    assert run(small, "medical AND image") == [1, 2, 5]
    assert run(small, "robot OR vision") == [2, 3]
    assert run(small, "medical NOT MRI") == [1, 2]
    assert run(small, "NOT medical NOT MRI") == [3]
    assert run(small, "deep AND learning NOT survey") == [2, 5]
    assert run(small, "underwater OR robot AND medical") == [2, 3]  # AND before OR
    assert run(small, "(underwater OR robot) AND medical") == [2]
    assert run(small, "medical image", use_skips=True) == [1, 2, 5]
    assert run(small, "zzzz AND qqqq") == []
    assert run(small, "the AND medical") == [1, 2, 5]
    assert run(small, "NOT the") == []


@pytest.mark.parametrize("bad", ["", "AND", "a AND", "(a", "a)", '"open', "NOT " * 60 + "a"])
def test_bad_queries(small, bad):
    with pytest.raises(boolean.QueryError):
        run(small, bad)


def test_phrase_uses_positions(small):
    assert sorted(phrase_search(small, "deep learning")) == [1, 5]  # doc 2 only co-occurs
    assert sorted(phrase_search(small, "medical image analysis")) == [1]
    assert phrase_search(small, "analysis a survey") == {}          # no match across fields
    assert phrase_search(small, "the") == {}


def test_phrase_without_stopword_removal():
    index = InvertedIndex(DOCS, Config(remove_stopwords=False, stemming=False))
    assert sorted(phrase_search(index, "survey of deep")) == [1]


def test_real_corpus_against_brute_force():
    index = engine.get_index()
    docs = load_documents()
    sets = {d.doc_id: {t for t, _ in analyze(d.title)} | {t for t, _ in analyze(d.text)} for d in docs}
    expect = [i for i, s in sets.items() if "cell" in s and "cancer" in s and "mous" not in s]
    assert run(index, "cell AND cancer NOT mouse") == expect

    def adjacent(text):
        tokens = [t for t, _ in analyze(text, remove_stopwords=False)]
        return any(tokens[i:i + 2] == ["stem", "cell"] for i in range(len(tokens)))

    assert sorted(phrase_search(index, "stem cells")) == [
        d.doc_id for d in docs if adjacent(d.title) or adjacent(d.text)]
