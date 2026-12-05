// Builds report/Technical_Report.docx from results/. Run: node scripts/make_report.js
const fs = require("fs"), path = require("path");
const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, ImageRun, ShadingType, LevelFormat, Footer, PageNumber, AlignmentType, PageBreak } = require("docx");
const root = path.resolve(__dirname, ".."), R = (f) => path.join(root, "results", f);

function csv(file) {
  const rows = []; let row = [], cell = "", quoted = false;
  const text = fs.readFileSync(R(file), "utf8").replace(/\r/g, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
const stats = csv("index_stats.csv"), eff = csv("efficiency.csv"), strat = csv("skip_strategies.csv"), qual = csv("effectiveness_summary.csv"), scale = csv("scaling.csv"), tests = csv("test_cases.csv");
const meta = JSON.parse(fs.readFileSync(R("experiment_summary.json"))), ex = JSON.parse(fs.readFileSync(R("report_examples.json")));
const f = (x, d = 3) => Number(x).toFixed(d), int = (x) => Number(x).toLocaleString("en-US"), mb = (x) => f(x / 1048576, 2);
const sys = Object.fromEntries(qual.map((r) => [r.system, r])), base = stats[0], cats = meta.efficiency.by_category, all = meta.efficiency.overall;

const H1 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_1, text: t });
const H2 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_2, text: t });
const P = (t) => new Paragraph({ children: [new TextRun(t)] });
const B = (t) => new Paragraph({ numbering: { reference: "b", level: 0 }, children: [new TextRun(t)] });
const Code = (t) => t.split("\n").map((line) => new Paragraph({ style: "Code", children: [new TextRun(line)] }));
const Cap = (t) => new Paragraph({ style: "Cap", children: [new TextRun(t)] });
function T(head, rows, widths) {
  const total = 9020, w = widths ? widths.map((x) => Math.round(total * x / widths.reduce((a, b) => a + b))) : head.map(() => Math.floor(total / head.length));
  const row = (cells, isHead) => new TableRow({ tableHeader: isHead, cantSplit: true, children: cells.map((c, i) => new TableCell({
    width: { size: w[i], type: WidthType.DXA }, margins: { top: 40, bottom: 40, left: 80, right: 80 },
    shading: isHead ? { fill: "DCE8F7", type: ShadingType.CLEAR, color: "auto" } : undefined,
    children: [new Paragraph({ style: "Cell", children: [new TextRun({ text: String(c), bold: isHead })] })] })) });
  return new Table({ width: { size: w.reduce((a, b) => a + b), type: WidthType.DXA }, columnWidths: w, rows: [row(head, true), ...rows.map((r) => row(r, false))] });
}
function Fig(name, caption) {
  const data = fs.readFileSync(R("figures/" + name + ".png"));
  const wpx = data.readUInt32BE(16), hpx = data.readUInt32BE(20), width = 560;
  return [new Paragraph({ keepNext: true, children: [new ImageRun({ type: "png", data, transformation: { width, height: Math.round(width * hpx / wpx) }, altText: { name, title: caption, description: caption } })] }), Cap(caption)];
}

const body = [
  new Paragraph({ style: "Cap", children: [new TextRun("Arab Academy for Science, Technology and Maritime Transport · College of Artificial Intelligence, Alamein")] }),
  new Paragraph({ heading: HeadingLevel.TITLE, text: "Design and Implementation of a Mini Academic Information Retrieval Engine" }),
  P("M.Sc. in Artificial Intelligence · Intelligent Information Retrieval · Assignment Project"),
  P("Prepared for: Assoc. Prof. Ahmed Mohamed Mansour El-Shaer"),
  P("Team members: [add names and student IDs]"),
  P("Repository and live demo: [add links]"),

  H1("1. Introduction and problem definition"),
  P("The goal is a compact but complete retrieval system for scientific abstracts whose core data structures and algorithms are implemented directly rather than delegated to a search library. A user supplies a Boolean query, an exact phrase or a free-text question, and the system returns the matching documents. The project asks two experimental questions: when do skip pointers make postings intersection cheaper, and how well do lexical and semantic methods find the documents that experts judged relevant?"),
  P("The system is a Python package (ir/) with a FastAPI web application (app.py). The preprocessing, inverted and positional index, merge algorithms, skip pointers, Boolean parser, phrase matcher, BM25 and evaluation measures are written in the project. Third-party libraries are used only for stemming (snowballstemmer), the web layer, numerical arrays, plotting and running the embedding model."),

  H1("2. Dataset and corpus statistics"),
  P("The corpus is SciFact (Wadden et al., 2020) in the BEIR distribution (Thakur et al., 2021): scientific paper titles and abstracts, mainly biomedical, with expert-written claims as queries and relevance judgments. SciFact is released under a Creative Commons non-commercial licence (CC BY-NC); it is used here for coursework only."),
  P("Source: https://public.ukp.informatik.tu-darmstadt.de/thakur/BEIR/datasets/scifact.zip. The collection exceeds the recommended 500–2,000 documents, which the assignment permits; the whole corpus is kept so that the published judgments remain valid."),
  T(["Property", "Value"], [["Documents", int(base.documents)], ["Fields", "ID, title, abstract (no keywords)"], ["Queries in file", int(ex.claims)], ["Judged queries", "300 test, 809 train"], ["Vocabulary (default settings)", int(base.vocabulary)], ["Indexed tokens", int(base.indexed_tokens)], ["Postings (term–document pairs)", int(base.postings)], ["Average indexed tokens per document", f(base.indexed_tokens / base.documents, 1)]]),
  Cap("Table 1. Corpus statistics."),
  P("A data check found unique IDs, no empty titles or abstracts, no exact duplicate documents and no judgment pointing to a missing document or query. Each query has only about 1.1 relevant documents on average, which strongly limits the precision any system can reach at a cut-off of 10."),

  H1("3. Text preprocessing methodology"),
  B("Tokenisation: runs of letters and digits from any alphabet form tokens. Punctuation, hyphens and symbols separate them."),
  B("Case and accents: Unicode compatibility decomposition, removal of combining marks, then lower-casing."),
  B("Stop words: a compact English list written into the code."),
  B("Stemming: the Snowball (Porter2) English stemmer. Stemming was chosen over lemmatisation because it needs no part-of-speech tagging or external dictionary and behaves identically for documents and queries."),
  P("Greek letters are deliberately kept. An early version kept only a–z and digits, so “factor β receptor” lost the β and wrongly matched the phrase “factor receptor”."),
  P("Positions are counted before stop words are removed. A removed word therefore still occupies a slot, and distances inside a phrase stay as written."),
  T(["Before", "Tokens removed as stop words", "Indexed terms"], ex.pre.map((e) => [e.original, e.removed_stopwords.join(", ") || "none", e.terms.join(" ")]), [4, 2, 4]),
  Cap("Table 2. Before and after preprocessing."),
  T(["Stop words removed", "Stemming", "Vocabulary", "Tokens", "Positional MB", "Recall@10", "MRR@10"], stats.map((s) => [s.remove_stopwords === "True" ? "yes" : "no", s.stemming === "True" ? "yes" : "no", int(s.vocabulary), int(s.indexed_tokens), mb(s.positional_compact), f(s["bm25_recall@10"]), f(s["bm25_mrr@10"])])),
  Cap("Table 3. Effect of preprocessing choices (BM25, 300 test queries)."),
  P(`The default (both on) gives the highest BM25 recall and MRR of the four settings. Stemming reduces the vocabulary from ${int(stats[1].vocabulary)} to ${int(stats[0].vocabulary)} terms and stop-word removal cuts indexed tokens from ${int(stats[2].indexed_tokens)} to ${int(stats[0].indexed_tokens)}. These settings were compared on the test queries, so the differences describe this collection and are not a tuned estimate for unseen data.`),

  H1("4. Inverted-index design and data structures"),
  P("Documents are processed in ascending ID order, so every postings list is built already sorted and without duplicates. Two hash maps are kept:"),
  B("postings: term → ordered list of document IDs, used by the Boolean operators;"),
  B("positions: term → {document ID → ordered list of positions}, used by phrase search and term frequency."),
  P("Document lengths are stored for BM25. Title and abstract are indexed together, with a gap of 100 positions between them so that a phrase cannot start in the title and end in the abstract. A dictionary lookup takes constant expected time, and construction is linear in the number of tokens."),
  ...Code(Object.entries(ex.sample).map(([t, l]) => `${t.padEnd(8)} → [${l.join(", ")}, ...]`).join("\n")),
  Cap("Sample postings lists (first six entries)."),
  T(["Measure", "Size"], [["Inverted index, compact estimate (4 bytes per posting plus term text)", mb(base.inverted_compact) + " MB"], ["Positional index, compact estimate", mb(base.positional_compact) + " MB"], ["In-memory CPython objects (approximate)", mb(base.memory_estimate) + " MB"], ["Build time on the test machine", f(base.build_seconds, 2) + " s"]], [3, 1]),
  Cap("Table 4. Index size and construction time."),
  P("The in-memory figure is far larger than the compact estimate because each Python integer and list is a separate object. Compressed postings (gap and variable-byte coding) would reduce storage further and are not implemented."),

  H1("5. Boolean query processing and postings intersection"),
  H2("5.1 Grammar and evaluation order"),
  P("A recursive-descent parser turns the query into a tree. Evaluation order is parentheses, then NOT, then AND, then OR; operators of equal rank apply left to right; adjacent operands imply AND. Thus “a NOT b” means a AND (NOT b), and “a OR b AND c” means a OR (b AND c). Quoted text is evaluated as a phrase. A stand-alone NOT is the complement with respect to all document IDs; inside an AND it is computed as a cheaper difference. Positive AND operands are intersected shortest-first, which changes cost but not results. Stop words in a query are ignored and reported. Malformed queries return an explanatory error."),
  H2("5.2 Two-pointer intersection"),
  ...Code("while i < len(P1) and j < len(P2):\n    if P1[i] == P2[j]:   output P1[i]; i += 1; j += 1\n    elif P1[i] < P2[j]:  i += 1\n    else:                j += 1"),
  P("The algorithm takes O(m + n) time. No language set operations are used for AND, OR (merge) or NOT (difference). One comparison means one three-way decision between two document IDs."),
  H2("5.3 Pointer trace"),
  P(`Query: malaria AND vaccine (terms “malaria” and “vaccin”, list lengths ${ex.len[0]} and ${ex.len[1]}). The standard merge makes ${ex.trace.comparisons} comparisons and returns ${ex.trace.result.length} documents. The first twelve steps are:`),
  T(["Step", "i", "j", "Pointer movement"], ex.trace.steps.slice(0, 12).map((s, n) => [n + 1, s.i, s.j, s.action]), [1, 1, 1, 8]),
  Cap("Table 5. Pointer movement. The web page “Pointer trace” shows any pair in full."),
  H2("5.4 Minimum test cases"),
  T(["Category", "Query", "Matches", "Equals brute force"], tests.map((t) => [t.category, t.query, t.matches, t.passed === "True" ? "yes" : "NO"]), [2, 4, 1, 2]),
  Cap("Table 6. Required test cases, each checked against a scan of every document."),
  P("The assignment’s example phrase “deep learning” has no occurrence in this collection, so it correctly returns nothing; “stem cells” is added as a phrase that does occur."),

  H1("6. Skip-pointer design"),
  P("For a list of length L the default places skip pointers every ⌊√L⌋ entries, giving about √L pointers. When the current ID is smaller than the other list’s ID, the algorithm follows skips while the target does not exceed that ID, then continues one step at a time. Looking at a skip target is itself a comparison and is counted, so the comparison totals include the overhead. Skip tables are built once per list and are not part of query time in the experiment."),

  H1("7. Positional index and phrase retrieval"),
  P("A phrase query first intersects the document lists of all its words. In each candidate it then checks positions with a two-pointer match: word k must occur at start + offset(k), where the offset is its distance from the first indexed word in the query. Every word of a long phrase is checked."),
  ...Code(Object.entries(ex.pos).map(([d, p]) => `malaria → D${d}: [${p.join(", ")}]`).join("\n")),
  Cap("Sample positional postings."),
  H2("7.1 Correct and incorrect matches"),
  T(["Phrase “gene expression”", "Outcome"], [["“genes expressed” in a document", "Matched because both forms share stems. Related in meaning, but not the exact words."], ["“…target genes. Expression quantitative…” (document 33030946)", "Incorrect: the words belong to two sentences. Positions ignore sentence boundaries."], ["Both words present but apart (e.g. document 18670)", "Correctly rejected, although plain AND returns it."], ["“gene-expression”", "Correct: the hyphen separates two adjacent tokens."]], [4, 5]),
  Cap("Table 7. Phrase-matching behaviour."),
  P("Across the corpus 774 documents contain both “gene” and “express”, while 352 contain the phrase. Sentence gaps and an unstemmed exact-form field would remove the two weaknesses above."),
  P("With stop-word removal on, a stop word inside a phrase becomes a one-word wildcard: “cancer of the lung” requires “lung” three positions after “cancer”, whatever the two words between them are."),

  H1("8. Experimental setup"),
  P(`Environment: Python ${meta.python}, ${meta.system} ${meta.machine}, two virtual CPU cores (Intel Xeon, 2.1 GHz). The reported run is produced by python scripts/run_experiments.py.`),
  B(`Efficiency: ${eff.length} distinct two-term AND queries sampled with seed 42, 15 in each of six categories built from short (5–49 postings), medium (50–299) and long (300 or more) lists.`),
  B("Timing: time.perf_counter_ns with garbage collection disabled. Each measurement is the mean of 30 consecutive runs; the reported value is the median of 9 such batches, alternating which algorithm goes first."),
  B("Effectiveness: macro-averaged precision, recall and F1 over the 300 SciFact test queries. Ranked systems return 10 documents and also report MRR and nDCG."),
  B("Boolean queries are generated automatically from each claim: all terms joined by AND or OR, or the two or three terms with the lowest document frequency joined by AND."),
  P("SciFact judgments are used as the judged set instead of new manual judgments. Documents without a judgment count as non-relevant, so precision may be understated."),

  H1("9. Results and discussion"),
  H2("9.1 Standard versus skip-pointer intersection"),
  T(["Lengths", "Queries", "Std. comparisons", "Skip comparisons", "Std. ms", "Skip ms", "Skip faster"], Object.entries(cats).map(([k, v]) => [k, v.queries, f(v.standard_comparisons, 1), f(v.skip_comparisons, 1), f(v.standard_ms, 4), f(v.skip_ms, 4), `${v.faster}/${v.queries}`]).concat([["all", all.queries, f(all.standard_comparisons, 1), f(all.skip_comparisons, 1), f(all.standard_ms, 4), f(all.skip_ms, 4), `${all.faster}/${all.queries}`]])),
  Cap("Table 8. Mean comparisons and time by category."),
  T(["Query", "Lengths", "Std. comp.", "Skip comp.", "Std. ms", "Skip ms"], [0, 1, 2, 3, 4, 5, 8, 11].map((i) => eff[i]).map((r) => [r.query, `${r.len1} / ${r.len2}`, r.standard_comparisons, r.skip_comparisons, f(r.standard_ms, 4), f(r.skip_ms, 4)]), [4, 2, 1, 1, 1, 1]),
  Cap("Table 9. Selected queries; all rows are in results/efficiency.csv."),
  ...Fig("time_by_category", "Figure 1. Average query processing time, standard versus skip pointers."),
  ...Fig("comparisons_vs_length", "Figure 2. Comparisons against total posting-list length."),
  P(`Skip pointers help when the list lengths differ greatly. For short–long queries mean comparisons fall from ${f(cats["short-long"].standard_comparisons, 0)} to ${f(cats["short-long"].skip_comparisons, 0)} and mean time also falls. The short list produces large gaps in document ID, which the long list can jump over.`),
  P(`They do not help when the lengths are similar. In medium–medium and long–long queries the pointers of the two lists advance in small alternating steps, a skip rarely succeeds, and every unsuccessful look-ahead adds a comparison and interpreter work. Over all queries comparisons change from ${f(all.standard_comparisons, 0)} to ${f(all.skip_comparisons, 0)}, yet average time rises from ${f(all.standard_ms, 4)} to ${f(all.skip_ms, 4)} ms: fewer comparisons do not guarantee a faster program. In CPython the extra dictionary lookup per step is a relevant part of this overhead; a compiled implementation could behave differently.`),
  T(["Skip layout", "Mean skip comparisons", "Mean skip ms", "Queries with fewer comparisons", "Queries faster"], strat.map((s) => [s.strategy, f(s.skip_comparisons, 1), f(s.skip_ms, 4), s.fewer_comparisons, s.faster])),
  Cap("Table 10. Alternative skip layouts on the same 90 queries (standard merge: " + f(strat[0].standard_comparisons, 1) + " comparisons)."),
  P("A fixed step of 8 needed the fewest comparisons here, but no layout beat the standard merge on average time. A practical system could use skips only when the length ratio of the two lists is large."),
  H2("9.2 Scaling"),
  T(["Documents", "Build seconds", "Vocabulary", "Tokens", "Positional MB"], scale.map((s) => [int(s.documents), f(s.build_seconds, 2), int(s.vocabulary), int(s.tokens), mb(s.positional_bytes)])),
  Cap("Table 11. Index growth with corpus size."),
  ...Fig("scaling", "Figure 3. Indexing time and index size against corpus size."),
  P("Index size grows roughly in proportion to the number of documents, while the vocabulary grows more slowly. Each build time is the median of three builds with a warm stem cache and garbage collection paused."),
  H2("9.3 Retrieval effectiveness"),
  T(["System", "Precision", "Recall", "F1", "MRR", "nDCG", "Empty"], qual.map((r) => [r.label, f(r.precision), f(r.recall), f(r.f1), r.mrr ? f(r.mrr) : "–", r.ndcg ? f(r.ndcg) : "–", r.empty_results]), [5, 1.3, 1.2, 1.2, 1.2, 1.2, 1]),
  Cap("Table 12. Effectiveness on 300 test queries."),
  ...Fig("effectiveness", "Figure 4. Precision and recall by system."),
  P(`Boolean retrieval shows the classic trade-off. AND over every claim term returns nothing for ${sys.bool_and_all.empty_results} of 300 queries. OR reaches recall ${f(sys.bool_or_all.recall)} but returns on average ${int(Math.round(sys.bool_or_all.retrieved))} documents, so precision is almost zero. Using the two rarest terms gives the best Boolean F1 (${f(sys.bool_and_rare2.f1)}). Its F1 exceeds that of the ranked systems because it returns very few documents, while the ranked systems always return 10 when about one is relevant; their recall is far higher.`),

  H1("Bonus: semantic retrieval"),
  P("Each document (title and abstract, truncated to 256 word pieces) is encoded with all-MiniLM-L6-v2, a Sentence-BERT family model, using an int8 ONNX export. Token vectors are mean-pooled and normalised, so the dot product is the cosine similarity. The hybrid system merges the top 100 of BM25 and of the semantic ranking by reciprocal rank fusion (constant 60)."),
  P("Provenance: the int8 weights were taken from the npm package @clay-design-system/embeddings 0.24.1, not directly from Hugging Face. On a sample of corpus documents their vectors had a mean cosine of 0.993 with a full-precision copy from a second package publisher."),
  P(`BM25 scores higher than the semantic system on recall@10 (${f(sys.bm25.recall)} against ${f(sys.semantic.recall)}) and MRR (${f(sys.bm25.mrr)} against ${f(sys.semantic.mrr)}). The hybrid is slightly ahead of both (recall ${f(sys.hybrid.recall)}, MRR ${f(sys.hybrid.mrr)}); no significance test was run, so small differences should be read with caution. The model is general-purpose, not trained for biomedical text.`),
  T(["Query", "Relevant document", "BM25 rank", "Semantic rank"], [...ex.sem, ...ex.lex].map((e) => [e.query, e.title, e.bm25 || "not in top 10", e.semantic || "not in top 10"]), [4, 4, 1.3, 1.3]),
  Cap("Table 13. Cases where only one method finds the relevant document."),
  P("The semantic system can bridge different wording, for example “birth-weight” in a claim and “birthweight” in a title, which exact tokens treat as unrelated. BM25 is stronger when a rare identifier such as a gene symbol (PPM1D) or a disease abbreviation (vCJD) carries the information need. This answers the assignment’s analysis question: embeddings place texts with similar meaning close together even without shared words, but that same generalisation can blur precise technical names. The semantic mode also offers no Boolean control and always returns neighbours, even for nonsense queries."),

  H1("10. Limitations and possible improvements"),
  B("The index is held in memory and rebuilt when a server instance starts; it is not persisted or compressed."),
  B("Phrase search ignores sentence boundaries and matches stems, not exact surface forms."),
  B("English only; no spelling correction, wildcard or proximity operators."),
  B("Semantic search compares the query with every vector, which is adequate for about 5,000 documents but not for millions."),
  B("Abstracts longer than 256 word pieces are truncated for the embeddings."),
  B("Timings come from one shared virtual machine and sub-millisecond differences vary between runs."),
  B("Improvements: skip only for unbalanced lists, galloping search, postings compression, a biomedical embedding model and graded judgments by the team."),

  H1("11. Conclusion"),
  P("The project delivers the required pipeline from raw abstracts to Boolean, phrase and ranked results, with a web interface and reproducible measurements. Skip pointers are a conditional optimisation: useful for unbalanced lists and counter-productive for balanced ones in this implementation. Boolean retrieval gives precise control but depends heavily on the choice of terms; ranking recovers far more relevant documents, and combining lexical and semantic evidence performed best in this experiment."),

  H1("12. References"),
  B("Manning, C. D., Raghavan, P. and Schütze, H. (2008). Introduction to Information Retrieval. Cambridge University Press."),
  B("Wadden, D. et al. (2020). Fact or Fiction: Verifying Scientific Claims. Proceedings of EMNLP 2020."),
  B("Thakur, N. et al. (2021). BEIR: A Heterogeneous Benchmark for Zero-shot Evaluation of Information Retrieval Models. NeurIPS Datasets and Benchmarks."),
  B("Reimers, N. and Gurevych, I. (2019). Sentence-BERT: Sentence Embeddings using Siamese BERT-Networks. Proceedings of EMNLP-IJCNLP 2019."),
  B("Robertson, S. and Zaragoza, H. (2009). The Probabilistic Relevance Framework: BM25 and Beyond. Foundations and Trends in Information Retrieval."),
  B("Cormack, G. V., Clarke, C. L. A. and Büttcher, S. (2009). Reciprocal rank fusion outperforms Condorcet and individual rank learning methods. SIGIR 2009."),
  B("Software: FastAPI, Uvicorn, snowballstemmer, NumPy, ONNX Runtime, Hugging Face tokenizers, Matplotlib, pytest; model all-MiniLM-L6-v2 (Apache-2.0)."),
  P("Use of generative AI: an AI assistant (Claude) was used to write code and draft this report. [Edit this statement to follow the course rules.]"),

  H1("Appendix A: selected queries"),
  T(["#", "Query", "Category", "Matches"], eff.slice(0, 36).map((r, i) => [i + 1, r.query, r.category, r.matches]), [1, 4, 3, 1]),
  H1("Appendix B: run instructions"),
  ...Code("pip install -r requirements-dev.txt\nuvicorn app:app --reload        # open http://127.0.0.1:8000\npython -m pytest                # tests\npython scripts/run_experiments.py   # CSV files and figures\npython scripts/build_embeddings.py  # only if the corpus changes\nnode scripts/make_report.js     # needs: npm install docx"),
];

const doc = new Document({
  styles: {
    default: {
      document: { run: { font: "Calibri", size: 22 }, paragraph: { spacing: { after: 120, line: 264, lineRule: "auto" } } },
      title: { run: { font: "Calibri", size: 36, bold: true }, paragraph: { spacing: { before: 120, after: 200 } } },
      heading1: { run: { font: "Calibri", size: 28, bold: true, color: "1F4E8C" }, paragraph: { spacing: { before: 240, after: 120 }, keepNext: true } },
      heading2: { run: { font: "Calibri", size: 24, bold: true, color: "1F4E8C" }, paragraph: { spacing: { before: 160, after: 80 }, keepNext: true } },
    },
    paragraphStyles: [
      { id: "Cell", name: "Cell", basedOn: "Normal", run: { size: 18 }, paragraph: { spacing: { after: 0 } } },
      { id: "Cap", name: "Cap", basedOn: "Normal", run: { size: 18, italics: true, color: "555555" }, paragraph: { spacing: { before: 60, after: 160 } } },
      { id: "Code", name: "Code", basedOn: "Normal", run: { font: "Consolas", size: 18 }, paragraph: { spacing: { after: 0 }, indent: { left: 360 } } },
    ],
  },
  numbering: { config: [{ reference: "b", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] }] },
  sections: [{
    properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18 })] })] }) },
    children: body,
  }],
});
Packer.toBuffer(doc).then((b) => { fs.writeFileSync(path.join(root, "report", "Technical_Report.docx"), b); console.log("report written"); });
