"""Task 3 - Boolean query parser and evaluator.

Evaluation order (highest first): parentheses, NOT, AND, OR. Operators of equal rank are
applied left to right. Adjacent operands imply AND, so "a NOT b" means a AND (NOT b).
Operators are case-insensitive. "quoted words" are evaluated as an exact phrase.
Optimisation: the positive operands of an AND chain are intersected smallest-first,
which changes the cost but not the result.
"""
import re

from .phrase import phrase_search
from .postings import difference, intersect, intersect_skip, build_skips, union

LEX_RE = re.compile(r'"[^"]*"?|\(|\)|[^\s()"]+')
OPERATORS = {"AND", "OR", "NOT"}
MAX_QUERY_CHARS = 500
MAX_DEPTH = 40


class QueryError(ValueError):
    pass


def lex(query: str) -> list[str]:
    return [t.upper() if t.upper() in OPERATORS else t for t in LEX_RE.findall(query)]


def parse(query: str):
    """Recursive-descent parser producing nested tuples."""
    if len(query) > MAX_QUERY_CHARS:
        raise QueryError(f"Query is longer than {MAX_QUERY_CHARS} characters.")
    tokens = lex(query)
    if not tokens:
        raise QueryError("Empty query.")
    pos, depth = 0, 0

    def peek():
        return tokens[pos] if pos < len(tokens) else None

    def take():
        nonlocal pos
        pos += 1
        return tokens[pos - 1]

    def parse_or():
        parts = [parse_and()]
        while peek() == "OR":
            take()
            parts.append(parse_and())
        return parts[0] if len(parts) == 1 else ("or", parts)

    def parse_and():
        parts = [parse_not()]
        while peek() not in (None, "OR", ")"):
            if peek() == "AND":
                take()
            parts.append(parse_not())
        return parts[0] if len(parts) == 1 else ("and", parts)

    def parse_not():
        nonlocal depth
        depth += 1
        if depth > MAX_DEPTH:
            raise QueryError("Query is nested too deeply.")
        try:
            token = peek()
            if token is None:
                raise QueryError("Query ends where a term was expected.")
            if token == "NOT":
                take()
                return ("not", parse_not())
            if token == "(":
                take()
                node = parse_or()
                if peek() != ")":
                    raise QueryError("Missing closing parenthesis.")
                take()
                return node
            if token in ("AND", "OR", ")"):
                raise QueryError(f"Unexpected '{token}'.")
            take()
            if token.startswith('"'):
                if len(token) < 2 or not token.endswith('"'):
                    raise QueryError("Missing closing quotation mark.")
                return ("phrase", token[1:-1])
            return ("term", token)
        finally:
            depth -= 1

    tree = parse_or()
    if pos != len(tokens):
        raise QueryError(f"Unexpected '{tokens[pos]}'.")
    return tree


class BooleanEvaluator:
    def __init__(self, index, use_skips=False, skip_strategy="sqrt"):
        self.index = index
        self.use_skips = use_skips
        self.strategy = skip_strategy

    def search(self, query: str) -> dict:
        self.comparisons = 0
        self.log: list[dict] = []
        self.ignored: list[str] = []
        self.terms: list[str] = []     # positive terms, for ranking and highlighting
        result = self._evaluate(parse(query), negated=False)
        return {"doc_ids": result or [], "comparisons": self.comparisons,
                "plan": self.log, "ignored": self.ignored, "terms": self.terms}

    def _intersect(self, a, b):
        if self.use_skips:
            out, c = intersect_skip(a, b, build_skips(len(a), self.strategy),
                                    build_skips(len(b), self.strategy))
        else:
            out, c = intersect(a, b)
        self.comparisons += c
        return out

    def _note(self, step, result):
        self.log.append({"step": step, "matches": len(result)})

    def _evaluate(self, node, negated):
        """Return an ordered doc-ID list, or None when the operand is only stop words."""
        kind = node[0]
        if kind in ("term", "phrase"):
            return self._leaf(node, negated)
        if kind == "not":
            inner = self._evaluate(node[1], not negated)
            if inner is None:
                return None
            out, c = difference(self.index.all_ids, inner)
            self.comparisons += c
            self._note("NOT (complement of all documents)", out)
            return out
        if kind == "or":
            lists = [r for r in (self._evaluate(n, negated) for n in node[1]) if r is not None]
            if not lists:
                return None
            out = lists[0]
            for other in lists[1:]:
                out, c = union(out, other)
                self.comparisons += c
                self._note("OR (merge)", out)
            return out
        return self._and(node[1], negated)

    def _and(self, parts, negated):
        positive, negative = [], []
        for part in parts:
            is_not = part[0] == "not"
            value = self._evaluate(part[1] if is_not else part, negated != is_not)
            if value is not None:
                (negative if is_not else positive).append(value)
        if not positive and not negative:
            return None
        positive.sort(key=len)
        out = positive[0] if positive else self.index.all_ids
        for other in positive[1:]:
            out = self._intersect(out, other)
            self._note("AND (intersection)", out)
        for other in negative:
            out, c = difference(out, other)
            self.comparisons += c
            self._note("AND NOT (difference)", out)
        return out

    def _leaf(self, node, negated):
        kind, text = node
        analyzed = self.index.terms_of(text)
        if not analyzed:
            self.ignored.append(text)
            return None
        terms = [t for t, _ in analyzed]
        if not negated:
            self.terms.extend(terms)
        if kind == "phrase" or len(terms) > 1:  # "t-cell" is treated as the phrase "t cell"
            out = sorted(phrase_search(self.index, text))
            self._note(f'PHRASE "{text}"', out)
        else:
            out = self.index.get(terms[0])
            self._note(f"TERM {text} → {terms[0]}", out)
        return out
