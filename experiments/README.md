# 数据字典与复现

仓库根目录运行以下命令。Python 标准库即可复算已存结果。复算不会调用模型。请保留发布快照，在副本中跑新的模型实验。

```sh
(cd experiments/linking && python3 -B analyze.py && python3 -B replay.py && python3 -B test_replay.py)
(cd experiments/decision && python3 -B -m unittest discover -s tests && \
 python3 -B -m paperclaim_v3.dataset --tables data/tables.json --output data/rebuilt && \
 cmp data/claims.jsonl data/rebuilt/claims.jsonl && \
 python3 -B -m paperclaim_v3.evaluate --out artifacts/recheck)
python3 -B experiments/summarize.py
```

[scores.csv](scores.csv) 按场景与方法给出 24 行原始计数。verdict 和 joint 的分母为 n。evidence 的分母 evidence_n 排除缺证题。false_support 的分母 non_support_n 含不支持及缺证，为零时比率未定义。mean_s 为每题平均秒数。archived_shared_cost 表示多种策略复用了相同的模型提取或修复结果，archived_measured 表示该路线历史计时，estimated_replay 是按命中路径累加历史耗时。延迟不含模型加载和 PDF 解析。硬件与版本见 [决策任务配置](decision/artifacts/model_run.json) 和 [链接研究](linking/STUDY.md)。

## 数据按任务分开

- [早期回归](early/) 保留 10 条改写及历史 6 条别名错例的逐次输出。别名题全部为支持，按失败筛选，只有历史记录可复算。不要与其他分区拼成独立测试集。
- [给定表](decision/data/) 含 8 张整理表，126 个基础主张各生成两种写法，按论文分组。`claims.jsonl` 含来源、表号、预期行列与数值、标签、方向和校验。单数字题不要求基准行。历史权重和模型结果位于 [artifacts](decision/artifacts/)。发布时移除来源中的本机路径，重算表文件与推理元数据哈希，旧哈希另存于 summary.json 的 original 字段。主张、标签、推理输出与得分未改动。
- [候选链接](linking/data/) 中 claims.txt 的每行包含预期角色、条件和主张，tables.json 的 source 可追到原文。三路 [runs](linking/runs/) 各 144 行。以 split、stage 和 id 配对。analyze.py 校验 432 行记录与候选、计算基线和切片。replay.py 基于单独的折内逻辑回归做选择性调用回放，输出 [汇总](linking/outcomes.json) 及 [逐题记录](linking/predictions.jsonl)。diagnostic.py 使用已知错例做事后分析。相关修复不能视作独立验证。
- 重新跑模型时，在空目录复制 linking 下的 experiment.py 和 data，建立 runs 子目录，安装 llama-cpp-python 0.3.38，然后运行 `python3 experiment.py rules`、`python3 experiment.py qwen9b --model /path/to/qwen.gguf` 与 `python3 experiment.py cascade8b --model /path/to/cascade.gguf`。既有记录支持续跑。在已跑完的目录执行会跳过完成项。实测两份 Q4_K_M 权重的 SHA-256 依次为 `02d45dc1cf451ba2475ac33b301c2dd8f985abe4c182ce04a1f2f5bf0260278d` 与 `4be5585d7a36983fde59dc284285d68533a2053afe1339a5cf2498e947c8e284`。不同硬件的生成与时延可能不同。

## 从真实 PDF 复跑

按 [coverage.csv](pdf/coverage.csv) 的 URL 取得对应版本，按 [sources.json](pdf/sources.json) 命名并核对 SHA-256。参考[安装说明](../INSTALL.md)准备 MinerU pipeline 3.4.2、本机权重、Playwright 和 Chromium。用任意工作目录存放论文和临时文件。

```sh
python3 -B build.py
mineru -p /path/to/pdfs -o /path/to/parsed -m auto -b pipeline -f false -t true
node tests/audit.cjs /path/to/pdfs /path/to/parsed
python3 -B experiments/summarize.py
node tests/public.cjs /path/to/pdfs/RAG-Anything_2510.12323v1.pdf
```

[逐表结果](pdf/audit.json) 包含每篇 PDF 哈希、页数、候选表、各列锚点和 12 个有数值的基础主张。directMs 含浏览器扫描和候选窗口初始化，alignMs 只含导入和对齐，排除 MinerU 进程耗时。raw 为原始 table 块数，mineru 为通过编号、区域、列结构等检查后可选的表数，located 指至少有一列定位到表头和两个数值。原文块数不能当作人工标注表总数。

目标检查读取全部分区的 canonical 有值题，按表号及已知页号定位，表和列必须唯一。列名可匹配多层表头中的一层，允许移除 BERT 表头末尾的训练集规模。名称经 NFKC、去空白和大小写归一。行名要求唯一，最后才比较数值。每个目标只记一次。table、column、row、value 为首个失败步骤，hit 为全部所需数值相符。未测试从自然语言猜测所在表、单位推断或自动定论。样本共用表格和单元格，不能当作 84 个独立随机观测。

## 原文与归属

完整论文、第三方模型、原始人工复核表及其个人信息均未入库。表格摘录仅供核对实验。前期日志和截图中 mineru-*、legacy-*、import-* 属于已有 Kit，live.log、qwen.log、browser.log、pdfCard.png 与 verified.png 来自本次发布验证。

补充冒烟测试见 [三条输出](../reports/synthetic-gguf.jsonl)。在单独的本机 GGUF 测试会话中运行 `node tests/new_document.cjs`，会生成一张全新的英文果园记录 PDF 并输入三条中文主张。实测依次得到支持、不支持、证据不足。只检查跨语言流程，不并入准确率。此测试会替换单用户服务中暂存的文档，请在空闲测试会话执行。
