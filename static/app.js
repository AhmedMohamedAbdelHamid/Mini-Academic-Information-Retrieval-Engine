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
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid);
  return el;
}
const store = {
  get(key, fallback) { try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ } },
};
const opts = () => ({ stopwords: $("#opt-stop").checked, stemming: $("#opt-stem").checked });

async function api(path, params, body) {
  let url = "/api/" + path;
  if (params) url += "?" + new URLSearchParams(params);
  const res = await fetch(url, body === undefined ? {} :
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = Array.isArray(data.detail) ? "Please check the values you entered." : data.detail;
    throw new Error(typeof detail === "string" ? detail : `Request failed (${res.status})`);
  }
  return data;
}
const skeleton = (n = 3) => h("div", { class: "skel", "aria-hidden": "true" }, Array.from({ length: n }, () => h("div")));
const errorBox = (message, retry) => h("div", { class: "card", role: "alert" },
  h("p", { class: "error" }, message), retry ? h("button", { onclick: retry }, "Try again") : null);
// Run an async job and show a placeholder, then the result or an error with a retry button.
async function run(out, button, job, placeholder) {
  if (button) button.disabled = true;
  out.setAttribute("aria-busy", "true");
  out.replaceChildren(placeholder || skeleton(), h("p", { class: "muted small", role: "status" }, "Working… the first request after a pause can take a few seconds."));
  try { out.replaceChildren(...[await job()].flat().filter(Boolean)); }
  catch (e) { out.replaceChildren(errorBox(e.message, button ? () => button.click() : null)); }
  finally { out.removeAttribute("aria-busy"); if (button) button.disabled = false; }
}
const card = (...kids) => h("div", { class: "card" }, ...kids);
const pageHead = (title, text) => h("div", { class: "page-head" }, h("h1", {}, title), h("p", {}, text));
const field = (label, el, cls) => h("label", { class: cls }, label, el);
const input = (value, attrs) => h("input", { value, ...attrs });
const select = (pairs, value) => {
  const el = h("select", {}, pairs.map(([v, t]) => h("option", { value: v }, t)));
  if (value != null) el.value = value;
  return el;
};
const table = (heads, rows) => h("div", { class: "scroll" }, h("table", {},
  h("thead", {}, h("tr", {}, heads.map((x) => h("th", { scope: "col" }, x)))),
  h("tbody", {}, rows.map((r) => h("tr", {}, r.map((c) => h("td", {}, c)))))));
const tiles = (items) => h("div", { class: "tiles" }, items.map(([label, value]) =>
  h("div", { class: "tile" }, h("span", {}, label), h("b", {}, String(value)))));
const num = (x, d = 3) => Number(x).toFixed(d);
const fmt = (x) => Number(x).toLocaleString("en-US");
const pctChange = (from, to) => ((to - from) / from) * 100;
const STRATEGIES = [["sqrt", "√L skips"], ["half_sqrt", "½√L skips (longer jumps)"], ["double_sqrt", "2√L skips (shorter jumps)"], ["fixed8", "fixed step 8"], ["fixed32", "fixed step 32"]];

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
  if (!words || !words.length) return [text];
  const set = new Set(words.map((w) => w.toLowerCase()));
  return text.split(/([\p{L}\p{N}]+)/u).map((p) => set.has(p.toLowerCase()) ? h("mark", {}, p) : p);
}

// ---------- document dialog ----------
async function openDoc(id, query) {
  const dialog = $("#doc"), body = dialog.querySelector("article");
  body.replaceChildren(skeleton(2));
  if (!dialog.open) dialog.showModal();
  try {
    const d = await api("document/" + id, { q: query || "", ...opts() });
    const copy = h("button", { class: "small", onclick: async (e) => { try { await navigator.clipboard.writeText(String(d.doc_id)); e.target.textContent = "Copied ✓"; } catch { e.target.textContent = "Copy failed"; } } }, "Copy ID");
    body.replaceChildren(
      h("button", { class: "close", "aria-label": "Close", onclick: () => dialog.close() }, "✕"),
      h("h2", {}, highlighted(d.title || "(no title)", d.highlight)),
      h("p", { class: "meta" }, h("span", { class: "badge" }, "Document ID " + d.doc_id), copy),
      h("p", {}, highlighted(d.text, d.highlight)));
    dialog.querySelector(".close").focus();
  } catch (e) { body.replaceChildren(h("button", { class: "close", "aria-label": "Close", onclick: () => dialog.close() }, "✕"), h("p", { class: "error" }, e.message)); }
}
const docLink = (id, query) => h("button", { class: "chip", onclick: () => openDoc(id, query) }, String(id));

// ---------- charts (SVG) ----------
const NS = "http://www.w3.org/2000/svg";
function s(tag, attrs, text) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text != null) el.textContent = text;
  return el;
}
function tooltip(el, text) {
  const tip = $("#tip");
  el.addEventListener("pointermove", (e) => { tip.hidden = false; tip.textContent = text; tip.style.left = Math.min(e.clientX + 12, innerWidth - 230) + "px"; tip.style.top = e.clientY + 14 + "px"; });
  el.addEventListener("pointerleave", () => (tip.hidden = true));
}
const legend = (names) => h("div", { class: "legend" }, names.map((n, i) => h("span", {}, h("i", { style: `background:var(--s${i + 1})` }), n)));
function frame(max, yLabel, title) {
  const svg = s("svg", { class: "chart", viewBox: "0 0 700 290", role: "img", "aria-label": title });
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
  const svg = frame(max, yLabel, title), width = 630 / groups.length, bar = Math.min(34, width / 3);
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
  return card(h("h3", {}, title), names.length > 1 ? legend(names) : null, svg);
}
function scatter(title, yLabel, xLabel, series, names) {
  const all = series.flat();
  const maxX = Math.max(...all.map((p) => p.x), 1), maxY = Math.max(...all.map((p) => p.y), 1e-9);
  const svg = frame(maxY, yLabel, title);
  series.forEach((pts, i) => pts.forEach((p) => {
    const cx = 60 + (p.x / maxX) * 625, cy = 240 - (p.y / maxY) * 220;
    // circles for the first series, squares for the second: identity is not colour alone
    const m = i === 0 ? s("circle", { cx, cy, r: 4, fill: "var(--s1)", "fill-opacity": .8 })
      : s("rect", { x: cx - 3.5, y: cy - 3.5, width: 7, height: 7, fill: "none", stroke: "var(--s2)", "stroke-width": 2 });
    tooltip(m, p.label);
    svg.append(m);
  }));
  for (let i = 0; i <= 4; i++) svg.append(s("text", { x: 60 + i * 156, y: 258, "text-anchor": "middle" }, Math.round(maxX * i / 4)));
  svg.append(s("text", { x: 375, y: 278, "text-anchor": "middle" }, xLabel));
  return card(h("h3", {}, title), legend(names), svg);
}

// ---------- routing helpers ----------
function route() {
  const [name, query = ""] = location.hash.slice(1).split("?");
  return { name: decodeURIComponent(name || ""), params: new URLSearchParams(query) };
}
const views = {};
const Icon = () => { const svg = s("svg", { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "aria-hidden": "true" }); svg.append(s("circle", { cx: 11, cy: 11, r: 7 }), s("path", { d: "M20 20l-4-4" })); return svg; };

// ---------- Search ----------
const MODES = {
  boolean: { label: "Boolean", hint: 'Combine words with AND, OR, NOT and ( ). Words side by side mean AND. Use "quotes" for an exact phrase.', placeholder: "cancer AND (mouse OR rat) NOT human",
    examples: ["medical AND image", "robot OR vision", "cancer AND (mouse OR rat) NOT human", "zzzrareterm AND unrelatedterm"] },
  phrase: { label: "Exact phrase", hint: "Finds the words next to each other, in this order, using the positional index.", placeholder: "stem cells",
    examples: ["stem cells", "gene expression", "blood pressure", "immune response"] },
  bm25: { label: "Ranked (BM25)", hint: "Ranks documents by how well their words match the question. Write a normal sentence.", placeholder: "Does vitamin D reduce the risk of cancer?",
    examples: ["vitamin D and cancer risk", "mutations that increase breast cancer risk", "how vaccines protect against infection"] },
  semantic: { label: "Semantic", hint: "Finds documents with a similar meaning, even when they use different words (MiniLM embeddings).", placeholder: "AI methods for detecting diseases from images",
    examples: ["AI methods for detecting diseases from images", "how do immune cells fight infection", "why do people become obese"] },
  hybrid: { label: "Hybrid", hint: "Combines the BM25 and semantic rankings (reciprocal rank fusion). Best recall in our experiments.", placeholder: "Does vitamin D reduce the risk of cancer?",
    examples: ["vitamin D and cancer risk", "AI methods for detecting diseases from images"] },
};
const RANKED = ["bm25", "semantic", "hybrid"];

views.Search = () => {
  const p = route().params;
  let mode = MODES[p.get("mode")] ? p.get("mode") : "boolean";
  let offset = Math.max(0, parseInt(p.get("offset")) || 0);
  const q = h("input", { id: "q", class: "big", type: "search", maxlength: 500, autocomplete: "off", "aria-label": "Search query", placeholder: MODES[mode].placeholder });
  q.value = p.get("q") || "";
  const limit = select([["10", "10"], ["25", "25"], ["50", "50"], ["100", "100"]], p.get("limit") || "10");
  const sort = select([["docid", "Document ID"], ["relevance", "BM25 relevance"]], p.get("sort") || "docid");
  const skips = h("input", { type: "checkbox", checked: p.get("skips") === "1" });
  const strategy = select(STRATEGIES, p.get("strategy") || "sqrt");
  const hint = h("p", { class: "hint" }), examples = h("div", { class: "examples" }), recent = h("div", { class: "examples" });
  const out = h("div"), go = h("button", { class: "primary", type: "submit" }, "Search");
  const booleanOnly = [sort, skips, strategy];

  const seg = h("div", { class: "seg", role: "radiogroup", "aria-label": "Search mode" }, Object.entries(MODES).map(([id, m]) =>
    h("label", {}, h("input", { type: "radio", name: "mode", value: id, checked: id === mode, onchange: () => setMode(id) }), h("span", {}, m.label))));
  const optionsNote = h("p", { class: "muted small" });
  function setMode(id, refocus = true) {
    mode = id;
    hint.textContent = MODES[id].hint;
    q.placeholder = MODES[id].placeholder;
    const lexical = id === "boolean" || id === "phrase";
    booleanOnly.forEach((el) => (el.disabled = !lexical));
    optionsNote.textContent = lexical ? "" : "Order and skip pointers apply to Boolean and phrase searches only.";
    examples.replaceChildren(...[h("span", {}, "Try:"), MODES[id].examples.map((t) => h("button", { class: "chip", type: "button", onclick: () => { q.value = t; offset = 0; search(); } }, t))].flat(Infinity));
    seg.querySelector(`input[value=${id}]`).checked = true;
    if (refocus) q.focus();
  }
  function showRecent() {
    const list = store.get("ir.recent", []);
    recent.replaceChildren(...(list.length ? [h("span", {}, "Recent:"), ...list.map((r) => h("button", { class: "chip", type: "button", onclick: () => { q.value = r.q; setMode(r.mode, false); offset = 0; search(); } }, r.q)),
      h("button", { class: "chip", type: "button", onclick: () => { store.set("ir.recent", []); showRecent(); } }, "Clear")] : []));
  }
  function remember(query) {
    const list = store.get("ir.recent", []).filter((r) => !(r.q === query && r.mode === mode));
    store.set("ir.recent", [{ q: query, mode }, ...list].slice(0, 6));
    showRecent();
  }
  function writeHash(n) {
    const sp = new URLSearchParams({ q: q.value.trim(), mode });
    if (offset) sp.set("offset", offset);
    if (n !== 10) sp.set("limit", n);
    if (!sort.disabled && sort.value !== "docid") sp.set("sort", sort.value);
    if (!skips.disabled && skips.checked) { sp.set("skips", "1"); sp.set("strategy", strategy.value); }
    history.replaceState(null, "", "#Search?" + sp);
  }
  const empty = (query) => card(h("div", { class: "empty" }, h("h3", {}, "No documents match this query"),
    h("p", { class: "muted" }, "Try one of these:"),
    h("ul", {}, mode === "boolean" ? [h("li", {}, "fewer or more general words"), h("li", {}, "OR instead of AND"), h("li", {}, "removing a NOT")] : [h("li", {}, "different words"), h("li", {}, "the Semantic or Hybrid mode for meaning-based search")]),
    mode === "boolean" && /\bAND\b/.test(query) ? h("div", {}, h("button", { onclick: () => { q.value = query.replace(/\bAND\b/g, "OR"); offset = 0; search(); } }, "Run it with OR instead")) : null));

  function search() {
    const query = q.value.trim(), n = +limit.value;
    if (!query) { out.replaceChildren(card(h("p", { class: "muted" }, "Type a query above, or pick one of the examples."))); q.focus(); return; }
    remember(query); writeHash(n);
    run(out, go, async () => {
      const r = await api("search", { q: query, mode, limit: n, offset, sort: sort.disabled ? "docid" : sort.value, skips: !skips.disabled && skips.checked, strategy: strategy.value, ...opts() });
      const ranked = RANKED.includes(r.mode), page = Math.floor(offset / n) + 1, pages = Math.max(1, Math.ceil(r.total / n));
      const max = Math.max(...r.results.map((d) => d.score || 0), 1e-9);
      const head = card(h("div", { class: "summary", role: "status" }, h("strong", {}, fmt(r.total)),
        h("span", {}, ranked ? "top results" : r.total === 1 ? "matching document" : "matching documents"),
        h("span", { class: "muted" }, `${r.time_ms} ms`), r.comparisons != null ? h("span", { class: "muted" }, `${fmt(r.comparisons)} comparisons`) : null),
        h("div", { class: "terms" }, h("span", { class: "muted", title: "Your query after stop-word removal and stemming" }, "Searched as: "), r.terms.length ? r.terms.map((t) => h("span", { class: "chip static" }, t)) : h("span", { class: "muted" }, "no indexable words")),
        r.ignored?.length ? h("p", { class: "muted small" }, "Ignored stop words: " + r.ignored.join(", ")) : null,
        r.plan?.length ? h("details", { class: "opts" }, h("summary", {}, "How the query was evaluated"), table(["Step", "Matches"], r.plan.map((x) => [x.step, fmt(x.matches)]))) : null);
      const list = r.results.map((d) => h("article", { class: "card result" },
        h("h3", {}, h("button", { onclick: () => openDoc(d.doc_id, query) }, highlighted(d.title || "(no title)", d.highlight))),
        h("div", { class: "meta" }, h("span", { class: "badge" }, "ID " + d.doc_id),
          d.score != null ? h("span", { class: "muted", title: "Score relative to the best result on this page" }, h("span", { class: "scorebar" }, h("i", { style: `width:${Math.max(4, d.score / max * 100)}%` })), d.score) : null,
          d.positions ? h("span", { class: "muted" }, "phrase starts at position " + d.positions.slice(0, 5).join(", ")) : null),
        h("p", {}, highlighted(d.snippet, d.highlight))));
      const pager = pages > 1 ? h("div", { class: "pager" },
        h("button", { disabled: offset === 0, onclick: () => { offset = Math.max(0, offset - n); search(); head.scrollIntoView(); } }, "← Previous"),
        h("span", { class: "muted" }, `Page ${page} of ${pages}`),
        h("button", { disabled: offset + n >= r.total, onclick: () => { offset += n; search(); head.scrollIntoView(); } }, "Next →")) : null;
      return [head, ...(list.length ? list : [empty(query)]), pager];
    });
  }
  setMode(mode, false); showRecent();
  const form = h("form", { onsubmit: (e) => { e.preventDefault(); offset = 0; search(); } },
    h("div", { class: "searchrow" }, h("div", { class: "searchbox", style: "flex:1;display:flex" }, Icon(), q), go),
    seg, hint,
    h("details", { class: "opts", open: p.has("sort") || p.has("skips") }, h("summary", {}, "More options"),
      h("div", { class: "row" }, field("Results per page", limit), field("Order of results", sort),
        h("label", { class: "switch" }, skips, h("span", {}, "Use skip pointers")), field("Skip layout", strategy)), optionsNote),
    examples, recent);
  if (q.value) queueMicrotask(search);
  return [pageHead("Search the collection", "5,183 scientific abstracts, indexed from scratch. Choose how to search, then ask."), card(form), out];
};

// ---------- Index ----------
views.Index = () => {
  const statsOut = h("div"), termOut = h("div"), vocabOut = h("div");
  const load = (rebuild) => run(statsOut, null, async () => {
    const d = rebuild ? await api("rebuild", opts(), null) : await api("stats", opts());
    const z = d.size_bytes, mb = (b) => (b / 1048576).toFixed(2) + " MB";
    return card(h("h2", {}, "Corpus and index statistics"), tiles([["Documents", fmt(d.documents)], ["Vocabulary", fmt(d.vocabulary)], ["Indexed tokens", fmt(d.indexed_tokens)], ["Postings", fmt(d.postings)], ["Avg. length", d.average_document_length], ["Build time", d.build_seconds + " s"], ["Inverted (compact)", mb(z.inverted_compact)], ["Positional (compact)", mb(z.positional_compact)], ["In memory (approx.)", mb(z.memory_estimate)]]),
      d.top_terms ? h("p", {}, h("span", { class: "muted" }, "Most frequent terms: "), d.top_terms.map((t) => h("button", { class: "chip", onclick: () => { term.value = t.term; look(); term.scrollIntoView({ block: "center" }); } }, `${t.term} (${t.df})`))) : null,
      h("button", { onclick: () => load(true) }, "Rebuild index now"));
  });
  const term = input("retrieval", { maxlength: 100 }), strategy = select(STRATEGIES), prefix = input("neuro", { maxlength: 50 });
  const look = () => run(termOut, null, async () => {
    const d = await api("term", { term: term.value, strategy: strategy.value, ...opts() });
    if (!d.df) return h("p", { class: "muted" }, "This term is not in the index (it may be a stop word, or spelled differently after stemming).");
    return [h("p", {}, h("b", {}, d.term), ` · appears in ${fmt(d.df)} documents · idf ${d.idf} · ${d.skip_count} skip pointers`),
      h("h3", {}, "Postings list (first 200)"), h("div", { class: "scroll" }, h("div", { style: "padding:8px" }, d.postings.map((id) => docLink(id)))),
      h("h3", {}, "Positional postings (first 50 documents)"), table(["Document", "Positions"], Object.entries(d.positions).map(([k, v]) => [docLink(+k), v.join(", ")])),
      h("h3", {}, "Skip pointers (from → to document ID)"), h("div", { class: "scroll" }, h("div", { style: "padding:8px" }, d.skips.map((k) => h("span", { class: "chip static" }, `${k.from} → ${k.to}`))))];
  });
  const browse = () => run(vocabOut, null, async () => {
    const d = await api("vocabulary", { prefix: prefix.value, limit: 200, ...opts() });
    return [h("p", { class: "muted" }, `${fmt(d.total)} terms start with this prefix`), h("div", { class: "scroll" }, h("div", { style: "padding:8px" }, d.terms.map((t) => h("button", { class: "chip", onclick: () => { term.value = t.term; look(); term.scrollIntoView({ block: "center" }); } }, `${t.term} (${t.df})`))))];
  });
  load(false);
  return [pageHead("Index explorer", "Look inside the dictionary, postings lists and positional index."), statsOut,
    card(h("h2", {}, "Look up a term"), h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); look(); } }, field("Term", term, "grow"), field("Skip layout", strategy), h("button", { class: "primary" }, "Show postings")), termOut),
    card(h("h2", {}, "Browse the dictionary"), h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); browse(); } }, field("Prefix", prefix), h("button", {}, "List terms")), vocabOut)];
};

// ---------- Preprocessing ----------
views.Preprocessing = () => {
  const text = h("textarea", { maxlength: 5000, "aria-label": "Text to process" }, "Researchers are developing intelligent retrieval systems");
  const out = h("div"), go = h("button", { class: "primary" }, "Process");
  const show = () => run(out, go, async () => {
    const examples = [text.value, "The cells were analyzed using fluorescence-activated sorting.", "T-cell receptors don't bind these antigens!", "Naïve mice showed INCREASED expression of TNF-α (p < 0.05)."];
    const results = await Promise.all(examples.map((t) => api("preprocess", null, { text: t, ...opts() })));
    return results.map((r, i) => card(h("h3", { style: "margin-top:0" }, i === 0 ? "Your text" : "Example " + i),
      table(["Stage", "Result"], [["Original", r.original], ["Tokens (lower-cased, punctuation removed)", r.tokens.join(" | ")], ["Stop words removed", r.removed_stopwords.join(" | ") || "none"], ["Indexed terms", h("b", {}, r.terms.join(" | "))]])));
  });
  go.addEventListener("click", show);
  show();
  return [pageHead("Preprocessing", "See every stage a text goes through before it is indexed. Change the index settings (top right) to compare."), card(text, h("div", { class: "mt" }, go)), out];
};

// ---------- Pointer trace ----------
views["Pointer trace"] = () => {
  const p = route().params;
  const a = input(p.get("a") || "cancer"), b = input(p.get("b") || "therapy"), strategy = select(STRATEGIES), out = h("div"), go = h("button", { class: "primary" }, "Trace");
  const show = () => run(out, go, async () => {
    history.replaceState(null, "", "#Pointer%20trace?" + new URLSearchParams({ a: a.value, b: b.value }));
    const r = await api("intersect", { a: a.value, b: b.value, strategy: strategy.value, ...opts() });
    const hits = new Set(r.standard.result);
    const list = (name, ids, total) => h("div", {}, h("b", {}, name), h("span", { class: "muted" }, ` · ${fmt(total)} documents`), h("div", { class: "listbox" }, ids.map((id, i) => [hits.has(id) ? h("mark", {}, id) : String(id), i < ids.length - 1 ? ", " : ""]), total > ids.length ? " …" : ""));
    const block = (name, t) => h("div", { class: "card" }, h("h3", { style: "margin-top:0" }, name), tiles([["Comparisons", fmt(t.comparisons)], ["Matches", t.result.length], ["Skips taken", t.skips_taken]]),
      h("div", { class: "mt" }, table(["#", "P1 index", "P2 index", "Action", "Comparisons so far"], t.steps.map((x, i) => [i + 1, x.i, x.j, x.action, x.comparisons]))),
      t.truncated ? h("p", { class: "muted small" }, "Trace shortened; the totals cover the full run.") : null);
    const saved = r.standard.comparisons - r.skip.comparisons;
    return [card(h("div", { class: "grid2" }, list(`P1 = ${r.terms[0]}`, r.p1, r.lengths[0]), list(`P2 = ${r.terms[1]}`, r.p2, r.lengths[1])),
      h("div", { class: "callout" }, saved > 0 ? `Skip pointers saved ${saved} of ${r.standard.comparisons} comparisons (${Math.round(saved / r.standard.comparisons * 100)}%).` : saved < 0 ? `Skip pointers used ${-saved} more comparisons here (${Math.round(-saved / r.standard.comparisons * 100)}% overhead).` : "Both versions made the same number of comparisons."),
      h("p", {}, h("b", {}, "Matching documents: "), r.standard.result.length ? r.standard.result.slice(0, 100).map((id) => docLink(id)) : "none")),
      h("div", { class: "compare" }, block("A · Standard two-pointer merge", r.standard), block("B · With skip pointers", r.skip))];
  });
  const form = h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); show(); } }, field("Term 1", a), field("Term 2", b), field("Skip layout", strategy), go);
  show();
  return [pageHead("Pointer trace", "Watch the two pointers walk through two postings lists, with and without skip pointers."), card(form), out];
};

// ---------- Experiments ----------
views.Experiments = () => {
  const count = input("90", { type: "number", min: 1, max: 150 }), repeats = input("5", { type: "number", min: 1, max: 15 }), loops = input("10", { type: "number", min: 1, max: 50 }), seed = input("42", { type: "number" }), strategy = select(STRATEGIES);
  const custom = h("textarea", { "aria-label": "Custom queries", placeholder: "Optional: your own queries, one per line, e.g.\ncell AND cancer\nprotein AND bind" });
  const out = h("div"), scaleOut = h("div"), go = h("button", { class: "primary" }, "Run experiment");
  go.addEventListener("click", () => run(out, go, async () => {
    const r = await api("experiments/efficiency", null, { count: +count.value, repeats: +repeats.value, loops: +loops.value, seed: +seed.value, strategy: strategy.value, queries: custom.value.split("\n").map((x) => x.trim()).filter(Boolean), ...opts() });
    const cats = Object.entries(r.summary.by_category), o = r.summary.overall, names = ["Standard", "Skip pointers"];
    const points = (key) => r.rows.map((x) => ({ x: x.len1 + x.len2, y: x[key], label: `${x.query}\nlengths ${x.len1} / ${x.len2}\n${key}: ${x[key]}` }));
    const dc = pctChange(o.standard_comparisons, o.skip_comparisons), dt = pctChange(o.standard_ms, o.skip_ms);
    return [h("div", { class: "callout", role: "status" }, h("b", {}, "Result: "), `on average skip pointers used ${Math.abs(dc).toFixed(1)}% ${dc <= 0 ? "fewer" : "more"} comparisons and were ${Math.abs(dt).toFixed(1)}% ${dt <= 0 ? "faster" : "slower"} than the standard merge (${o.queries} queries). Check the categories below to see where they help.`),
      card(tiles([["Queries", o.queries], ["Comparisons, standard", num(o.standard_comparisons, 1)], ["Comparisons, skip", num(o.skip_comparisons, 1)], ["Mean ms, standard", num(o.standard_ms, 4)], ["Mean ms, skip", num(o.skip_ms, 4)], ["Skip used fewer comparisons", `${o.fewer_comparisons}/${o.queries}`], ["Skip was faster", `${o.faster}/${o.queries}`]])),
      barChart("Average query processing time by list-length category", "ms", cats.map(([k, v]) => ({ label: k, values: [v.standard_ms, v.skip_ms] })), names),
      barChart("Average comparisons by category", "comparisons", cats.map(([k, v]) => ({ label: k, values: [v.standard_comparisons, v.skip_comparisons] })), names),
      scatter("Comparisons against combined posting-list length", "comparisons", "len1 + len2", [points("standard_comparisons"), points("skip_comparisons")], names),
      card(h("h3", { style: "margin-top:0" }, "Per-query measurements"), csvButton("efficiency.csv", r.rows), h("div", { class: "mt" }, table(["Query", "Lengths", "Matches", "Std comp.", "Skip comp.", "Std ms", "Skip ms"], r.rows.map((x) => [x.query, `${x.len1} / ${x.len2}`, x.matches, x.standard_comparisons, x.skip_comparisons, num(x.standard_ms, 4), num(x.skip_ms, 4)]))))];
  }));
  const scale = h("button", {}, "Run scaling experiment");
  scale.addEventListener("click", () => run(scaleOut, scale, async () => {
    const r = await api("experiments/scaling");
    return [barChart("Indexing time as the corpus grows", "seconds", r.map((x) => ({ label: x.documents + " docs", values: [x.build_seconds] })), ["Build time"]),
      barChart("Compact index size", "MB", r.map((x) => ({ label: x.documents + " docs", values: [x.inverted_bytes / 1048576, x.positional_bytes / 1048576] })), ["Inverted", "Positional"]),
      csvButton("scaling.csv", r)];
  }));
  return [pageHead("Experiments", "Compare standard and skip-pointer intersection, and measure how the index grows."),
    card(h("h2", {}, "Standard vs skip-pointer intersection"), h("div", { class: "row" }, field("Queries", count), field("Timing batches", repeats), field("Runs per batch", loops), field("Random seed", seed), field("Skip layout", strategy), go), h("div", { class: "mt" }, custom),
      h("p", { class: "muted small" }, "Time is the median over the batches of the mean run time. Skip tables are built before timing. Timings on shared servers are noisy; comparison counts are exact.")), out,
    card(h("h2", {}, "Index scaling"), scale), scaleOut];
};

// ---------- Evaluation ----------
views.Evaluation = () => {
  const split = select([["test", "test (300 queries)"], ["train", "train (809 queries)"]]), k = input("10", { type: "number", min: 1, max: 100 });
  const out = h("div"), go = h("button", { class: "primary" }, "Evaluate all systems"), detail = h("div");
  go.addEventListener("click", async () => {
    go.disabled = true;
    try {
      const systems = await api("systems"), ids = Object.keys(systems), all = [];
      for (const [i, id] of ids.entries()) {
        out.replaceChildren(card(h("div", { class: "progress", role: "status" }, h("div", { class: "track" }, h("i", { style: `width:${i / ids.length * 100}%` })), h("p", { class: "muted" }, `Evaluating ${i + 1} of ${ids.length}: ${systems[id]}`))));
        all.push(await api("evaluate", { system: id, split: split.value, k: k.value, ...opts() }));
      }
      const best = {};
      for (const key of ["precision", "recall", "f1", "mrr", "ndcg"]) best[key] = Math.max(...all.map((r) => r.mean[key] ?? -1));
      const m = (r, key) => (r.mean[key] == null ? "–" : r.mean[key] === best[key] ? h("b", { class: "best" }, num(r.mean[key])) : num(r.mean[key]));
      out.replaceChildren(card(table(["System", "Precision", "Recall", "F1", "MRR", "nDCG", "Avg. retrieved", "Empty queries"], all.map((r) => [h("button", { class: "chip", onclick: () => show(r) }, r.label), m(r, "precision"), m(r, "recall"), m(r, "f1"), m(r, "mrr"), m(r, "ndcg"), num(r.mean.retrieved, 1), r.mean.empty_results])),
        h("p", { class: "muted small" }, "Macro-averages; ★ marks the best value in a column. Ranked systems are cut at k. Select a system name for per-query results."), csvButton("effectiveness.csv", all.map((r) => ({ system: r.system, ...r.mean })))),
        barChart("Precision and recall by system", "score", all.map((r) => ({ label: r.system.replace("bool_", ""), values: [r.mean.precision, r.mean.recall] })), ["Precision", "Recall"]));
    } catch (e) { out.replaceChildren(errorBox(e.message, () => go.click())); } finally { go.disabled = false; }
  });
  const show = (r) => { detail.replaceChildren(card(h("h3", { style: "margin-top:0" }, r.label), csvButton(r.system + ".csv", r.rows),
    h("div", { class: "mt" }, table(["Query ID", "Retrieved", "Relevant", "Hits", "P", "R", "F1"], r.rows.map((x) => [x.query_id, x.retrieved, x.relevant, x.hits, num(x.precision, 2), num(x.recall, 2), num(x.f1, 2)]))))); detail.scrollIntoView({ block: "start" }); };

  const q = input("stem AND cell AND differentiation", { maxlength: 500 }), mode = select(Object.entries(MODES).map(([id, m]) => [id, m.label])), rel = input("", { placeholder: "relevant document IDs, e.g. 4983, 5836" }), judged = h("div"), results = h("div"), picked = new Set();
  const sync = () => (rel.value = [...picked].join(", "));
  const fetchBtn = h("button", {}, "1. Show results to judge");
  fetchBtn.addEventListener("click", () => run(results, fetchBtn, async () => {
    const r = await api("search", { q: q.value, mode: mode.value, limit: 25, ...opts() });
    picked.clear(); sync();
    return r.results.length ? table(["Relevant?", "ID", "Title"], r.results.map((d) => [h("input", { type: "checkbox", "aria-label": "relevant " + d.doc_id, onchange: (e) => { e.target.checked ? picked.add(d.doc_id) : picked.delete(d.doc_id); sync(); } }), docLink(d.doc_id, q.value), d.title])) : h("p", { class: "muted" }, "No results to judge.");
  }));
  const score = h("button", { class: "primary" }, "2. Compute P / R / F1");
  score.addEventListener("click", () => run(judged, score, async () => {
    const ids = rel.value.split(/[\s,]+/).filter(Boolean).map(Number);
    if (!ids.length || ids.some((x) => !Number.isInteger(x))) throw new Error("Enter at least one relevant document ID.");
    const r = await api("evaluate/custom", null, { query: q.value, mode: mode.value, relevant: ids, k: +k.value });
    return [tiles([["Precision", num(r.precision)], ["Recall", num(r.recall)], ["F1", num(r.f1)], ["Retrieved", r.retrieved], ["Relevant", r.relevant]]), h("p", {}, h("b", {}, "Missed: "), r.missed.length ? r.missed.map((id) => docLink(id)) : "none"), h("p", {}, h("b", {}, "Retrieved but not relevant: "), r.false_positives.length ? r.false_positives.map((id) => docLink(id)) : "none")];
  }));

  const find = input("cell", { maxlength: 100 }), qs = h("div"), findBtn = h("button", {}, "Find judged queries");
  findBtn.addEventListener("click", () => run(qs, findBtn, async () => {
    const r = await api("queries", { split: split.value, contains: find.value, limit: 50 });
    return table(["ID", "Query", "Relevant documents", ""], r.queries.map((x) => [x.query_id, x.text, x.relevant.map((id) => docLink(id)), h("button", { onclick: () => { q.value = x.text; mode.value = "bm25"; rel.value = x.relevant.join(", "); judged.replaceChildren(); judged.scrollIntoView({ block: "center" }); } }, "Use")]));
  }));

  const phrase = input("gene expression", { maxlength: 200 }), cmp = h("div"), cmpBtn = h("button", {}, "Compare");
  cmpBtn.addEventListener("click", () => run(cmp, cmpBtn, async () => {
    const r = await api("phrase-compare", { phrase: phrase.value });
    const rows = (list) => table(["ID", "Title", "Positions"], list.map((d) => [docLink(d.doc_id), d.title, Object.entries(d.positions).map(([t, p]) => `${t}: ${p.join(",")}`).join(" · ")]));
    return [h("div", { class: "callout" }, `${fmt(r.and_total)} documents contain all the words; only ${fmt(r.phrase_total)} contain the exact phrase.`), h("h3", {}, "Phrase matches"), rows(r.matched), h("h3", {}, "Rejected: words present but not adjacent"), rows(r.rejected)];
  }));
  return [pageHead("Evaluation", "Precision, recall and F1 against the expert SciFact judgments, or against your own."),
    card(h("h2", {}, "Effectiveness on the SciFact judgments"), h("div", { class: "row" }, field("Split", split), field("Cut-off k (ranked)", k), go)), out, detail,
    card(h("h2", {}, "Judge your own query"), h("div", { class: "row" }, field("Query", q, "grow"), field("Mode", mode), fetchBtn), h("div", { class: "mt" }, results), h("div", { class: "row mt" }, field("Relevant IDs", rel, "grow"), score), h("div", { class: "mt" }, judged),
      h("p", { class: "muted small" }, "Ticking only what the query returned cannot reveal missed documents. Add other relevant IDs by hand.")),
    card(h("h2", {}, "Browse the judged queries"), h("div", { class: "row" }, field("Containing", find), findBtn), h("div", { class: "mt" }, qs)),
    card(h("h2", {}, "Phrase search vs plain AND"), h("div", { class: "row" }, field("Phrase", phrase, "grow"), cmpBtn), h("div", { class: "mt" }, cmp))];
};

// ---------- Test cases ----------
views["Test cases"] = () => {
  const out = h("div"), go = h("button", { class: "primary" }, "Run all");
  const show = () => run(out, go, async () => {
    const r = await api("testcases", opts()), passed = r.filter((t) => t.passed).length;
    return [h("div", { class: "callout", role: "status" }, h("b", { class: passed === r.length ? "pass" : "fail" }, `${passed} of ${r.length} passed`), " · each result is compared with a brute-force scan of every document."),
      card(table(["Result", "Category", "Query", "Expected behaviour", "Matches", "Brute force", "Sample IDs"], r.map((t) => [h("span", { class: t.passed ? "pass" : "fail" }, t.passed ? "✓ PASS" : "✗ FAIL"), t.category, t.query, t.expected, t.matches, t.oracle_matches, t.sample.map((id) => docLink(id))])))];
  });
  go.addEventListener("click", show);
  show();
  return [pageHead("Test cases", "The assignment's minimum test cases, checked against a separate brute-force implementation."), card(go), out];
};

// ---------- Sandbox ----------
views.Sandbox = () => {
  const docs = h("textarea", { "aria-label": "Documents, one per line" }, "Deep learning for medical image analysis\nLearning that is deep helps a robot see\nRobot vision and underwater navigation\nA survey of medical imaging");
  const q = input('"deep learning" OR robot', { "aria-label": "Query" }), mode = select([["boolean", "Boolean"], ["phrase", "Exact phrase"]]), out = h("div"), go = h("button", { class: "primary" }, "Index and search");
  go.addEventListener("click", () => run(out, go, async () => {
    const lines = docs.value.split("\n").filter((x) => x.trim());
    const r = await api("sandbox", null, { documents: lines, query: q.value, mode: mode.value, ...opts() });
    return [card(h("h3", { style: "margin-top:0" }, "Matches"), r.matches.length ? table(["ID", "Document"], r.matches.map((i) => [i, lines[i - 1]])) : h("p", { class: "muted" }, "No matches.")),
      card(h("h3", { style: "margin-top:0" }, `Index (${r.vocabulary} terms)`), table(["Term", "Postings", "Positions"], r.index.map((t) => [t.term, t.postings.join(", "), Object.entries(t.positions).map(([d, p]) => `D${d}: [${p.join(",")}]`).join("  ")])))];
  }));
  return [pageHead("Sandbox", "Type your own documents (one per line, up to 200) and watch a temporary index being built. Nothing is stored."), card(docs, h("div", { class: "row mt" }, field("Query", q, "grow"), field("Mode", mode), go)), out];
};

// ---------- Report ----------
views.Report = () => [pageHead("Report and results", "Everything the experiments produced, ready to download."),
  card(h("h2", {}, "Documents"), h("p", {}, h("a", { href: "/report/Technical_Report.pdf" }, "Technical report (PDF)"), " · ", h("a", { href: "/report/Technical_Report.docx" }, "Technical report (Word)"), " · ", h("a", { href: "/docs" }, "API documentation"))),
  card(h("h2", {}, "Result files"), h("div", { class: "files" }, ["efficiency.csv", "effectiveness_summary.csv", "effectiveness_per_query.csv", "scaling.csv", "index_stats.csv", "skip_strategies.csv"].map((f) => h("a", { class: "chip", href: "/results/" + f }, f)))),
  h("div", { class: "grid2" }, ["time_by_category", "comparisons_vs_length", "effectiveness", "scaling"].map((f) => card(h("img", { class: "figure", loading: "lazy", src: `/results/figures/${f}.png`, alt: f.replace(/_/g, " ") }))))];

// ---------- navigation ----------
const NAMES = Object.keys(views);
let current = "Search";
function show(name) {
  current = name;
  $("#tip").hidden = true;
  $("#tabs").replaceChildren(...NAMES.map((n) => h("a", { href: "#" + encodeURIComponent(n), "aria-current": n === name ? "page" : null }, n)));
  $("#tabs").querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
  $("#view").replaceChildren(...views[name]());
  document.title = (name === "Search" ? "" : name + " · ") + "Mini IR · Academic search engine";
}
let first = true;
function fromHash() {
  const { name } = route();
  show(views[name] ? name : "Search");
  if (!first) { scrollTo(0, 0); }
  first = false;
}
addEventListener("hashchange", fromHash);

// ---------- settings, theme, dialog, shortcuts ----------
function applySettings() {
  const o = opts();
  $("#settings-note").textContent = o.stopwords && o.stemming ? "" : "(changed)";
  store.set("ir.opts", o);
}
const saved = store.get("ir.opts", null);
if (saved) { $("#opt-stop").checked = saved.stopwords; $("#opt-stem").checked = saved.stemming; }
applySettings();
$("#settings").addEventListener("change", () => { applySettings(); show(current); });
document.addEventListener("click", (e) => { const m = $("#settings"); if (m.open && !m.contains(e.target)) m.open = false; });

const THEMES = ["auto", "light", "dark"];
function setTheme(t) {
  if (t === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  $("#theme").textContent = { auto: "Auto theme", light: "Light", dark: "Dark" }[t];
  store.set("ir.theme", t === "auto" ? "" : t);
}
let theme = store.get("ir.theme", "") || "auto";
setTheme(theme);
$("#theme").addEventListener("click", () => { theme = THEMES[(THEMES.indexOf(theme) + 1) % 3]; setTheme(theme); });

$("#doc").addEventListener("click", (e) => { if (e.target === $("#doc")) $("#doc").close(); });
document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey) { const box = $("#q"); if (box) { e.preventDefault(); box.focus(); box.select(); } }
});
fromHash();
