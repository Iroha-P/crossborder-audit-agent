# O2 商品审核教学集复测

本目录提供项目共用的离线评测。当前从图像识别文字并运行四条规则，工作台和 AgentArts 尚未接入这些判定器。题目中的市场、商品和规则均为虚构练习。

## 数据版本

以 [xiaoyanhhh 的 GitHub 社区快照](https://github.com/xiaoyanhhh/O2_AI-----_---/tree/c5f5477abef3078986c8f77989da7a5463cb9154) 为输入。2026-12-13 校验归档清单中的 168 个文件，并与 [另一份社区目录](https://github.com/shhaaprpky9121/Hackathon001) 的 169 个 Git 对象逐一比对，含清单均一致。两份社区副本一致不能证明主办方背书或授权范围。清单 SHA-256 固定在 prepare.py，遇到新版先核对变更。仅运行本项目编写的脚本。

## 如何复测

需要 macOS、Swift、Vision 和 Python 3.10 以上。在本目录运行。首次导入时把第三方数据包的本机 ZIP 路径传给 prepare.py，已有 local/data 可跳过导入。脚本只读取指定清单内文件。逐项记录与原始材料保存在 local，Git 和镜像忽略这些大文件。项目报告见 [开发集结果](../../docs/eval_reports/o2-development.json)。

~~~sh
python3 prepare.py /path/to/archive.zip
python3 -m unittest -q
swiftc scan.swift -o local/scan
swiftc zoom.swift -o local/zoom
local/scan local/data/03_公开开发集/inputs local/original-ocr.json
cp local/original-ocr.json local/ocr.json
python3 evaluate.py
cp local/summary.json local/baseline.json
cp local/predictions.json local/original-predictions.json
local/zoom local/data/03_公开开发集/inputs local/original-ocr.json local/ocr.json
python3 evaluate.py
~~~

## 如何读结果

- local/coverage.json 按来源、编号和版本区分 62 项。O2 的 B001 3.0 和 3.1 涉及桌面灯，不能调用服装成分判定器。60 条进阶规则有 10 条带公开样例。
- 只给扫描器传入 inputs 目录。评测程序以输入材料、申报和 OCR 生成预测，先写 local/predictions.json，再按单元编号与参考答案对齐。未支持的规则输出空标签，不参与正确率分母。不得使用参考输出、案例编号、教学索引或讲解推断结论。
- 本轮主型号、批次日期、双面重量、撤回日期各 4 例。16 例中 8 例明确判定，另 8 例转人工。12 例与参考一致，其中包括 4 例应转人工。4 例额外转人工由低置信度触发，涉及主型号 1 例、重量 3 例。局部放大 3 倍后仅在两次原文完全一致时采纳更高置信度，门槛 0.65，本轮结论无变化。
- 证据行须与可读参考事实的材料、页码、归一化原文一致，且矩形框交并比至少 0.5。命中 21/27 行，该指标未检验事实是否足以推导结论。3 个独立标注目标按指定页、文本或空值和位置评分，2 个通过。剩余 1 个未读出文本时只框到字段名，未充分覆盖遮挡区域。
- 这是开发集诊断，没有调用线上模型或运行第三方代码。不能推出隐藏成绩、陌生版式表现或真实商品审核准确率。
