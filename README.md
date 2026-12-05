# Mini Academic Information Retrieval Engine

Inverted index, Boolean and phrase retrieval, skip pointers, evaluation and semantic search
over the SciFact collection, with a FastAPI web interface.

M.Sc. in Artificial Intelligence, Intelligent Information Retrieval, assignment project.
Full write-up: [report/Technical_Report.pdf](report/Technical_Report.pdf).

## Dataset

**SciFact**: scientific paper titles and abstracts (mainly biomedical), with expert-written
claims used as queries and human relevance judgments (Wadden et al., 2020).

**Dataset link:** https://public.ukp.informatik.tu-darmstadt.de/thakur/BEIR/datasets/scifact.zip

Original project: https://github.com/allenai/scifact · BEIR distribution: https://github.com/beir-cellar/beir

The whole dataset is included in this repository:

| File | Content |
|---|---|
| [data/scifact/corpus.jsonl](data/scifact/corpus.jsonl) | 5,183 documents |
| [data/scifact/queries.jsonl](data/scifact/queries.jsonl) | 1,109 queries |
| [data/scifact/qrels/test.tsv](data/scifact/qrels/test.tsv) | 339 judgments for 300 queries |
| [data/scifact/qrels/train.tsv](data/scifact/qrels/train.tsv) | 919 judgments for 809 queries |
| data/embeddings.npz | One vector per document, built from the corpus for semantic search |

A document (text shortened here):

```json
{
  "_id": "4983",
  "title": "Microstructural development of human newborn cerebral white matter assessed in vivo by diffusion tensor magnetic resonance imaging.",
  "text": "Alterations of the architecture of cerebral white matter in the developing human brain can affect cortical development and result in functional disabilities. A line scan diffusion-weighted magnetic re..."
}
```

A query:

```json
{"_id": "0", "text": "0-dimensional biomaterials lack inductive properties."}
```

Relevance judgments (tab-separated):

```
query-id	corpus-id	score
1	31715818	1
3	14717500	1
5	13734012	1
```

Checks on the data: unique IDs, no empty titles or abstracts, no exact duplicate documents,
and no judgment pointing to a missing document or query. There is no keywords field.
Licence: CC BY-NC (non-commercial use, with attribution).

## How it was done

1. **Preprocessing** (`ir/preprocess.py`): letters and digits of any alphabet form tokens
   (so Greek letters survive); accents removed and text lower-cased; English stop words
   removed; Snowball stemming. Positions are counted before stop words are removed.

| Before | Indexed terms |
|---|---|
| Researchers are developing intelligent retrieval systems | research develop intellig retriev system |
| The cells were analyzed using fluorescence-activated sorting. | cell analyz use fluoresc activ sort |
| Naïve mice showed INCREASED expression of TNF-α (p < 0.05). | naiv mice show increas express tnf α p 0 05 |

2. **Inverted index** (`ir/index.py`): term → sorted document IDs, built by reading documents
   in ID order. With the default settings: 5,183 documents, 26,508 terms,
   787,983 indexed tokens, 470,593 postings,
   about 1.96 MB in a compact encoding.
3. **Boolean queries** (`ir/boolean.py`): a recursive-descent parser. Order of evaluation:
   parentheses, NOT, AND, OR. Adjacent terms mean AND. Quoted text is a phrase.
4. **Intersection** (`ir/postings.py`): two pointers, no set operations, comparisons counted.
5. **Skip pointers** (`ir/postings.py`): every ⌊√L⌋ entries by default; other layouts are selectable.
6. **Positional index** (`ir/index.py`): term → document → positions. A gap separates title and abstract.
7. **Phrase queries** (`ir/phrase.py`): intersect the documents, then require every word at its
   correct offset.
8. **Interface** (`app.py`, `static/`): search, index explorer, preprocessing, pointer trace,
   experiments, evaluation, test cases and a sandbox for your own text.
9. **Ranking and bonus** (`ir/ranking.py`, `ir/semantic.py`): BM25; all-MiniLM-L6-v2 embeddings
   with cosine similarity; a hybrid that merges both rankings by reciprocal rank fusion.

## Experiments and results

Reproduce with `python scripts/run_experiments.py`. Raw numbers are in [results/](results/).

### Effect of preprocessing (BM25, 300 test queries)

| Stop words removed | Stemming | Vocabulary | Recall@10 | MRR@10 |
|---|---|---|---|---|
| yes | yes | 26,508 | 0.824 | 0.655 |
| yes | no | 35,806 | 0.790 | 0.635 |
| no | yes | 26,603 | 0.808 | 0.652 |
| no | no | 35,924 | 0.788 | 0.631 |

### Standard vs skip-pointer intersection

90 two-term AND queries (seed 42). Time is the median of 9 batches of 30 runs.

| List lengths | Standard comparisons | Skip comparisons | Standard ms | Skip ms |
|---|---|---|---|---|
| short-short | 27.4 | 32.1 | 0.0020 | 0.0030 |
| short-medium | 154.5 | 124.3 | 0.0105 | 0.0114 |
| short-long | 583.9 | 327.3 | 0.0441 | 0.0334 |
| medium-medium | 255.1 | 276.3 | 0.0186 | 0.0276 |
| medium-long | 570.3 | 582.5 | 0.0440 | 0.0622 |
| long-long | 1136.4 | 1177.2 | 0.0965 | 0.1319 |

Short means 5–49 postings, medium 50–299, long 300 or more. Skip pointers helped when a short
list met a long one. For lists of similar length they added overhead.

![Query time](results/figures/time_by_category.png)
![Comparisons](results/figures/comparisons_vs_length.png)

### Retrieval effectiveness (300 test queries, ranked systems at k = 10)

| System | Precision | Recall | F1 |
|---|---|---|---|
| Boolean: AND of all query terms | 0.085 | 0.084 | 0.083 |
| Boolean: AND of the 3 rarest query terms | 0.257 | 0.292 | 0.265 |
| Boolean: AND of the 2 rarest query terms | 0.313 | 0.404 | 0.332 |
| Boolean: OR of all query terms | 0.001 | 0.987 | 0.001 |
| Ranked: BM25 | 0.091 | 0.824 | 0.162 |
| Semantic: MiniLM cosine | 0.090 | 0.793 | 0.159 |
| Hybrid: BM25 + semantic (RRF) | 0.095 | 0.844 | 0.168 |

Boolean queries are generated automatically from each claim. Each query has only about 1.1
relevant documents, so precision at 10 is low by construction.

![Effectiveness](results/figures/effectiveness.png)
![Scaling](results/figures/scaling.png)

### Limitations

Phrase search ignores sentence boundaries and matches stems; the index is rebuilt in memory
when a server starts; English only. The phrase "deep learning" does not occur in this
collection; try "stem cells".

## Run locally (Python 3.12 or newer)

```bash
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
uvicorn app:app --reload           # http://127.0.0.1:8000  (API docs at /docs)
```

The index is built in memory on the first request (a few seconds). The "Index" page can rebuild it.

## Tests and experiments

```bash
python -m pytest                       # unit, brute-force and API tests
python scripts/run_experiments.py      # writes results/*.csv and results/figures/*.png
python scripts/build_embeddings.py     # only if the corpus or model changes
npm install docx && node scripts/make_report.js   # rebuilds report/Technical_Report.docx
```

After rebuilding the Word report, export it to `report/Technical_Report.pdf`. Rebuilding
overwrites manual edits. The prose conclusions in `make_report.js` describe the committed
results: check them again if the numbers change. Examples come from `results/report_examples.json`.

Comparison counts and effectiveness scores are deterministic; timings depend on the machine.

## Deploy on Vercel

1. Push this folder to a GitHub repository.
2. In Vercel choose **Add New → Project**, import the repository and press **Deploy**.

Vercel detects FastAPI from `requirements.txt` and `app.py`. No environment variables or
database are needed. The first request on a new instance is slower because it builds the index.
Nothing a visitor types is saved; each server instance keeps only its in-memory index.

## Where the required work lives

| Assignment task | File |
|---|---|
| 1 Preprocessing | `ir/preprocess.py` |
| 2 Dictionary and inverted index | `ir/index.py` |
| 3 Boolean queries | `ir/boolean.py` |
| 4 Two-pointer intersection | `ir/postings.py` |
| 5 Skip pointers | `ir/postings.py` |
| 6 Positional index | `ir/index.py` |
| 7 Phrase queries | `ir/phrase.py` |
| 8 Search interface | `app.py`, `static/` |
| Experiments and evaluation | `ir/experiments.py`, `ir/evaluation.py` |
| Bonus: semantic retrieval | `ir/semantic.py` |

Query order of evaluation: parentheses, NOT, AND, OR. Adjacent terms mean AND.

## Model and licences

- **all-MiniLM-L6-v2** (Apache-2.0, see `models/LICENSE`), int8 ONNX export. The files
  `models/model.onnx` and `vocab.txt` come from the npm package `@clay-design-system/embeddings`
  0.24.1. SHA-256 of `model.onnx`:
  `afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1`
