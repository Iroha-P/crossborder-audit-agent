# 商品预审与补件操作手册

商家在同一个商品页介绍多种颜色、面料和部位。审核员的首要任务是确认两条线索描述同一件商品。当前工具定位为英文成分筛查和人工复核辅助。商品文案来自同一来源，不能代替实物标签或独立检测报告。

## 从一批待上架商品开始

从仓库根目录启动本地服务。需要 Docker Compose，端口只绑定 127.0.0.1。初次构建需联网获取依赖，运行核验不使用云端模型。

~~~sh
docker compose -f deploy/compose.local.yml up --build -d --wait
~~~

打开 [商品预审](http://127.0.0.1:13000/listings)，点击“试跑 5 个示例”或导入 JSON。输入为商品数组，每批 1 到 500 条，总请求体不超过 1 MiB。编号必须唯一。标题最多 2000 字符，支持英文 100% cotton、silk、wool、linen 声明。每件最多 64 条卖点，每条单行最多 6000 字符。示例为合成文案。

~~~json
[
  {
    "product_id": "TEE-NAVY-XL",
    "title": "100% Cotton T-Shirt Navy XL",
    "lines": ["100% Cotton", "Ash 99% cotton / 1% polyester"]
  }
]
~~~

1. 按“有数字差异”筛选，查看原文与行号。上例灰色的成分不一定适用于藏青色，先核对商品变体。不要把不同色款直接判成互相矛盾。
2. 若出现 shell、lining、filling 等限定词，分别核对面料、里料和填充物。排除服装关键词误选的家居商品。多款或部位不明确时，向商家索取具体 SKU、适用范围及完整标签。
3. 用[单签核验](http://127.0.0.1:13000/label)读取授权图片。确认图片与 SKU、部位一致后再人工关联。分行例外、文字识别不可靠、比例不完整时优先复核。当前文字预审与单签分开，未自动核验同一实物或合并成可自动裁决的整案。
4. 填写依据，记录“待补件”“排除误报”“转人工核查”或“已核对相符”。切换批次、刷新或关闭前导出本批 JSON。重新导入时重新核验，按规则版本、商品 ID、标题和卖点的 SHA-256 恢复匹配意见。摘要用于检测原文变动，不能证明操作者身份。文件含商品原文，请在授权范围内留存，不上传仓库。
5. 仅在取得同一范围内的独立材料后按业务规则处置。此工具不自动提交处罚、不产生真实平台订单、不向规则库写入人工意见。记录保存在页面及导出文件中，尚无多人协作、持久化工单和审计签名。

## 批量接口

POST /api/v1/audit/listings 接收上述 JSON 数组。独立运行的内部系统可以用下列命令核验，不依赖界面。

~~~sh
curl -fsS http://127.0.0.1:18010/api/v1/audit/listings -H 'Content-Type: application/json' \
  --data '[{"product_id":"SKU-1","title":"100% Cotton Shirt","lines":["Shell 100% Cotton","Lining 100% Polyester"]}]'
~~~

返回每件的原文行、已提取比例、数字差异标志、优先复核原因、建议动作与版本指纹。CATEGORY、PART、VARIANT、QUALIFIER 分别提醒核对品类、部位、色款和限定语。CLAIM 与 MISSING 表示声明或比例证据不足。DIFFERENCE 表示优先索要独立证据，MATCH 只指可用文案相符。每件只列一个首要原因，可能同时有多个问题。英文词表可能遗漏隐含条件或过度提示，禁止用 MATCH 直接自动放行。

## 当前缺陷复测

| 固定输入 | 修改前 | 修改后 | 判定依据 |
|---|---|---|---|
| 白底黑字 100% COTTON | 转人工 | 单项相符 | 原识别置信度 0.9643，纸张白底使清晰度降至 0.5591。仅高置信、深色笔画且近黑白的文字行复查边缘细节。 |
| SHELL 与 LINING 分行 | 通过 | 复核部位 | 保留比例行外的原文，避免用面料覆盖里料。 |
| EXCEPT GREY 另起一行 | 通过 | 复核色款 | 检查整张图识别到的限定语，避免忽略颜色例外。 |
| DO NOT BLEACH | 首次修复误转人工 | 单项相符 | 洗护指令的否定词不否定成分声明。 |

前三张是 [新增合成边界图](../datasets/label-edge/)，最后一张来自已有单签集。复现故障后参与修复，不作盲测。白底处理不用于整案旧标注评分。拍摄过曝使数字完全丢失时仍可能漏读，需独立实拍验证。

## 真实文本验证与复测

[Amazon ESCI 来源、许可、筛选及基线](eval_reports/esci-fields.md)记录 473 个候选商品、240 组不同的百分比卖点文字。原始数字比较为 271 个相符、10 个有差异、192 个无完整比例行。增加上下文后按优先复核原因分组，见 [实测 JSON](eval_reports/business-v1.json)。两个口径分别反映数字和处理顺序，不能用于估计违规率。十条差异中，四条需查色款，一条查品类，一条查部位，另四条优先核实材料。筛选器仅保留含百分号的卖点，原页其他行的限制可能缺失。实际业务接入需传入完整文案。此批已用于排查规则，不能作为独立测试集。

按数据记录生成 tmp/acceptance/esci/fields.json 后，从仓库根执行以下步骤。报告只保存汇总和摘要。第二个文件是工作台可导入的原文，若已存在会拒绝覆盖。只复测时省略最后一个参数。

~~~sh
D=packages/pi-audit-harness/scripts
E=tmp/acceptance/esci
HARNESS_PORT=18010 node "$D/check-label.mjs"
node "$D/check-business.mjs" "$E/fields.json" "$E/待核商品.json" > "$E/review-results.json"
diff docs/eval_reports/business-v1.json "$E/review-results.json"
~~~

如仅需合成示例，无需下载数据。停止独立环境时执行 docker compose -f deploy/compose.local.yml down。后续扩展和真实数据采集见 [业务计划](MASTER_PLAN.md)。
