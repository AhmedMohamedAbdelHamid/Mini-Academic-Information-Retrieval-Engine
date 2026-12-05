"use strict";
// All user and corpus text is inserted as text nodes (never innerHTML).
const $ = (s) => document.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}
const opts = () => ({ stopwords: $("#opt-stop").checked, stemming: $("#opt-stem").checked });
async function api(path, params, body) {
  let url = "/api/" + path;
  if (params) url += "?" + new URLSearchParams(params);
  const res = await fetch(url, body === undefined ? {} :
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : `Request failed (${res.status})`);
  return data;
}
// Run an async job, showing progress and errors inside `out`.
async function run(out, button, job) {
  if (button) button.disabled = true;
  out.replaceChildren(h("p", { class: "muted" }, "Working… the first request after a pause can take a few seconds."));
  try { const nodes = await job(); out.replaceChildren(...[nodes].flat()); }
  catch (e) { out.replaceChildren(h("p", { class: "error" }, e.message)); }
  finally { if (button) button.disabled = false; }
}
const card = (...kids) => h("div", { class: "card" }, ...kids);
const field = (label, el, cls) => h("label", { class: cls }, label, el);
const input = (value, attrs) => h("input", { value, ...attrs });
const select = (pairs, value) => {
  const el = h("select", {}, pairs.map(([v, t]) => h("option", { value: v }, t)));
  if (value) el.value = value;
  return el;
};
const table = (heads, rows) => h("div", { class: "scroll" }, h("table", {},
  h("thead", {}, h("tr", {}, heads.map((x) => h("th", {}, x)))),
  h("tbody", {}, rows.map((r) => h("tr", {}, r.map((c) => h("td", {}, c)))))));
const tiles = (items) => h("div", { class: "tiles" }, items.map(([label, value]) =>
  h("div", { class: "tile" }, h("span", { class: "muted" }, label), h("b", {}, String(value)))));
const num = (x, d = 3) => Number(x).toFixed(d);
const STRATEGIES = [["sqrt", "√L skips"], ["half_sqrt", "½√L skips (longer jumps)"], ["double_sqrt", "2√L skips (shorter jumps)"], ["fixed8", "fixed step 8"], ["fixed32", "fixed step 32"]];
const MODES = [["boolean", "Boolean"], ["phrase", "Exact phrase"], ["bm25", "Ranked (BM25)"], ["semantic", "Semantic"], ["hybrid", "Hybrid"]];

function download(name, rows) {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  const cell = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const text = [keys.join(","), ...rows.map((r) => keys.map((k) => cell(r[k])).join(","))].join("\n");
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "text/csv" })), download: name });
  a.click(); URL.revokeObjectURL(a.href);
}
const csvButton = (name, rows) => h("button", { onclick: () => download(name, rows) }, "Download CSV");

function highlighted(text, words) {
  if (!words.length) return [text];
  const set = new Set(words);
  return text.split(/([\p{L}\p{N}]+)/u).map((p) => set.has(p.toLowerCase()) ? h("mark", {}, p) : p);
}
async function openDoc(id) {
  const body = $("#doc article");
  $("#doc").showModal();
  await run(body, null, async () => {
    const d = await api("document/" + id);
    return [h("h2", {}, d.title || "(no title)"), h("p", { class: "muted" }, "Document ID " + d.doc_id), h("p", {}, d.text)];
  });
}
const docLink = (id) => h("button", { class: "chip", onclick: () => openDoc(id) }, String(id));

// ---------- charts (SVG) ----------
const NS = "http://www.w3.org/2000/svg";
function s(tag, attrs, text) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text != null) el.textContent = text;
  return el;
}
function tooltip(el, text) {
  el.addEventListener("pointermove", (e) => { const t = $("#tip"); t.hidden = false; t.textContent = text; t.style.left = Math.min(e.clientX + 12, innerWidth - 220) + "px"; t.style.top = e.clientY + 12 + "px"; });
  el.addEventListener("pointerleave", () => ($("#tip").hidden = true));
}
const legend = (names) => h("div", { class: "legend" }, names.map((n, i) => h("span", {}, h("i", { style: `background:var(--s${i + 1})` }), n)));
function frame(max, yLabel) {
  const svg = s("svg", { viewBox: "0 0 700 280", role: "img", "aria-label": yLabel });
  for (let i = 0; i <= 4; i++) {
    const y = 240 - i * 55;
    svg.append(s("line", { x1: 60, x2: 690, y1: y, y2: y, stroke: "var(--line)" }));
    svg.append(s("text", { x: 54, y: y + 4, "text-anchor": "end" }, +(max * i / 4).toPrecision(3)));
  }
  svg.append(s("text", { x: 4, y: 12 }, yLabel));
  return svg;
}
function barChart(title, yLabel, groups, names) {
  const max = Math.max(...groups.flatMap((g) => g.values), 1e-9);
  const svg = frame(max, yLabel), width = 630 / groups.length, bar = Math.min(34, width / 3);
  groups.forEach((g, gi) => {
    const mid = 60 + width * gi + width / 2;
    g.values.forEach((v, i) => {
      const height = (v / max) * 220;
      const r = s("rect", { x: mid - bar - 1 + i * (bar + 2), y: 240 - height, width: bar, height, rx: 3, fill: `var(--s${i + 1})` });
      tooltip(r, `${g.label}\n${names[i]}: ${+v.toPrecision(4)}`);
      svg.append(r);
    });
    svg.append(s("text", { x: mid, y: 258, "text-anchor": "middle" }, g.label));
  });
  return card(h("h3", {}, title), legend(names), svg);
}
function scatter(title, yLabel, xLabel, series, names) {
  const all = series.flat();
  const maxX = Math.max(...all.map((p) => p.x), 1), maxY = Math.max(...all.map((p) => p.y), 1e-9);
  const svg = frame(maxY, yLabel);
  series.forEach((pts, i) => pts.forEach((p) => {
    const cx = 60 + (p.x / maxX) * 625, cy = 240 - (p.y / maxY) * 220;
    // circles for the first series, squares for the second: identity is not colour alone
    const m = i === 0 ? s("circle", { cx, cy, r: 4, fill: "var(--s1)", "fill-opacity": .8 })
      : s("rect", { x: cx - 3.5, y: cy - 3.5, width: 7, height: 7, fill: "none", stroke: "var(--s2)", "stroke-width": 2 });
    tooltip(m, p.label);
    svg.append(m);
  }));
  for (let i = 0; i <= 4; i++) svg.append(s("text", { x: 60 + i * 156, y: 256, "text-anchor": "middle" }, Math.round(maxX * i / 4)));
  svg.append(s("text", { x: 375, y: 275, "text-anchor": "middle" }, xLabel));
  return card(h("h3", {}, title), legend(names), svg);
}

// ---------- views ----------
const views = {};

views.Search = () => {
  const q = input("medical AND image", { type: "search", maxlength: 500 });
  const mode = select(MODES, "boolean");
  const limit = select([["10", "10"], ["25", "25"], ["50", "50"], ["100", "100"]]);
  const sort = select([["docid", "Document ID (unranked)"], ["relevance", "BM25 relevance"]]);
  const skips = h("input", { type: "checkbox" });
  const strategy = select(STRATEGIES);
  const out = h("div");
  let offset = 0;
  const go = h("button", { class: "primary" }, "Search");
  const search = () => run(out, go, async () => {
    const n = +limit.value;
    const r = await api("search", { q: q.value, mode: mode.value, limit: n, offset, sort: sort.value, skips: skips.checked, strategy: strategy.value, ...opts() });
    const info = [`${r.total} ${["semantic", "hybrid", "bm25"].includes(r.mode) ? "ranked results (top 100 kept)" : "matching documents"}`, `${r.time_ms} ms`];
    if (r.comparisons != null) info.push(`${r.comparisons} docID comparisons`);
    const head = card(h("b", {}, info.join(" · ")),
      h("div", { class: "muted" }, "Processed terms: " + (r.terms.join(", ") || "none")),
      r.ignored?.length ? h("div", { class: "muted" }, "Ignored stop words: " + r.ignored.join(", ")) : null,
      r.plan?.length ? h("details", {}, h("summary", {}, "Evaluation steps"), table(["Step", "Matches"], r.plan.map((p) => [p.step, p.matches]))) : null);
    const list = r.results.map((d) => card(h("div", { class: "result" },
      h("h3", {}, h("button", { onclick: () => openDoc(d.doc_id) }, highlighted(d.title, d.highlight))),
      h("div", { class: "muted" }, `ID ${d.doc_id}` + (d.score != null ? ` · score ${d.score}` : "") + (d.positions ? ` · phrase starts at ${d.positions.slice(0, 8).join(", ")}` : "")),
      h("div", {}, highlighted(d.snippet, d.highlight)))));
    const pager = h("div", { class: "row" },
      h("button", { disabled: offset === 0, onclick: () => { offset = Math.max(0, offset - n); search(); } }, "Previous"),
      h("button", { disabled: offset + n >= r.total, onclick: () => { offset += n; search(); } }, "Next"));
    return [head, ...(list.length ? list : [card("No documents match this query.")]), r.total > n ? pager : null].filter(Boolean);
  });
  const examples = [["boolean", "medical AND image"], ["boolean", "robot OR vision"], ["boolean", "cancer AND (mouse OR rat) NOT human"], ["phrase", "stem cells"], ["semantic", "AI methods for detecting diseases from images"], ["boolean", "zzzrareterm AND unrelatedterm"]];
  const form = h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); offset = 0; search(); } },
    field("Query", q, "grow"), field("Search mode", mode), field("Results per page", limit), field("Order (Boolean/phrase)", sort),
    field("Use skip pointers", skips), field("Skip layout", strategy), go);
  return [card(form,
    h("p", { class: "muted" }, "Operators: AND, OR, NOT, parentheses and \"quoted phrases\". Order: parentheses, NOT, AND, OR."),
    h("div", {}, examples.map(([m, t]) => h("button", { class: "chip", onclick: () => { mode.value = m; q.value = t; offset = 0; search(); } }, t)))), out];
};

views["Index"] = () => {
  const statsOut = h("div"), termOut = h("div"), vocabOut = h("div");
  const load = (rebuild) => run(statsOut, null, async () => {
    const d = rebuild ? await api("rebuild", opts(), null) : await api("stats", opts());
    const z = d.size_bytes, mb = (b) => (b / 1048576).toFixed(2) + " MB";
    return card(h("h2", {}, "Corpus and index statistics"), tiles([["Documents", d.documents], ["Vocabulary", d.vocabulary], ["Indexed tokens", d.indexed_tokens], ["Postings", d.postings], ["Avg. length", d.average_document_length], ["Build time", d.build_seconds + " s"], ["Inverted (compact)", mb(z.inverted_compact)], ["Positional (compact)", mb(z.positional_compact)], ["In memory (approx.)", mb(z.memory_estimate)]]),
      d.top_terms ? h("p", {}, "Most frequent: ", d.top_terms.map((t) => h("button", { class: "chip", onclick: () => { term.value = t.term; look(); } }, `${t.term} (${t.df})`))) : null,
      h("button", { onclick: () => load(true) }, "Rebuild index now"));
  });
  const term = input("retrieval", { maxlength: 100 }), strategy = select(STRATEGIES), prefix = input("neuro", { maxlength: 50 });
  const look = () => run(termOut, null, async () => {
    const d = await api("term", { term: term.value, strategy: strategy.value, ...opts() });
    if (!d.df) return h("p", {}, "This term is not in the index.");
    return [h("p", {}, h("b", {}, d.term), ` · appears in ${d.df} documents · idf ${d.idf} · ${d.skip_count} skip pointers`),
      h("h3", {}, "Postings list (first 200)"), h("div", { class: "scroll" }, d.postings.map(docLink)),
      h("h3", {}, "Positional postings (first 50 documents)"), table(["Document", "Positions"], Object.entries(d.positions).map(([k, v]) => [docLink(+k), v.join(", ")])),
      h("h3", {}, "Skip pointers (from → to document ID)"), h("div", { class: "scroll" }, d.skips.map((k) => h("span", { class: "chip" }, `${k.from} → ${k.to}`)))];
  });
  const browse = () => run(vocabOut, null, async () => {
    const d = await api("vocabulary", { prefix: prefix.value, limit: 200, ...opts() });
    return [h("p", { class: "muted" }, `${d.total} terms start with this prefix`), h("div", { class: "scroll" }, d.terms.map((t) => h("button", { class: "chip", onclick: () => { term.value = t.term; look(); } }, `${t.term} (${t.df})`)))];
  });
  load(false);
  return [statsOut,
    card(h("h2", {}, "Look up a term"), h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); look(); } }, field("Term", term, "grow"), field("Skip layout", strategy), h("button", { class: "primary" }, "Show postings")), termOut),
    card(h("h2", {}, "Browse the dictionary"), h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); browse(); } }, field("Prefix", prefix), h("button", {}, "List terms")), vocabOut)];
};

views.Preprocessing = () => {
  const text = h("textarea", { maxlength: 5000 }, "Researchers are developing intelligent retrieval systems");
  const out = h("div"), go = h("button", { class: "primary" }, "Process");
  const show = () => run(out, go, async () => {
    const examples = ["The cells were analyzed using fluorescence-activated sorting.", "T-cell receptors don't bind these antigens!", "Naïve mice showed INCREASED expression of IL-6 (p < 0.05).", text.value];
    const results = await Promise.all(examples.reverse().map((t) => api("preprocess", null, { text: t, ...opts() })));
    return results.map((r, i) => card(h("h3", {}, i === 0 ? "Your text" : "Example " + i),
      table(["Stage", "Result"], [["Original", r.original], ["Tokens (lower-cased, punctuation removed)", r.tokens.join(" | ")], ["Stop words removed", r.removed_stopwords.join(" | ") || "none"], ["Indexed terms", r.terms.join(" | ")]])));
  });
  go.addEventListener("click", show);
  show();
  return [card(h("h2", {}, "Preprocessing playground"), text, go, h("p", { class: "muted" }, "Change the index settings at the top to compare.")), out];
};

views["Pointer trace"] = () => {
  const a = input("cancer"), b = input("therapy"), strategy = select(STRATEGIES), out = h("div"), go = h("button", { class: "primary" }, "Trace");
  const show = () => run(out, go, async () => {
    const r = await api("intersect", { a: a.value, b: b.value, strategy: strategy.value, ...opts() });
    const block = (name, t) => card(h("h3", {}, name), tiles([["Comparisons", t.comparisons], ["Matches", t.result.length], ["Skips taken", t.skips_taken]]),
      table(["#", "P1 index", "P2 index", "Action", "Comparisons so far"], t.steps.map((x, i) => [i + 1, x.i, x.j, x.action, x.comparisons])),
      t.truncated ? h("p", { class: "muted" }, "Trace shortened; the totals cover the full run.") : null);
    return [card(h("p", {}, `P1 = ${r.terms[0]} (length ${r.lengths[0]}), P2 = ${r.terms[1]} (length ${r.lengths[1]})`),
      h("p", {}, "P1: ", r.p1.join(", ") + (r.lengths[0] > 100 ? " …" : "")), h("p", {}, "P2: ", r.p2.join(", ") + (r.lengths[1] > 100 ? " …" : "")),
      h("p", {}, "Result: ", r.standard.result.length ? r.standard.result.slice(0, 100).map(docLink) : "empty")),
      block("Version A: standard two-pointer merge", r.standard), block("Version B: with skip pointers", r.skip)];
  });
  const form = h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); show(); } }, field("Term 1", a), field("Term 2", b), field("Skip layout", strategy), go);
  show();
  return [card(h("h2", {}, "Postings intersection, step by step"), form), out];
};

views.Experiments = () => {
  const count = input("90", { type: "number", min: 1, max: 150 }), repeats = input("5", { type: "number", min: 1, max: 15 }), loops = input("10", { type: "number", min: 1, max: 50 }), seed = input("42", { type: "number" }), strategy = select(STRATEGIES);
  const custom = h("textarea", { placeholder: "Optional: your own queries, one per line, e.g.\ncell AND cancer\nprotein AND bind" });
  const out = h("div"), scaleOut = h("div"), go = h("button", { class: "primary" }, "Run experiment");
  const runIt = () => run(out, go, async () => {
    const r = await api("experiments/efficiency", null, { count: +count.value, repeats: +repeats.value, loops: +loops.value, seed: +seed.value, strategy: strategy.value, queries: custom.value.split("\n").map((x) => x.trim()).filter(Boolean), ...opts() });
    const cats = Object.entries(r.summary.by_category), o = r.summary.overall, names = ["Standard", "Skip pointers"];
    const points = (key) => r.rows.map((x) => ({ x: x.len1 + x.len2, y: x[key], label: `${x.query}\nlengths ${x.len1} / ${x.len2}\n${key}: ${x[key]}` }));
    return [card(tiles([["Queries", o.queries], ["Mean comparisons, standard", num(o.standard_comparisons, 1)], ["Mean comparisons, skip", num(o.skip_comparisons, 1)], ["Mean ms, standard", num(o.standard_ms, 4)], ["Mean ms, skip", num(o.skip_ms, 4)], ["Skip used fewer comparisons", `${o.fewer_comparisons}/${o.queries}`], ["Skip was faster", `${o.faster}/${o.queries}`]])),
      barChart("Average query processing time by list-length category", "ms", cats.map(([k, v]) => ({ label: k, values: [v.standard_ms, v.skip_ms] })), names),
      barChart("Average comparisons by category", "comparisons", cats.map(([k, v]) => ({ label: k, values: [v.standard_comparisons, v.skip_comparisons] })), names),
      scatter("Comparisons against combined posting-list length", "comparisons", "len1 + len2", [points("standard_comparisons"), points("skip_comparisons")], names),
      card(h("h3", {}, "Per-query measurements"), csvButton("efficiency.csv", r.rows),
        table(["Query", "Lengths", "Matches", "Std comp.", "Skip comp.", "Std ms", "Skip ms"], r.rows.map((x) => [x.query, `${x.len1} / ${x.len2}`, x.matches, x.standard_comparisons, x.skip_comparisons, num(x.standard_ms, 4), num(x.skip_ms, 4)])))];
  });
  go.addEventListener("click", runIt);
  const scale = h("button", {}, "Run scaling experiment");
  scale.addEventListener("click", () => run(scaleOut, scale, async () => {
    const r = await api("experiments/scaling");
    return [barChart("Indexing time as the corpus grows", "seconds", r.map((x) => ({ label: x.documents + " docs", values: [x.build_seconds] })), ["Build time"]),
      barChart("Compact index size", "MB", r.map((x) => ({ label: x.documents + " docs", values: [x.inverted_bytes / 1048576, x.positional_bytes / 1048576] })), ["Inverted", "Positional"]),
      csvButton("scaling.csv", r)];
  }));
  return [card(h("h2", {}, "Standard vs skip-pointer intersection"), h("div", { class: "row" }, field("Queries", count), field("Timing batches", repeats), field("Runs per batch", loops), field("Random seed", seed), field("Skip layout", strategy), go), custom,
    h("p", { class: "muted" }, "Time is the median over the batches of the mean run time. Skip tables are built before timing. Timings on shared servers are noisy; comparison counts are exact.")), out,
    card(h("h2", {}, "Index scaling"), scale), scaleOut];
};

views.Evaluation = () => {
  const split = select([["test", "test (300 queries)"], ["train", "train (809 queries)"]]), k = input("10", { type: "number", min: 1, max: 100 });
  const out = h("div"), go = h("button", { class: "primary" }, "Evaluate all systems"), detail = h("div");
  go.addEventListener("click", () => run(out, go, async () => {
    const systems = await api("systems"), all = [];
    for (const id of Object.keys(systems)) all.push(await api("evaluate", { system: id, split: split.value, k: k.value, ...opts() }));
    const m = (r, key) => (r.mean[key] == null ? "–" : num(r.mean[key]));
    return [card(table(["System", "Precision", "Recall", "F1", "MRR", "nDCG", "Avg. retrieved", "Empty queries"], all.map((r) => [h("button", { class: "chip", onclick: () => show(r) }, r.label), m(r, "precision"), m(r, "recall"), m(r, "f1"), m(r, "mrr"), m(r, "ndcg"), num(r.mean.retrieved, 1), r.mean.empty_results])),
      h("p", { class: "muted" }, "Macro-averages. Ranked systems are cut at k. Select a system name for per-query results."), csvButton("effectiveness.csv", all.map((r) => ({ system: r.system, ...r.mean })))),
      barChart("Precision and recall by system", "score", all.map((r) => ({ label: r.system.replace("bool_", ""), values: [r.mean.precision, r.mean.recall] })), ["Precision", "Recall"])];
  }));
  const show = (r) => detail.replaceChildren(card(h("h3", {}, r.label), csvButton(r.system + ".csv", r.rows),
    table(["Query ID", "Retrieved", "Relevant", "Hits", "P", "R", "F1"], r.rows.map((x) => [x.query_id, x.retrieved, x.relevant, x.hits, num(x.precision, 2), num(x.recall, 2), num(x.f1, 2)]))));

  const q = input("stem AND cell AND differentiation", { maxlength: 500 }), mode = select(MODES), rel = input("", { placeholder: "relevant document IDs, e.g. 4983, 5836" }), judged = h("div"), results = h("div"), picked = new Set();
  const sync = () => (rel.value = [...picked].join(", "));
  const fetchBtn = h("button", {}, "1. Show results to judge");
  fetchBtn.addEventListener("click", () => run(results, fetchBtn, async () => {
    const r = await api("search", { q: q.value, mode: mode.value, limit: 25, ...opts() });
    picked.clear(); sync();
    return r.results.length ? table(["Relevant?", "ID", "Title"], r.results.map((d) => [h("input", { type: "checkbox", "aria-label": "relevant " + d.doc_id, onchange: (e) => { e.target.checked ? picked.add(d.doc_id) : picked.delete(d.doc_id); sync(); } }), docLink(d.doc_id), d.title])) : h("p", {}, "No results.");
  }));
  const score = h("button", { class: "primary" }, "2. Compute P / R / F1");
  score.addEventListener("click", () => run(judged, score, async () => {
    const ids = rel.value.split(/[\s,]+/).filter(Boolean).map(Number);
    if (!ids.length || ids.some((x) => !Number.isInteger(x))) throw new Error("Enter at least one relevant document ID.");
    const r = await api("evaluate/custom", null, { query: q.value, mode: mode.value, relevant: ids, k: +k.value });
    return [tiles([["Precision", num(r.precision)], ["Recall", num(r.recall)], ["F1", num(r.f1)], ["Retrieved", r.retrieved], ["Relevant", r.relevant]]), h("p", {}, "Missed: ", r.missed.length ? r.missed.map(docLink) : "none"), h("p", {}, "Retrieved but not relevant: ", r.false_positives.length ? r.false_positives.map(docLink) : "none")];
  }));

  const find = input("cell", { maxlength: 100 }), qs = h("div"), findBtn = h("button", {}, "Find judged queries");
  findBtn.addEventListener("click", () => run(qs, findBtn, async () => {
    const r = await api("queries", { split: split.value, contains: find.value, limit: 50 });
    return table(["ID", "Query", "Relevant documents", ""], r.queries.map((x) => [x.query_id, x.text, x.relevant.map(docLink), h("button", { onclick: () => { q.value = x.text; mode.value = "bm25"; rel.value = x.relevant.join(", "); judged.replaceChildren(); judged.scrollIntoView(); } }, "Use")]));
  }));

  const phrase = input("gene expression", { maxlength: 200 }), cmp = h("div"), cmpBtn = h("button", {}, "Compare");
  cmpBtn.addEventListener("click", () => run(cmp, cmpBtn, async () => {
    const r = await api("phrase-compare", { phrase: phrase.value });
    const rows = (list) => table(["ID", "Title", "Positions"], list.map((d) => [docLink(d.doc_id), d.title, Object.entries(d.positions).map(([t, p]) => `${t}: ${p.join(",")}`).join(" · ")]));
    return [h("p", {}, `${r.and_total} documents contain all the words; ${r.phrase_total} contain the exact phrase.`), h("h3", {}, "Phrase matches"), rows(r.matched), h("h3", {}, "Rejected: words present but not adjacent"), rows(r.rejected)];
  }));
  return [card(h("h2", {}, "Effectiveness on the SciFact judgments"), h("div", { class: "row" }, field("Split", split), field("Cut-off k (ranked)", k), go)), out, detail,
    card(h("h2", {}, "Judge your own query"), h("div", { class: "row" }, field("Query", q, "grow"), field("Mode", mode), fetchBtn), results, h("div", { class: "row" }, field("Relevant IDs", rel, "grow"), score), judged,
      h("p", { class: "muted" }, "Ticking only what the query returned cannot reveal missed documents. Add other relevant IDs by hand.")),
    card(h("h2", {}, "Browse the judged queries"), h("div", { class: "row" }, field("Containing", find), findBtn), qs),
    card(h("h2", {}, "Phrase search vs plain AND"), h("div", { class: "row" }, field("Phrase", phrase, "grow"), cmpBtn), cmp)];
};

views["Test cases"] = () => {
  const out = h("div"), go = h("button", { class: "primary" }, "Run all");
  const show = () => run(out, go, async () => {
    const r = await api("testcases", opts());
    return card(table(["Result", "Category", "Query", "Expected behaviour", "Matches", "Brute force", "Sample IDs"], r.map((t) => [h("span", { class: t.passed ? "pass" : "fail" }, t.passed ? "✓ PASS" : "✗ FAIL"), t.category, t.query, t.expected, t.matches, t.oracle_matches, t.sample.map(docLink)])));
  });
  go.addEventListener("click", show);
  show();
  return [card(h("h2", {}, "Minimum test cases (assignment section 12)"), h("p", { class: "muted" }, "Each result is checked against a separate brute-force scan of every document."), go), out];
};

views.Sandbox = () => {
  const docs = h("textarea", {}, "Deep learning for medical image analysis\nLearning that is deep helps a robot see\nRobot vision and underwater navigation\nA survey of medical imaging");
  const q = input('"deep learning" OR robot'), mode = select([["boolean", "Boolean"], ["phrase", "Exact phrase"]]), out = h("div"), go = h("button", { class: "primary" }, "Index and search");
  go.addEventListener("click", () => run(out, go, async () => {
    const lines = docs.value.split("\n").filter((x) => x.trim());
    const r = await api("sandbox", null, { documents: lines, query: q.value, mode: mode.value, ...opts() });
    return [card(h("h3", {}, "Matches"), r.matches.length ? table(["ID", "Document"], r.matches.map((i) => [i, lines[i - 1]])) : "No matches."),
      card(h("h3", {}, `Index (${r.vocabulary} terms)`), table(["Term", "Postings", "Positions"], r.index.map((t) => [t.term, t.postings.join(", "), Object.entries(t.positions).map(([d, p]) => `D${d}: [${p.join(",")}]`).join("  ")])))];
  }));
  return [card(h("h2", {}, "Try your own documents"), h("p", { class: "muted" }, "One document per line (up to 200). A temporary index is built and nothing is stored."), docs, h("div", { class: "row" }, field("Query", q, "grow"), field("Mode", mode), go)), out];
};

views.Report = () => [card(h("h2", {}, "Report and result files"),
  h("p", {}, h("a", { href: "/report/Technical_Report.pdf" }, "Technical report (PDF)"), " · ", h("a", { href: "/report/Technical_Report.docx" }, "Technical report (Word)"), " · ", h("a", { href: "/docs" }, "API documentation")),
  h("p", {}, ["efficiency.csv", "effectiveness_summary.csv", "effectiveness_per_query.csv", "scaling.csv", "index_stats.csv"].map((f) => h("a", { class: "chip", href: "/results/" + f }, f)))),
  ...["time_by_category", "comparisons_vs_length", "effectiveness", "scaling"].map((f) => card(h("img", { class: "figure", src: `/results/figures/${f}.png`, alt: f.replace(/_/g, " ") })))];

// ---------- navigation ----------
let current = "Search";
function show(name) {
  current = name;
  $("#tip").hidden = true;
  $("#tabs").replaceChildren(...Object.keys(views).map((n) => h("button", { "aria-current": String(n === name), onclick: () => { location.hash = encodeURIComponent(n); } }, n)));
  $("#view").replaceChildren(...views[name]());
}
const fromHash = () => { const n = decodeURIComponent(location.hash.slice(1)); show(views[n] ? n : "Search"); };
addEventListener("hashchange", fromHash);
$("#settings").addEventListener("change", () => show(current));
fromHash();
