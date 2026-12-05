"""Encode every document once. Run: python scripts/build_embeddings.py"""
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from ir.corpus import load_documents
from ir.semantic import EMBEDDINGS_PATH, get_encoder

docs = load_documents()
encoder = get_encoder()
started = time.time()
vectors = np.stack([encoder.encode(f"{d.title}. {d.text}") for d in docs])
np.savez_compressed(EMBEDDINGS_PATH, ids=np.array([d.doc_id for d in docs]),
                    vectors=vectors.astype(np.float16))
print(f"encoded {len(docs)} documents in {time.time() - started:.0f}s -> {EMBEDDINGS_PATH}")
