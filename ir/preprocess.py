"""Task 1 - preprocessing: tokenisation, case folding, punctuation, stop words, stemming."""
import re
import unicodedata
from functools import lru_cache

import snowballstemmer

# Letters and digits of any alphabet (Greek letters matter in biomedical text).
TOKEN_RE = re.compile(r"[^\W_]+")

# Compact English stop-word list. "no"/"not" are removed from documents as well;
# the Boolean operator NOT is recognised by the query parser before preprocessing.
STOPWORDS = frozenset("""
a about above after again against all am an and any are as at be because been before being
below between both but by can cannot could did do does doing down during each few for from
further had has have having he her here hers herself him himself his how i if in into is it
its itself just me more most my myself no nor not of off on once only or other ought our ours
ourselves out over own same she should so some such than that the their theirs them
themselves then there these they this those through to too under until up very was we were
what when where which while who whom why will with would you your yours yourself yourselves
""".split())

_STEMMER = snowballstemmer.stemmer("english")


@lru_cache(maxsize=200_000)
def stem(token: str) -> str:
    return _STEMMER.stemWord(token)


def normalise(text: str) -> str:
    """Strip accents (e.g. 'naive' with diaeresis -> 'naive') and lower-case."""
    decomposed = unicodedata.normalize("NFKD", text)
    return "".join(c for c in decomposed if not unicodedata.combining(c)).lower()


def tokenize(text: str) -> list[str]:
    """Punctuation and special characters act as separators."""
    return TOKEN_RE.findall(normalise(text))


def analyze(text: str, remove_stopwords=True, stemming=True) -> list[tuple[str, int]]:
    """Return (term, position) pairs.

    Positions are counted on the token stream BEFORE stop-word removal, so a removed
    word still occupies a slot and phrase matching keeps the original word distances.
    """
    out = []
    for position, token in enumerate(tokenize(text)):
        if remove_stopwords and token in STOPWORDS:
            continue
        out.append((stem(token) if stemming else token, position))
    return out


def explain(text: str, remove_stopwords=True, stemming=True) -> dict:
    """Every intermediate stage, for the before/after examples."""
    tokens = tokenize(text)
    kept = [t for t in tokens if not (remove_stopwords and t in STOPWORDS)]
    return {
        "original": text,
        "tokens": tokens,
        "removed_stopwords": [t for t in tokens if remove_stopwords and t in STOPWORDS],
        "terms": [stem(t) if stemming else t for t in kept],
    }
