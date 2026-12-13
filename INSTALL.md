# PaperClaim 安装与复现

从仓库根目录执行 `python3 -B build.py` 生成单文件网页，也可直接打开 `docs/offline.html`。

本版将 MinerU 的结构化表格接入 PaperClaim。选列窗口同时显示 PDF 原图、MinerU 单元格值和已定位的证据。你确认后，原 Verifier 核查主张的比较方向、差值或相对变化。别名纠错仍可回放、应用、导出和撤回。

## 已经有 MinerU 解析结果

用 Chrome 或 Edge 打开 `PaperClaim_Upload.html`，选择 PDF，点击「导入 MinerU JSON」。支持项目里已有的 `*_content_list.json` 和 `*_content_list_v2.json`。导入整篇结果时起始页保留 1。导入从原文第 23 页开始的一页或多页时，起始页填 23。页面按原 PDF 的页序计数。

导入后选择表、指标列和单位。选择「分值」时用「至少高 1 分」，选择「百分数」时用「至少高 1 个百分点」。表中若标的是 0–1 比率、时间或显存，请避免按百分数或分值提交。遇到无法定位的复杂表，请返回 PDF 核对。

### 两条可复现的主张

- LoRA 第 23 页 Table 16 的 MNLI(m)-392K。输入「Table 16 中 GPT-3 (LoRA) 的 MNLI(m)-392K 比 GPT-3 (Fine-Tune) 至少高 2 个百分点。」
- Attention 第 8 页 Table 2 的 BLEU / EN-DE。输入「Table 2 中 Transformer (big) 的 BLEU / EN-DE 比 Transformer (base model) 至少高 1 分。」

## 直接从 PDF 运行本机 MinerU

使用包含 `mineru[pipeline]==3.4.2` 和 `six==1.17.0` 的单独 Python 环境。预先下载官方 pipeline 权重。权重只在准备阶段下载，PaperClaim 使用本机缓存完成解析。`HF_HOME` 需与权重下载时一致。建议为可执行文件使用绝对路径。

```sh
python3.12 -m venv .mineru-env
.mineru-env/bin/python -m pip install 'mineru[pipeline]==3.4.2' 'six==1.17.0'
export HF_HOME="$PWD/.mineru-models"
export MINERU_TOOLS_CONFIG_JSON="$PWD/.mineru.json"
.mineru-env/bin/mineru-models-download -s huggingface -m pipeline
```

权重已准备好时，保留相同环境变量并启动本机服务。

```sh
python3 server.py --offline --mineru "$PWD/.mineru-env/bin/mineru"
```

启动后访问 [127.0.0.1:8765](http://127.0.0.1:8765/)，打开论文，点击「用本机 MinerU 解析」。若知道页码，先翻到该页再选择「只解析第 N 页」。也可一次解析前 80 页。浏览器向同一台机器发送 PDF，服务在临时目录调用 MinerU 的 `pipeline`，从返回结果中取表格块与页码，并对原 PDF 做 SHA-256 匹配。一次处理一份 PDF，文件上限 48 MiB，任务上限 5 分钟。关闭文档后界面会忽略旧结果，后台解析可能继续到任务结束。

团队业务接口及问论文沿用 v2 的方式。已有 MinerU JSON 可以直接导入，即便本机没有安装解析模型也可完成核查。未接通 MinerU 的页面仍可使用 PDF.js 快速识别及手动录入。已有 MinerU 候选时，可在选列表点「改用浏览器快速识别」。

## 证据与复核范围

- 候选表需要编号、页码、表格区域和可解析的 HTML。程序展开合并表头，并拒绝列名冲突和同名行。按原文选单位。0–100 范围内的普通数字支持 4 位小数，留空值不会补成零。
- 导入原始 JSON 时，程序检查当前页的表题或可定位单元格。本机实时解析结果另带 PDF 摘要。原文栏可以显示整张表。只有与 PDF 文字匹配的数值或表头才显示精确高亮。对齐不完整时界面会提示依赖原图确认。
- 支持两行的大小、差值、阈值和相对变化。含科学计数、误差项、多层条件或跨页证据的复杂比较有待支持。
- 导入 v2 的 RSI 纠错记录时仍重放原始检查。旧百分数记录可用于相同证据。分值列不能使用百分数记录。旧 60 题决策分数在首页仍可回放。

## 构建和测试

Python 3.9+ 支持应用桥接和构建。使用 Node.js 20+ 执行基础测试。可选浏览器测试需本机已有 Playwright 和 Chromium，可通过 `PC_PLAYWRIGHT` 指向已安装的模块。实测将待测论文和解析文件作为参数传入，代码包不含论文原件。

```sh
python3 -B build.py
node tests/rsi.cjs
node tests/check.cjs
node tests/upload-test.cjs
python3 -B tests/test_bridge.py
node tests/mineru_browser.cjs lora.pdf lora_content_list_v2.json attention.pdf attention_content_list.json qlora.pdf qlora_content_list_v2.json
python3 -B tests/mineru_live.py --mineru "/path/to/mineru" "/path/to/lora-v2.pdf"
```

`tests/mineru_browser.cjs` 针对交接包中 LoRA、Attention、QLoRA 的版本和页码。`tests/mineru_live.py` 会临时监听 8765，运行前请停止该端口上的其他 PaperClaim 进程。

接口和模型的上游格式见 [MinerU 结果格式](https://opendatalab.github.io/MinerU/reference/output_files/) 与 [RAG-Anything 的 MinerU 接入](https://github.com/HKUDS/RAG-Anything#mineru-configuration)。

## 发布与报告

`python3 -B build.py` 同时生成本地单文件 `docs/offline.html` 和按需加载 PDF 组件的 `docs/index.html`。网页服务器需将 `.mjs` 作为 JavaScript 提供。GitHub Pages 的发布来源为 main 分支的 /docs。完整本机服务读取 offline.html，不需要访问公网。使用 `node tests/report.cjs` 可把 REPORT.md 的五个节段排成 A4 PDF，依赖 Playwright、Chromium 和中文字体。

测试线上地址时，运行 `node tests/public.cjs /path/to/RAG-Anything_2510.12323v1.pdf https://paopaolin.github.io/PaperClaim/`。省略最后一个参数将改用本地离线文件。浏览器测试仅放行网站自身的页面和 PDF.js 静态资源。测试回环地址时还会放行本机服务状态查询。

公网首次打开本地 PDF 时，页面会从本站并发加载 22 个小文件（每个至多 24 KiB），仅重试失败的部分，合并解压后核对两个组件的 SHA-256。无法分段加载时改用完整静态模块。论文内容、文件名和主张均不进入组件请求。网速较慢时可在网络畅通处先下载 docs/offline.html，之后直接双击即可使用。
