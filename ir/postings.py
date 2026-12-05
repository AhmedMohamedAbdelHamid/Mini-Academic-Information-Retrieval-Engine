"""Tasks 4 and 5 - merge-style operations on ordered postings lists.

No language-level sets are used. A "comparison" is one comparison between two document
IDs (a three-way <, =, > decision counts once). In the skip version, looking at a skip
target is an extra comparison and is counted too.
"""
import math

SKIP_STRATEGIES = ("sqrt", "half_sqrt", "double_sqrt", "fixed8", "fixed32")


def skip_step(length: int, strategy: str = "sqrt") -> int:
    """Distance covered by one skip pointer. 'sqrt' gives about sqrt(L) pointers."""
    root = math.isqrt(length)
    if strategy == "sqrt":
        step = root
    elif strategy == "half_sqrt":      # half as many pointers -> longer jumps
        step = root * 2
    elif strategy == "double_sqrt":    # twice as many pointers -> shorter jumps
        step = root // 2
    elif strategy == "fixed8":
        step = 8
    elif strategy == "fixed32":
        step = 32
    else:
        raise ValueError(f"unknown skip strategy: {strategy}")
    return step


def build_skips(length: int, strategy: str = "sqrt") -> dict[int, int]:
    """Map position i -> position it can jump to. Lists too short to benefit get none."""
    step = skip_step(length, strategy)
    if step < 2:
        return {}
    return {i: i + step for i in range(0, length - step, step)}


def intersect(p1: list[int], p2: list[int]) -> tuple[list[int], int]:
    """Standard two-pointer intersection. Returns (result, comparisons). O(m+n)."""
    result, comparisons = [], 0
    i = j = 0
    n, m = len(p1), len(p2)
    while i < n and j < m:
        a, b = p1[i], p2[j]
        comparisons += 1
        if a == b:
            result.append(a)
            i += 1
            j += 1
        elif a < b:
            i += 1
        else:
            j += 1
    return result, comparisons


def intersect_skip(p1: list[int], p2: list[int],
                   s1: dict[int, int], s2: dict[int, int]) -> tuple[list[int], int]:
    """Two-pointer intersection that follows skip pointers when they do not overshoot."""
    result, comparisons = [], 0
    i = j = 0
    n, m = len(p1), len(p2)
    while i < n and j < m:
        a, b = p1[i], p2[j]
        comparisons += 1
        if a == b:
            result.append(a)
            i += 1
            j += 1
        elif a < b:
            jumped = False
            while i in s1:
                comparisons += 1
                if p1[s1[i]] <= b:
                    i = s1[i]
                    jumped = True
                else:
                    break
            if not jumped:
                i += 1
        else:
            jumped = False
            while j in s2:
                comparisons += 1
                if p2[s2[j]] <= a:
                    j = s2[j]
                    jumped = True
                else:
                    break
            if not jumped:
                j += 1
    return result, comparisons


def trace_intersection(p1, p2, s1=None, s2=None, limit=300):
    """Same logic as above, but records every pointer movement for the demonstration."""
    s1, s2 = s1 or {}, s2 or {}
    steps, result = [], []
    comparisons = skips_taken = 0
    i = j = 0

    def record(action, i_, j_):
        if len(steps) < limit:
            steps.append({"i": i_, "j": j_, "a": p1[i_], "b": p2[j_],
                          "action": action, "comparisons": comparisons})

    while i < len(p1) and j < len(p2):
        a, b = p1[i], p2[j]
        comparisons += 1
        if a == b:
            result.append(a)
            record(f"{a} = {b}: output {a}, advance P1 and P2", i, j)
            i += 1
            j += 1
            continue
        first = a < b
        lst, skips, other = (p1, s1, b) if first else (p2, s2, a)
        start = pos = i if first else j
        while pos in skips:
            comparisons += 1
            if lst[skips[pos]] <= other:
                pos = skips[pos]
                skips_taken += 1
            else:
                break
        name = "P1" if first else "P2"
        relation = "<" if first else ">"
        if pos != start:
            record(f"{a} {relation} {b}: {name} skips from {lst[start]} to {lst[pos]}", i, j)
        else:
            record(f"{a} {relation} {b}: advance {name}", i, j)
            pos += 1
        if first:
            i = pos
        else:
            j = pos
    return {"result": result, "comparisons": comparisons, "skips_taken": skips_taken,
            "steps": steps, "truncated": comparisons > 0 and len(steps) >= limit}


def union(p1: list[int], p2: list[int]) -> tuple[list[int], int]:
    """Merge for OR, no duplicates."""
    result, comparisons = [], 0
    i = j = 0
    while i < len(p1) and j < len(p2):
        comparisons += 1
        if p1[i] == p2[j]:
            result.append(p1[i])
            i += 1
            j += 1
        elif p1[i] < p2[j]:
            result.append(p1[i])
            i += 1
        else:
            result.append(p2[j])
            j += 1
    result.extend(p1[i:])
    result.extend(p2[j:])
    return result, comparisons


def difference(p1: list[int], p2: list[int]) -> tuple[list[int], int]:
    """Merge for p1 AND NOT p2."""
    result, comparisons = [], 0
    i = j = 0
    while i < len(p1) and j < len(p2):
        comparisons += 1
        if p1[i] == p2[j]:
            i += 1
            j += 1
        elif p1[i] < p2[j]:
            result.append(p1[i])
            i += 1
        else:
            j += 1
    result.extend(p1[i:])
    return result, comparisons
