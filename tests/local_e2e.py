"""Run the optional browser test against this local GGUF process only."""
import argparse, subprocess, sys, threading
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server

def run():
    parser=argparse.ArgumentParser()
    parser.add_argument('--gguf', required=True, type=Path)
    parser.add_argument('--cpu', action='store_true')
    parser.add_argument('rag_pdf', type=Path)
    args=parser.parse_args()
    args.offline=False
    with server.ThreadingHTTPServer(('127.0.0.1',8765),server.App) as http:
        print(server.configure(args),flush=True)
        thread=threading.Thread(target=http.serve_forever,daemon=True)
        thread.start()
        try:
            subprocess.run(['node',str(Path(__file__).with_name('local_e2e.cjs')),str(args.rag_pdf.resolve())],
                           check=True, timeout=300)
            assert not server.docs, 'Document was not released'
            print("PASS local adapter released the document")
        finally:
            http.shutdown()
            thread.join()

if __name__=='__main__':
    run()
