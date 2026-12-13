# Amazon ESCI 商品标题与卖点的成分核查

2026-12-13 本地执行。使用 [Amazon Science 公开发布版](https://github.com/amazon-science/esci-data/tree/7916cdf6ab75a462e77f20ab40428a10923998d5)，对应 [KDD Cup 2022 ESCI](https://amazonkddcup.github.io/) 商品搜索任务。引用 Chandan K. Reddy 等，2022，[Shopping Queries Dataset: A Large-Scale ESCI Benchmark for Improving Product Search](https://arxiv.org/abs/2206.06588)。发布仓库标注 [Apache 2.0](https://github.com/amazon-science/esci-data/blob/7916cdf6ab75a462e77f20ab40428a10923998d5/LICENSE)。此处仅给出派生统计与代码。原始商品表、逐项文本留在本地。没有使用 SHEIN 资料。

## 方法与结果

1. 对官方商品表验证 Git LFS SHA-256。全表 1,814,924 行，美国站 1,215,854 行。仅选标题恰好匹配一次 100% 棉、丝、麻或羊毛英文表达的 3,491 行。
2. 用服装关键词筛至 762 行，再要求卖点含百分号，按商品 ID 去重得到 473 个候选。只有 240 组不同的带百分号卖点文本。多个尺码、颜色可能共用文案，样本不独立。关键词也可能命中非服装。
3. 用项目现有 composition 函数解析卖点行。要求解析出的纤维种数与百分号数量相同，比例均大于零且不超过 100，合计为 100%。按商品聚合，271 个商品所有可解析完整行与标题数字相符，10 个至少有一行出现差异，192 个无完整可用行。缺失信息、促销比例或解析失败都可能落入最后一类。没有把未解析行当作相符证据。
4. 抽查发现颜色变体、表层与填充物混淆，以及床品标题含 skirt 导致的误选。下次先核对品类、具体变体与部位，再按同一对象比较。未经独立复核，不把数字差异判为商家违规。

本次仅检验文字字段解析和差异发现。官方搜索相关性标签不参与合规判断。没有申报单、检测报告或标签实拍，没有独立合规真值，不能计算违规识别准确率，也不与 16 案回归、12 张合成图模型对照合并。

## 复测

从仓库根目录执行。使用 Python 3.12、DuckDB 2.0.1、Node 24 和已编译的审核内核。下载约 1.11 GB。输出落在 Git 忽略的 tmp 目录。汇总与哈希见 [esci-fields.json](esci-fields.json)。

~~~sh
mkdir -p tmp/acceptance/esci
E=tmp/acceptance/esci
D=packages/pi-audit-harness/scripts
python3 -m pip install --target "$E/libs" duckdb==2.0.1
curl -fL -C - 'https://media.githubusercontent.com/media/amazon-science/esci-data/7916cdf6ab75a462e77f20ab40428a10923998d5/shopping_queries_dataset/shopping_queries_dataset_products.parquet' -o "$E/products.parquet"
(cd packages/pi-audit-harness && npm ci && npm test)
PYTHONPATH="$E/libs" python3 "$D/esci_fields.py" "$E/products.parquet" "$E/fields.json"
node "$D/esci-check.mjs" "$E/fields.json" "$E/checks.json" > "$E/summary.json"
diff docs/eval_reports/esci-fields.json "$E/summary.json"
~~~
