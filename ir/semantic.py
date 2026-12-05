"""Bonus - dense retrieval with all-MiniLM-L6-v2 (int8 ONNX) and cosine similarity."""
import threading
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
MODEL_PATH = ROOT / "models" / "model.onnx"
VOCAB_PATH = ROOT / "models" / "vocab.txt"
EMBEDDINGS_PATH = ROOT / "data" / "embeddings.npz"
MAX_TOKENS = 256

_lock = threading.Lock()
_encoder = None


class Encoder:
    def __init__(self):
        import onnxruntime as ort
        from tokenizers import BertWordPieceTokenizer

        self.tokenizer = BertWordPieceTokenizer(str(VOCAB_PATH), lowercase=True)
        self.tokenizer.enable_truncation(MAX_TOKENS)
        self.session = ort.InferenceSession(str(MODEL_PATH), providers=["CPUExecutionProvider"])
        self.inputs = {i.name for i in self.session.get_inputs()}

    def encode(self, text: str) -> np.ndarray:
        """One text at a time: int8 results then do not depend on batch padding."""
        enc = self.tokenizer.encode(text)
        ids = np.array([enc.ids], dtype=np.int64)
        mask = np.array([enc.attention_mask], dtype=np.int64)
        feed = {"input_ids": ids, "attention_mask": mask,
                "token_type_ids": np.zeros_like(ids)}
        hidden = self.session.run(None, {k: v for k, v in feed.items() if k in self.inputs})[0]
        pooled = (hidden * mask[..., None]).sum(axis=1) / mask.sum(axis=1, keepdims=True)
        vector = pooled[0].astype(np.float32)
        return vector / np.linalg.norm(vector)


def get_encoder() -> Encoder:
    global _encoder
    with _lock:
        if _encoder is None:
            _encoder = Encoder()
    return _encoder


class SemanticIndex:
    def __init__(self):
        data = np.load(EMBEDDINGS_PATH)
        self.ids = data["ids"]
        self.matrix = data["vectors"].astype(np.float32)

    def search(self, query: str, k: int = 10) -> list[tuple[int, float]]:
        scores = self.matrix @ get_encoder().encode(query)
        order = np.argsort(-scores, kind="stable")[:k]
        return [(int(self.ids[i]), float(scores[i])) for i in order]
