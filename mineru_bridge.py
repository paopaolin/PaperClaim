"""Run the local MinerU 3.x pipeline on a bounded PDF input."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile
from threading import Lock

PDF_LIMIT = 48 * 1024 * 1024
RESULT_LIMIT = 20 * 1024 * 1024
PARSE_TIMEOUT = 300
parse_lock = Lock()
command = None


def configure(path):
    global command
    command = shutil.which(path)
    if not command:
        raise SystemExit("找不到 MinerU 3.x 可执行文件。请传入 --mineru 的绝对路径。")


def parse_pdf(pdf, page=None):
    """The browser receives table blocks only, with the exact input's digest."""
    if not command:
        raise RuntimeError("未配置本机 MinerU。")
    if not parse_lock.acquire(blocking=False):
        raise BlockingIOError("已有 MinerU 任务正在运行。")
    try:
        with tempfile.TemporaryDirectory(prefix="paperclaim-mineru-") as temp:
            source = Path(temp) / "input.pdf"
            source.write_bytes(pdf)
            output = Path(temp) / "parsed"
            env = os.environ.copy()
            env.update(HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                       MINERU_MODEL_SOURCE=env.get("MINERU_MODEL_SOURCE", "huggingface"),
                       MINERU_DEVICE_MODE=env.get("MINERU_DEVICE_MODE", "cpu"),
                       NO_PROXY="127.0.0.1,localhost", no_proxy="127.0.0.1,localhost")
            first = page-1 if page is not None else 0
            last = first if page is not None else 79
            args = [command, "-p", str(source), "-o", str(output), "-b", "pipeline",
                    "-m", "auto", "-s", str(first), "-e", str(last), "-f", "false", "-t", "true"]
            with (Path(temp) / "mineru.log").open("wb") as log:
                with subprocess.Popen(args, env=env, stdout=log, stderr=log, start_new_session=True) as process:
                    try:
                        result = process.wait(PARSE_TIMEOUT)
                    except subprocess.TimeoutExpired:
                        try:
                            os.killpg(process.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                        process.wait()
                        raise TimeoutError("MinerU 超过 5 分钟未返回。可以导入预先生成的解析结果。")
            candidates = list(output.rglob("input_content_list.json"))
            if result != 0 or len(candidates) != 1:
                with (Path(temp) / "mineru.log").open("rb") as log:
                    log.seek(max(0, log.seek(0, 2)-3200))
                    print(log.read().decode(errors="replace"), flush=True)
                raise RuntimeError("MinerU 解析失败，请检查终端中的模型缓存与运行环境。")
            if candidates[0].stat().st_size > RESULT_LIMIT:
                raise ValueError("MinerU 结果文件过大。")
            items = json.loads(candidates[0].read_text(encoding="utf-8"))
            if not isinstance(items, list):
                raise RuntimeError("MinerU 返回了不兼容的表格格式。")
            fields = ("type", "table_caption", "table_body", "page_idx", "bbox")
            tables = [{k: item[k] for k in fields if k in item} for item in items if item.get("type") == "table"]
            return dict(format="PaperClaim-MinerU-v1", sha256=hashlib.sha256(pdf).hexdigest(),
                        page_offset=first, content_list=tables)
    finally:
        parse_lock.release()
