import io
import time

import docx
import pytest
from fastapi.testclient import TestClient

from main import app
from pipeline import PipelineError, chunk, process

client = TestClient(app)


def make_docx(text):
    d = docx.Document()
    d.add_paragraph(text)
    b = io.BytesIO()
    d.save(b)
    return b.getvalue()


def make_pdf(text):
    body = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode()
    objs = [b"<</Type/Catalog/Pages 2 0 R>>", b"<</Type/Pages/Kids[3 0 R]/Count 1>>",
            b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
            b"<</Length %d>>\nstream\n" % len(body) + body + b"\nendstream", b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"]
    out = b"%PDF-1.4\n"
    offs = []
    for i, o in enumerate(objs, 1):
        offs.append(len(out))
        out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    x = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for o in offs:
        out += b"%010d 00000 n \n" % o
    return out + b"trailer<</Size %d/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF" % (len(objs) + 1, x)


def test_txt_and_md():
    r = process("a.md", b"# Title\nrefund policy is 14 days")
    assert r["chunks"][0]["ordinal"] == 0 and len(r["chunks"][0]["embedding"]) == 128


def test_docx_and_pdf_extract():
    assert "hello docx" in process("a.docx", make_docx("hello docx"))["chunks"][0]["content"]
    assert "hello pdf" in process("a.pdf", make_pdf("hello pdf"))["chunks"][0]["content"]


@pytest.mark.parametrize("name,data", [("a.exe", b"x"), ("a.pdf", b"not pdf"), ("a.docx", b"PKnot"), ("a.txt", b"a\x00b"), ("a.txt", b""), ("noext", b"x")])
def test_rejects_invalid(name, data):
    with pytest.raises(PipelineError):
        process(name, data)


def test_corrupt_pdf_is_safe_error():
    with pytest.raises(PipelineError):
        process("a.pdf", b"%PDF-1.4 garbage")


def test_reindex_is_repeatable():
    d = b"word " * 1000
    assert process("a.txt", d)["chunks"] == process("a.txt", d)["chunks"]


def test_http_api():
    ok = client.post("/v1/process", files={"file": ("a.txt", b"hello world")})
    assert ok.status_code == 200 and ok.json()["chunks"]
    assert client.post("/v1/process", files={"file": ("a.exe", b"x")}).status_code == 422


def test_benchmark_chunking():  # correctness + small performance benchmark
    text = "lorem ipsum " * 50_000  # ~600 KB
    t = time.perf_counter()
    n = len(chunk(text))
    dt = time.perf_counter() - t
    print(f"BENCH chunk 600KB -> {n} chunks in {dt*1000:.1f} ms")
    assert dt < 2 and n > 700
