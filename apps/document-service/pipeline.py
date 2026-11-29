"""Document pipeline: validate -> extract -> chunk -> embed. Supported: PDF, DOCX, TXT, MD."""
import hashlib
import io
import re
import zipfile
from typing import Protocol

MAX_BYTES = 5_000_000
SUPPORTED = {".txt", ".md", ".pdf", ".docx"}


class PipelineError(ValueError):
    pass


class Embedder(Protocol):
    def embed(self, text: str) -> list[float]: ...


class HashEmbedder:
    """MOCK embedding model (hashing bag-of-words, 128-d). Replace with a real model behind the same interface."""
    DIM = 128

    def embed(self, text: str) -> list[float]:
        v = [0.0] * self.DIM
        for w in re.findall(r"[a-z0-9]{2,}", text.lower()):
            v[int(hashlib.md5(w.encode()).hexdigest(), 16) % self.DIM] += 1
        n = sum(x * x for x in v) ** 0.5 or 1.0
        return [x / n for x in v]


def validate(filename: str, data: bytes) -> str:
    ext = "." + filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext not in SUPPORTED:
        raise PipelineError(f"unsupported file type {ext!r}; supported: {sorted(SUPPORTED)}")
    if not data or len(data) > MAX_BYTES:
        raise PipelineError("file empty or too large")
    if ext == ".pdf" and not data.startswith(b"%PDF-"):
        raise PipelineError("content is not a PDF")
    if ext == ".docx" and not (data[:2] == b"PK" and zipfile.is_zipfile(io.BytesIO(data))):
        raise PipelineError("content is not a DOCX")
    if ext in (".txt", ".md") and b"\x00" in data:
        raise PipelineError("binary content in text file")
    return ext


def extract(ext: str, data: bytes) -> tuple[str, dict]:
    if ext == ".pdf":
        from pypdf import PdfReader
        try:
            r = PdfReader(io.BytesIO(data))
            return "\n".join((p.extract_text() or "") for p in r.pages), {"pages": len(r.pages)}
        except Exception as e:  # corrupt files must not crash the service
            raise PipelineError("unreadable PDF") from e
    if ext == ".docx":
        import docx
        try:
            d = docx.Document(io.BytesIO(data))
            return "\n".join(p.text for p in d.paragraphs), {"paragraphs": len(d.paragraphs)}
        except Exception as e:
            raise PipelineError("unreadable DOCX") from e
    return data.decode("utf-8", errors="replace"), {}


def chunk(text: str, size: int = 800, overlap: int = 100) -> list[str]:
    text = text.replace("\r", "").strip()
    out, i = [], 0
    while text and i < len(text):
        out.append(text[i : i + size])
        if i + size >= len(text):
            break
        i += size - overlap
    return out


def process(filename: str, data: bytes, embedder: Embedder | None = None) -> dict:
    embedder = embedder or HashEmbedder()
    ext = validate(filename, data)
    text, meta = extract(ext, data)
    chunks = chunk(text)
    if not chunks:
        raise PipelineError("no extractable text")
    return {
        "filename": filename, "sha256": hashlib.sha256(data).hexdigest(), "metadata": {**meta, "chars": len(text)},
        "chunks": [{"ordinal": i, "content": c, "embedding": embedder.embed(c)} for i, c in enumerate(chunks)],
    }
