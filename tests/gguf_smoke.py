"""Optional local-only model checks on the actual RAG-Anything table text fixture."""
from pathlib import Path
import argparse, json, sys, time
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server

parser=argparse.ArgumentParser()
parser.add_argument("--gguf",type=Path,required=True)
parser.add_argument("--cpu",action="store_true")
args=parser.parse_args()
args.offline=False
print(server.configure(args),flush=True)
page=json.loads(Path(__file__).with_name("page8.json").read_text(encoding="utf-8"))
text=" ".join(v[0] for v in page["items"] if 83<v[2]<230)
pages=[""]*7+[text]
request=dict(page=8,rows=["GPT-4o-mini","LightRAG","MMGraphRAG","RAGAnything"])
probes=[
 ("format",lambda:server.propose(pages,dict(request,alias="RAG-Anything"))),
 ("unknown",lambda:server.propose(pages,dict(request,alias="RAG-Anything-v2"))),
 ("verify",lambda:server.infer(pages,"verify","Table 2 中 RAGAnything 的 DocBench Overall 准确率比 LightRAG 至少高 6 个百分点。")),
]
for name,call in probes:
    start=time.perf_counter()
    try: answer=call()
    except Exception as err: answer={"error":str(err)[:240]}
    print(json.dumps(dict(test=name,output=answer,seconds=round(time.perf_counter()-start,3)),ensure_ascii=False),flush=True)
