# PaperClaim　|　论文主张核验

[**打开在线工作台**](https://paopaolin.github.io/PaperClaim/)　·　[研究报告 PDF](docs/report-v1.pdf)　·　[报告 Markdown](REPORT.md)　·　[24 组结果 CSV](experiments/scores.csv)　·　[安装与部署](INSTALL.md)

**“RAGAnything 在 DocBench 上比 LightRAG 至少高 6 个百分点。”这句话能写进论文吗？**  
在 [RAG-Anything v1，第 8 页 Table 2](https://arxiv.org/pdf/2510.12323v1#page=8) 中，Aca. 列相差 7.6 个百分点，Overall 只差 5.0。Qwen 9B 在实测中选错了列。PaperClaim 要求先核对指标，再用原始单元格计算，给出可追溯的“不支持”。

![实际导入论文后，原表高亮与核验卡并排显示](reports/pdfCard.png)

## 用一篇自己的论文试试

1. 打开[工作台](https://paopaolin.github.io/PaperClaim/)，拖入 PDF，输入原句或主张。网页在本地检索，显示候选原文和页码。词语重合仅供定位。没有足够证据时会返回“证据不足”。
2. 需要比较数值时，输入 `Table 2 中 RAGAnything 的 DocBench Overall 准确率比 LightRAG 至少高 6 个百分点。` 或点击“识别并选择表格”。核对原图、指标和单位后确认。陌生论文可选两行自动填入句式，再修改阈值。也可导入 MinerU JSON。
3. 首页“体验一次纠错”会演示行名不一致、候选测试、用户确认和撤销。“查看 60 题历史回放”展示规则与两种小模型分工的收益和风险。

**公开站点**使用浏览器执行 PDF 阅读、句子检索、表格核算与局部别名纠错。默认不会发送论文。**本机模式**可连接 MinerU 和 GGUF 模型，用于复杂表格、跨语言问答和语义复核。公开站点没有托管推理算力。通用文本命中不能证明作者认同引文，扫描件、复杂条件、多跳推论和超范围单位可能需要人工核查。

## 证据如何变成结论

```mermaid
flowchart LR
  PDF[用户 PDF] --> T[PDF.js 逐页文字]
  PDF --> M[MinerU 结构表]
  T --> S[候选原句与页码]
  T --> P[表格几何解析]
  M --> C[对照 PDF 核实列和单位]
  P --> C
  S --> Q[可选 Qwen 复核]
  Q -->|数字主张回原表| C
  C --> V[绑定两行与指标并精确计算]
  V --> K[结论卡和证据高亮]
  V -->|歧义| R[别名建议和冲突测试]
  R -->|确认后仅本表生效| V
```

## 主要结果

| 实验与分母 | 对照 | 结果 | 解读 |
|---|---|---|---|
| 7 篇真实 PDF，147 页 | 浏览器 → MinerU | 有候选 2/7 → 7/7 | 每篇至少有一张可选表 |
| 同一批 PDF，84 个有值的基础主张 | 浏览器 → MinerU | 目标证据命中 12/84 → 39/84 | 已给定行列名称，检查所需数值能否找齐 |
| 给定表的 72 道模板题 | 首提规则 → 方向规则 | 联合正确 57/72 → 72/72 | 同一基础主张有两种写法 |
| 多表链接 60 题 | 规则 / Qwen 9B / Cascade 8B | 联合正确 38 / 40 / 30 | 相同候选池，历史实测 |
| 同一批多表题，按论文留一回放 | 选择性调用 Qwen | 联合正确 50/60，错误支持 1/33 | 等效调用 14 次，未作为在线策略上线 |
| 同等预算的策略搜索 | 固定 / 自适应 | 均为 46/60 | 目前没有测出自适应搜索的额外收益 |

不同条件的分母不可相加。测试题采用自动标签，证据命中、联合正确和端到端准确率各有不同含义。详见[分论文结果](experiments/pdf/coverage.csv)、[逐条预测](experiments/linking/predictions.jsonl)和[实验复现](experiments/README.md)。

## 本机运行

下载源码后可以直接打开 `docs/offline.html`。Python 3.9+ 可启动单机服务。

```sh
python3 -B build.py
python3 -B server.py --offline
# 打开 http://127.0.0.1:8765/
```

完整服务在装有 llama-cpp-python 的环境运行，MinerU 可以装在另一环境。模型和论文需自行取得。

```sh
python3 -B server.py --gguf /path/to/model.gguf --mineru /path/to/mineru
```

[安装说明](INSTALL.md) · [模型接口与隐私说明](PaperClaim_模型接口说明.md) · [Qwen 实测](reports/qwen.log) · [MinerU 实测](reports/live.log)。本机服务只支持单用户回环访问。部署静态站点时只发布 `docs/`。

## 前期基础与本阶段工作

前期交接包含规则和 Repair、已整理的数值表、RAG-Anything 接入探索、Card 与上传页面。当前版本保留其交互，沿用 [PDF.js](https://github.com/mozilla/pdf.js)（[许可证](PDFJS-LICENSE)）和 [MinerU](https://github.com/opendatalab/MinerU) 的能力。这里通过本地 CLI 或 JSON 接入 MinerU，未在网页内运行 [RAG-Anything](https://github.com/HKUDS/RAG-Anything) 整套知识图谱。

本阶段围绕方向及单位修复、候选 ID 限制、按论文隔离的测试集、决策小模型回放、证据定位和可撤销别名纠错开展迭代。实现和测试使用 AI 编程辅助。详见[贡献分界与限制](REPORT.md)。上游代码、模型、论文和表格摘录的权利归各自权利人。仓库不分发模型权重和整篇论文。
