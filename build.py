"""Bundle the supplied Kit's PDF viewer and the review UI as one offline HTML."""
from pathlib import Path
import base64
import gzip
import hashlib
import re
import json

ROOT=Path(__file__).resolve().parent
def read(name):
    return (ROOT/name).read_text(encoding="utf-8")

def bundle():
    def inline(match, offline=True):
        name=match.group(1)
        js=read(name)
        if offline and name=="reader.js":
            for filename,original in (("pdf.min.mjs","'./pdf.min.mjs'"),
                    ("pdf.worker.min.mjs","new URL('./pdf.worker.min.mjs',location.href).href")):
                encoded=base64.b64encode((ROOT/filename).read_bytes()).decode()
                if js.count(original)!=1:
                    raise ValueError("Could not bundle "+filename)
                js=js.replace(original,"URL.createObjectURL(new Blob([Uint8Array.from(atob('"+encoded+"'),c=>c.charCodeAt(0))],{type:'text/javascript'}))")
        return "<script>\n"+js.replace("</script","<\\/script")+"\n</script>"
    src=read("index.html")
    assert src.count('id="labTry"')==1
    photo=read('data.js').split('const photo="data:image/jpeg;base64,',1)[1].split('"',1)[0]
    assert hashlib.sha256(base64.b64decode(photo)).hexdigest()==json.loads(read("sample.json"))["image_hash"]
    src=src.replace('<link rel="stylesheet" href="panel.css">',"<style>"+read("panel.css")+"</style>")
    result=re.sub(r'<script src="([a-z-]+\.js)"></script>',inline,src)
    if '<script src=' in result:
        raise RuntimeError("Unresolved dependency")
    result+="\n<!-- PDF.js 5.6.205\n"+read("PDFJS-LICENSE")+"-->"
    dest=ROOT/"PaperClaim_Upload.html"
    dest.write_bytes(result.encode("utf-8"))
    site=ROOT/'docs'
    site.mkdir(exist_ok=True)
    (site/'offline.html').write_bytes(dest.read_bytes())
    web=re.sub(r'<script src="([a-z-]+\.js)"></script>',lambda match:inline(match,False),src)
    chunks=site/'reader'
    chunks.mkdir(exist_ok=True)
    manifest=[]
    for name in ['pdf.min.mjs','pdf.worker.min.mjs']:
        data=(ROOT/name).read_bytes()
        zipped=gzip.compress(data,mtime=0)
        pieces=[]
        for start in range(0,len(zipped),24576):
            part=zipped[start:start+24576]
            label=hashlib.sha256(part).hexdigest()[:20]+'.bin'
            (chunks/label).write_bytes(part)
            pieces.append(label)
        manifest.append(dict(sha256=hashlib.sha256(data).hexdigest(),parts=pieces))
    reader=read('reader.js')
    original=reader[reader.index('async function engine()'):reader.index('async function loadFile')]
    assert web.count(original)==1
    web=web.replace(original,read('web-reader.js').replace('PC_ASSETS',json.dumps(manifest))+'\n')
    (site/'index.html').write_text(web,encoding='utf-8')
    for module in ['pdf.min.mjs','pdf.worker.min.mjs','PDFJS-LICENSE']:
        (site/module).write_bytes((ROOT/module).read_bytes())
    (site/'.nojekyll').touch()
    print(dest.name,hashlib.sha256(dest.read_bytes()).hexdigest())
if __name__=="__main__":
    bundle()
