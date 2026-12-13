"""Launch the local API and a Chromium smoke test for a real MinerU process."""
import argparse
from pathlib import Path
import subprocess
import sys
from threading import Thread

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import mineru_bridge
import server

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--mineru", required=True)
    parser.add_argument("pdf", type=Path)
    args = parser.parse_args()
    mineru_bridge.configure(args.mineru)
    with server.ThreadingHTTPServer(("127.0.0.1", 8765), server.App) as http:
        worker = Thread(target=http.serve_forever, daemon=True)
        worker.start()
        try:
            subprocess.run(["node", str(Path(__file__).with_name("mineru_live.cjs")), str(args.pdf.resolve())],
                           check=True, timeout=380)
        finally:
            http.shutdown()
            worker.join()
