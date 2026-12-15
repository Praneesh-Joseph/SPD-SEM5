"""Tests run fully offline: mock LLM, hash embeddings, a temporary copy of the demo data."""
import os
import shutil
import tempfile
from pathlib import Path

_tmp = Path(tempfile.mkdtemp(prefix="tutor_test_"))
_demo = Path(__file__).resolve().parent.parent / "data" / "lectures" / "demo"
if _demo.exists():
    shutil.copytree(_demo, _tmp / "lectures" / "demo")
else:
    # the demo lecture was deleted from the app: take the committed copy from git
    import subprocess

    (_tmp / "lectures" / "demo").mkdir(parents=True)
    for name in ("meta.json", "chunks.json"):
        data = subprocess.run(["git", "show", f"HEAD:backend/data/lectures/demo/{name}"], capture_output=True,
                              check=True, cwd=_demo.parents[3]).stdout
        (_tmp / "lectures" / "demo" / name).write_bytes(data)

os.environ["LLM_PROVIDER"] = "mock"
os.environ["EMBEDDING_BACKEND"] = "hash"
os.environ["VECTOR_STORE"] = os.environ.get("TEST_VECTOR_STORE", "memory")
os.environ["DATA_DIR"] = str(_tmp)
