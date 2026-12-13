"""Pure standard-library tests. The model transport is simulated, including errors."""
import io
import json
import sys
import unittest
from email.message import Message
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server as s

def post(task, payload, origin=s.origin, host="127.0.0.1:8765", mime="application/json", length=None):
    req=s.App.__new__(s.App)
    req.path="/local/"+task
    req.headers=Message()
    raw=payload if isinstance(payload,bytes) else json.dumps(payload).encode()
    for k,v in (("Content-Type",mime),("Content-Length",str(len(raw) if length is None else length)),
                ("Origin",origin),("Host",host)):
        req.headers[k]=v
    req.rfile=io.BytesIO(raw)
    replies=[]
    req.reply=lambda n,data:replies.append((n,data))
    req.do_POST()
    assert len(replies)==1
    return replies[0]

class Bridge(unittest.TestCase):
    def setUp(self):
        s.docs.clear()
        s.url="https://mock.invalid/v1/chat/completions"
        s.model="test"
        s.key=""
        s.llm=None
        self.pages=["LightRAG and RAGAnything report text.", "Second text without that phrase."]
        self.doc=post("documents",dict(pages=self.pages))[1]["document_id"]

    def call(self,task,**extra):
        args=dict(document_id=self.doc,claim="主张",question="问题")
        args.update(extra)
        return post(task,args)

    def test_headers_and_invalid_requests(self):
        for opt in [dict(origin="null"),dict(host="evil.invalid"),dict(mime="text/plain")]:
            self.assertEqual(post("documents",{},**opt)[0],403)
        self.assertEqual(post("documents",{},length=16000001)[0],413)
        self.assertEqual(post("documents",b"{x")[0],400)
        self.assertEqual(post("documents",[])[0],400)
        for pages in [[" "],[1],["p"]*5001,None]:
            self.assertEqual(post("documents",dict(pages=pages))[0],422)
        self.assertEqual(self.call("ask",question="a"*1801)[0],422)
        self.assertEqual(self.call("verify",claim=" ")[0],422)
        self.assertEqual(self.call("unknown")[0],404)

    def test_replacement_and_release(self):
        self.assertEqual(self.call("ask",document_id="other")[0],404)
        new=post("documents",dict(pages=["test"]))[1]["document_id"]
        self.assertEqual(self.call("ask")[0],404)
        self.assertEqual(self.call("forget",document_id=new)[1]["status"],"removed")
        self.assertFalse(s.docs)
        self.assertEqual(self.call("forget",document_id=new)[0],404)

    def test_pending_document_switch(self):
        def changed(*args):
            post("documents",dict(pages=["another"]))
            return {"answer":"old","page":1,"quote":"LightRAG"}
        with patch.object(s,"complete",side_effect=changed):
            self.assertEqual(self.call("ask")[0],409)

    def test_mock_chat_transport(self):
        value=dict(answer="简答",page=1,quote="LightRAG")
        data={"choices":[{"message":{"content":json.dumps(value)}}]}
        with patch("urllib.request.build_opener") as mock:
            mock.return_value.open.return_value=io.BytesIO(json.dumps(data).encode())
            n,reply=self.call("ask")
            self.assertEqual(n,200)
            self.assertEqual(reply["answer"],"简答")
            self.assertEqual(reply["document_id"],self.doc)
            self.assertTrue(reply["evidence"]["quote_matched"])
            request=mock.return_value.open.call_args.args[0]
            self.assertEqual(request.full_url,s.url)
            self.assertFalse(json.loads(request.data)["stream"])

    def test_late_hit_and_character_budget(self):
        pages=["other"]*8+["x"*7000+" RareKey"]
        selected=s.excerpts(pages,"RareKey",2100)
        self.assertIn("RareKey",selected[9])
        self.assertLessEqual(len(selected),5)
        self.assertLessEqual(sum(len(x) for x in selected.values()),2100)

    def test_quote_binding(self):
        for p,q in [(True,"LightRAG"),(1.0,"LightRAG"),(2,"LightRAG"),(1,"forged quote"),(1,"Light"),(0,""),(1,None)]:
            with patch.object(s,"complete",return_value=dict(status="支持",reason="ok",page=p,quote=q)):
                n,reply=self.call("verify")
                self.assertEqual(n,200)
                self.assertEqual(reply["verdict"]["status"],"证据不足")
                self.assertIsNone(reply["verdict"]["evidence"])
        with patch.object(s,"complete",return_value=dict(status="支持",reason="ok",page=1,quote="Light RAG")):
            self.assertEqual(self.call("verify")[1]["verdict"]["status"],"支持")
            for text in ["Table 2","准确率","高 5 个百分点","至少高于","提升５％","超过 2 倍"]:
                v=self.call("verify",claim=text)[1]["verdict"]
                self.assertTrue(v["requires_table"])
                self.assertEqual(v["status"],"证据不足")

    def test_id_evidence_and_invalid_model(self):
        with patch.object(s,"llm",object()),patch.object(s,"complete",return_value=dict(id=1,status="支持",reason="61.4%")):
            v=self.call("verify")[1]["verdict"]
            self.assertEqual(v["status"],"证据不足")
            self.assertEqual(v["evidence"]["quote"],self.pages[0])
            self.assertEqual(v["suggestion"]["status"],"支持")
        with patch.object(s,"complete",return_value=dict(status="maybe",reason="ok")):
            self.assertEqual(self.call("verify")[0],502)
        with patch.object(s,"complete",side_effect=ValueError("bad JSON")):
            self.assertEqual(self.call("ask")[0],502)

    def test_row_ids(self):
        request=dict(page=1,alias="RAG-Anything",rows=["LightRAG","RAGAnything"])
        for rid in [0,1,2,3,True,"2",-1]:
            with patch.object(s,"complete",return_value=dict(id=rid)):
                v=self.call("link",**request)[1]
                self.assertEqual(v["id"],2 if type(rid) is int and rid==2 else 0)
                self.assertTrue(v["needs_confirmation"])
        with patch.object(s,"complete",return_value=dict(id=2)):
            self.assertEqual(self.call("link",**dict(request,alias="RAG-Anything-v2"))[1]["id"],0)
            self.assertEqual(self.call("link",**dict(request,page=2))[0],422)
            self.assertEqual(self.call("link",**dict(request,page=True))[0],422)
            self.assertEqual(self.call("link",**dict(request,rows=["LightRAG","missing"]))[0],422)
            self.assertEqual(self.call("link",**dict(request,rows=["LightRAG","LightRAG"]))[0],422)
            self.assertEqual(s.propose(["AB A-B"],dict(page=1,alias="A B",rows=["AB","A-B"]))["id"],0)

if __name__=="__main__":
    unittest.main(verbosity=2)
