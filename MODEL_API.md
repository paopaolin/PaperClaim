# PaperClaim Research Edition 1.0 模型接口说明

本地表格核算不依赖模型。以下三种方式按需选一种。前两种共用适配器，第三种保留原 Kit 的团队服务协议。

| 方式 | 启动入口 | 浏览器确认后发送什么 | 适用情况 |
|---|---|---|---|
| 本机 GGUF | `python3 server.py --gguf "/path/model.gguf"` | 浏览器把各页文字交给本机进程 | 已有模型文件和 llama-cpp-python |
| 兼容 Chat Completions 的服务 | `python3 server.py` | 各页文字先到本机。提问或核查会把输入和摘录交给所配服务，行名建议会发送别名与候选列表 | 已有模型 API |
| 团队业务服务 | 在页面点「模型接口」并填写团队业务服务基础地址 | 上传将发送完整 PDF，此后用文档 ID 查询 | 已有 /documents、/ask、/verify |

## 本机模型

在安装了 `llama-cpp-python` 的 Python 环境中运行。实测使用 Python 3.11 和 llama-cpp-python 0.3.38，模型文件由用户另备。使用的是 GGUF 文件内容，路径可以指向本机已有的模型文件。命令支持 `--cpu`，该选项只影响 GGUF 加载。

```sh
python3 server.py --gguf "/path/model.gguf"
```

打开 [http://127.0.0.1:8765/](http://127.0.0.1:8765/)，等待右上角显示已连接。选择自己的文字版 PDF，点「上传并启用问答」并确认。试用模式里的预写问答不会调用本机模型。连接成功后，输入主张可让模型先定位证据。已绑定表格时，用「切换到模型复核」切换路径。在行名纠错面板可点「让已连接的模型建议行名」，返回的编号只用于预选。

本机模型使用 4,096 token 上下文。按关键词先选最多 5 页、合计最多 2,100 字符的窗口，再切成有编号的片段。模型选编号，程序从当前窗口取回原文。找不到位置时用编号 0。长文本或特殊分词仍可能超过上下文。页内有摘录不能证明模型理解了表头和比较关系。

以下可选测试须使用安装相应依赖的解释器。第一条读取包内第 8 页的表格文字样本。第二条需要 Playwright、Chromium 和本机原版论文，临时占用 8765 端口，请先停止手动启动的服务。

```sh
python3 -B tests/gguf_smoke.py --gguf "/path/model.gguf"
python3 -B tests/local_e2e.py --gguf "/path/model.gguf" "/path/RAG-Anything_2510.12323v1.pdf"
```

## 模型 API

`python3 server.py` 会依次询问模型基础地址、模型名和密钥。密钥在终端不回显。地址需要包含服务的版本路径，末尾不要写 `/chat/completions`。支持 HTTPS 或本机 HTTP，不能内嵌凭据、查询参数或 URL 片段。也可用 `MODEL_BASE_URL`、`MODEL_NAME`、`MODEL_API_KEY` 传入设置。地址留空启动离线模式。强制离线可用 `python3 server.py --offline`。

浏览器也须从 [本机适配器地址](http://127.0.0.1:8765/) 打开。适配器只在用户发起模型操作后调用配置的服务。请求添加 `/chat/completions`，携带 `model`、`messages`、`stream=false`，从 `choices[0].message.content` 读取 JSON。密钥非空才带 Bearer 鉴权。仅支持非流式文本，等待上游最多 100 秒。

模型复核使用最多 5 页、合计最多 12,000 字符的摘录，每页窗口不超过 4,500 字符。系统要求模型返回数字页码和连续原文。程序会在提供给模型的对应摘录内核对引句，做 NFKC 和空白归一化。无法匹配时，核查降为「证据不足」，问答会提示来源不可定位。不要将问答内容当作已验证的数字证据。注意服务商可能留存收到的数据。

| 模型任务 | 期望的模型输出示例 |
|---|---|
| 问答 | `{"answer":"简短回答","page":2,"quote":"连续原文摘录"}` |
| 核查 | `{"status":"支持","reason":"理由","page":2,"quote":"连续原文摘录"}` |
| 行名 | `{"id":2}`，从 1 编号，0 表示无法唯一匹配 |

## 本机适配器协议

使用 `--mineru /path/to/mineru` 可同时打开表格解析。浏览器从 `GET /local/status` 的 `mineru` 字段检查服务是否配置。在用户点击本机解析时，`POST /local/mineru` 以 `application/pdf` 接收原始文件。可带 `X-PaperClaim-Page` 指定从 1 开始的原始页码。成功响应包含文件 SHA-256、页偏移和 MinerU 表格清单。准备权重及复现实验见 [README](README.md)。

只监听 `127.0.0.1:8765`，供单用户使用。POST 要求同源 JSON，请用 127.0.0.1 访问。每次仅保留一份论文的文本，成功上传新文档会替换旧文档。文档 ID 随机生成。请求体最多 16,000,000 字节，最多 5,000 页。关闭论文会尝试释放，直接关闭浏览器可能来不及发送请求。Ctrl+C 停止进程即可清空内存。请勿将本机服务代理到公网。

| 路径 | 内容 |
|---|---|
| GET /local/status | 返回 `mode`，值为 `offline`、`api` 或 `gguf` |
| POST /local/documents | `{"pages":["页一文字","页二文字"]}`，返回 `document_id` 和 `status=ready` |
| POST /local/verify | `document_id` 与 `claim`，返回 `document_id` 和 `verdict` |
| POST /local/ask | `document_id` 与 `question`，返回 `document_id`、`answer`、`evidence` |
| POST /local/link | `document_id`、`page`、`rows`、`alias`，返回 `id` 和 `needs_confirmation` |
| POST /local/forget | `document_id`，删除对应的当前文档 |

核查或问题长度为 1–1,800 字符。识别到表格、数值关键词或理由含数字时，明确的模型判定转为「证据不足」，并设置 `requires_table`。原建议在适配器响应的 `suggestion` 内保留，供开发排查。用户选列确认后由浏览器计算。该规则依赖表述形式，可能多拦或漏拦。其他模型判定也标为待复核。`/local/link` 要求候选行名能在指定页定位，模型 ID 必须和规范化后唯一匹配的行一致。越界、歧义、不同版本一律不预选。

## 已有团队服务

打开「模型接口」，填业务基础地址。不要在页面填厂商地址或密钥。页面用浏览器直接发请求，团队服务需同源部署或为实际来源配置 CORS。浏览器不携带凭据，不跟随重定向。选定文件并明确确认后才上传。远端删除和留存取决于团队服务，页面关闭文件不能删除远端副本。

| 请求 | 示例输入 | 示例响应 |
|---|---|---|
| POST /documents | multipart/form-data，字段 `file` | `{"document_id":"p1","status":"ready"}` |
| POST /ask | `{"document_id":"p1","question":"研究目标是什么？"}` | `{"document_id":"p1","answer":"简短回答","evidence":{"page":2}}` |
| POST /verify | `{"document_id":"p1","claim":"待核查的结论"}` | `{"document_id":"p1","verdict":{"status":"支持","reason":"依据","evidence":{"page":8,"table_number":"2"}}}` |

上传需同步返回就绪文档。HTTP 202 或未就绪状态会报错。前端对上传等待 120 秒，对问答和核查等待 110 秒。团队服务建议始终回传文档 ID，前端会拒绝显式不匹配的 ID，兼容旧接口省略 ID 的情况。三种状态为「支持」「不支持」「证据不足」。证据页必须是从 1 开始的整数且不超出当前 PDF。明确定论缺页时降为「证据不足」。团队服务的摘录不会在本机做逐字查找，请回到 PDF 核对。外部判定不直接提供含出处结论的复制按钮。

## 排查

- 端口冲突或没有自动连接时检查访问地址，停止重复进程后刷新。
- 401、403、404 通常需要核对模型权限、基础路径、模型名和同源要求。
- 422 请检查文字层或候选行是否来自所选页。502 请检查模型是否按约定返回 JSON、上下文长度和网络连通性。
- 实际联网 API 和团队业务后端本轮只做了协议模拟，仍需在自己的受控服务上验收。
