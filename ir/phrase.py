"""Task 7 - exact phrase queries over the positional index."""
from .postings import intersect


def merge_positions(first: list[int], second: list[int], offset: int) -> list[int]:
    """Two-pointer match: keep p from `first` when p + offset occurs in `second`."""
    out = []
    i = j = 0
    while i < len(first) and j < len(second):
        target = first[i] + offset
        if second[j] == target:
            out.append(first[i])
            i += 1
            j += 1
        elif second[j] < target:
            j += 1
        else:
            i += 1
    return out


def phrase_search(index, phrase: str) -> dict[int, list[int]]:
    """Return {doc_id: [start positions]} for every exact occurrence of the phrase.

    Every word must appear at its original distance from the first indexed word, so ALL
    words of a long phrase are checked, not only the first two. A removed stop word
    inside the phrase leaves a one-word gap that any word may fill.
    """
    terms = index.terms_of(phrase)
    if not terms:
        return {}
    base_term, base_pos = terms[0]
    candidates = index.get(base_term)
    for term, _ in terms[1:]:
        candidates, _ = intersect(candidates, index.get(term))

    matches = {}
    for doc_id in candidates:
        starts = index.positions[base_term][doc_id]
        for term, position in terms[1:]:
            starts = merge_positions(starts, index.positions[term][doc_id], position - base_pos)
            if not starts:
                break
        if starts:
            matches[doc_id] = starts
    return matches
