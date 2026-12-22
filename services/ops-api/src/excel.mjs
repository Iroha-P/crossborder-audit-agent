// Zero-dependency OOXML .xlsx generator with real Excel formulas & formula audit.
// Uses only Node built-in zlib so it runs offline inside Node 24 ops-api and CLI scripts.

import zlib from "node:zlib";

function xmlEsc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colLetter(idx0) {
  let n = idx0 + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

// Standard CRC32 table for ZIP archive creation
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, content } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const compressed = zlib.deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, compressed);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);

    offset += local.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function renderCellXml(ref, cell, styleIdx = 0) {
  if (cell === null || cell === undefined || cell === "") {
    return `<c r="${ref}" s="${styleIdx}"/>`;
  }
  if (typeof cell === "object" && cell.formula) {
    const valTag =
      cell.cached === null || cell.cached === undefined
        ? ""
        : typeof cell.cached === "number"
        ? `<v>${cell.cached}</v>`
        : `<v>${xmlEsc(cell.cached)}</v>`;
    const typeAttr = typeof cell.cached === "string" ? ` t="str"` : "";
    return `<c r="${ref}" s="${cell.style ?? styleIdx}"${typeAttr}><f>${xmlEsc(cell.formula)}</f>${valTag}</c>`;
  }
  if (typeof cell === "number" && Number.isFinite(cell)) {
    return `<c r="${ref}" s="${styleIdx}"><v>${cell}</v></c>`;
  }
  return `<c r="${ref}" s="${styleIdx}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(cell)}</t></is></c>`;
}

function buildWorksheetXml(rows, colWidths = []) {
  const colsXml = colWidths.length
    ? `<cols>${colWidths
        .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
        .join("")}</cols>`
    : "";
  const rowsXml = rows
    .map((row, rIdx) => {
      const rNum = rIdx + 1;
      const defaultStyle = rIdx === 0 ? 1 : 0;
      const cells = row
        .map((cell, cIdx) => {
          const ref = `${colLetter(cIdx)}${rNum}`;
          const st = typeof cell === "object" && cell !== null && cell.style !== undefined ? cell.style : defaultStyle;
          return renderCellXml(ref, cell, st);
        })
        .join("");
      return `<row r="${rNum}">${cells}</row>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
</worksheet>`;
}

export function buildOpsExcelWorkbook(db) {
  // Fetch fresh SQL rows (explicitly tagging is_scenario_drill and separating baseline replay vs drill!)
  const tickets = db
    .prepare(`
      SELECT
        t.ticket_id, t.source, t.is_simulated, r.is_scenario_drill, r.execution_mode,
        t.group_id, t.merchant_alias,
        c.rule_namespace || '/' || c.rule_id || '@' || c.rule_version AS rule_key,
        t.ticket_type, t.priority, t.status, t.issue_category, t.current_verdict,
        t.reopen_count, t.draft_source, t.draft_edited, t.draft_adopted,
        t.first_response_ms, t.run_id, t.created_at
      FROM tickets t
      INNER JOIN audit_cases c ON c.case_key = t.case_key
      INNER JOIN audit_runs r ON r.run_id = t.run_id
      ORDER BY t.is_simulated ASC, r.is_scenario_drill ASC, t.created_at DESC, t.ticket_id ASC
    `)
    .all();

  const coverage = db
    .prepare(`
      WITH cov AS (
        SELECT '公开基线回放' AS stat_bucket, 0 AS is_scenario_drill,
               c.source AS source, c.rule_namespace AS rule_namespace, c.rule_id AS rule_id, c.rule_version AS rule_version,
               COUNT(*) AS total_units,
               SUM(CASE WHEN r.execution_status='ok' THEN 1 ELSE 0 END) AS ok_units,
               SUM(CASE WHEN r.execution_status='unsupported' THEN 1 ELSE 0 END) AS unsupported_units,
               SUM(CASE WHEN r.execution_status='error' THEN 1 ELSE 0 END) AS error_units
        FROM audit_cases c
        INNER JOIN (
          SELECT case_key, MIN(rowid) AS mr
          FROM audit_runs
          WHERE is_scenario_drill = 0 AND origin_ticket_id IS NULL
          GROUP BY case_key
        ) lr ON lr.case_key = c.case_key
        INNER JOIN audit_runs r ON r.rowid = lr.mr
        GROUP BY c.source, c.rule_namespace, c.rule_id, c.rule_version
        UNION ALL
        SELECT CASE
                 WHEN r.is_scenario_drill = 1 THEN '手填情景演练（单列）'
                 WHEN r.source = 'harness_live_kernel' THEN '真实内核执行（合成样本联调）'
                 ELSE 'O2 现场规则重跑'
               END AS stat_bucket,
               r.is_scenario_drill AS is_scenario_drill,
               r.source AS source, r.rule_namespace AS rule_namespace, r.rule_id AS rule_id, r.rule_version AS rule_version,
               COUNT(*) AS total_units,
               SUM(CASE WHEN r.execution_status='ok' THEN 1 ELSE 0 END) AS ok_units,
               SUM(CASE WHEN r.execution_status='unsupported' THEN 1 ELSE 0 END) AS unsupported_units,
               SUM(CASE WHEN r.execution_status='error' THEN 1 ELSE 0 END) AS error_units
        FROM audit_runs r
        WHERE r.origin_ticket_id IS NOT NULL OR r.is_scenario_drill = 1
        GROUP BY stat_bucket, r.is_scenario_drill, r.source, r.rule_namespace, r.rule_id, r.rule_version
      )
      SELECT * FROM cov
      ORDER BY is_scenario_drill ASC, stat_bucket, source, ok_units DESC, rule_id, rule_version
    `)
    .all();

  const skus = db.prepare("SELECT * FROM sim_sku_economics ORDER BY sku_code").all();
  const reqs = db
    .prepare(`
      SELECT r.*, COUNT(rt.ticket_id) AS linked_tickets
      FROM requirements r
      LEFT JOIN requirement_tickets rt ON rt.req_id = r.req_id
      GROUP BY r.req_id
      ORDER BY r.priority, r.req_id
    `)
    .all();
  const faqs = db.prepare("SELECT * FROM faqs ORDER BY faq_id").all();

  // Sheet 1: 工单与审核明细
  const s1Rows = [
    [
      "工单号",
      "数据来源",
      "是否模拟(1=是)",
      "是否情景演练(1=是)",
      "执行模式",
      "去重问题组",
      "脱敏商家",
      "规则与版本",
      "工单类型",
      "优先级",
      "状态",
      "问题分类",
      "当前结论",
      "重开次数",
      "草稿来源",
      "已编辑(1=是)",
      "已采纳(1=是)",
      "首次响应耗时(ms)",
      "关联 run_id",
      "创建时间",
    ],
    ...tickets.map((t) => [
      t.ticket_id,
      t.source,
      t.is_simulated,
      t.is_scenario_drill ?? 0,
      t.execution_mode ?? "",
      t.group_id,
      t.merchant_alias,
      t.rule_key,
      t.ticket_type,
      t.priority,
      t.status,
      t.issue_category,
      t.current_verdict ?? "",
      t.reopen_count,
      t.draft_source ?? "",
      t.draft_edited,
      t.draft_adopted,
      t.first_response_ms ?? "",
      t.run_id,
      t.created_at,
    ]),
  ];
  const lastTicketRow = Math.max(2, s1Rows.length);
  const ticketTotalCount = tickets.length;
  const realTicketCount = tickets.filter((t) => t.is_simulated === 0).length;
  const simTicketCount = tickets.filter((t) => t.is_simulated === 1).length;
  const drillTicketCount = tickets.filter((t) => t.is_scenario_drill === 1).length;
  const realDrafted = tickets.filter((t) => t.is_simulated === 0 && Boolean(t.draft_source)).length;
  const realAdopted = tickets.filter((t) => t.is_simulated === 0 && t.draft_adopted === 1).length;
  const simDrafted = tickets.filter((t) => t.is_simulated === 1 && Boolean(t.draft_source)).length;
  const simAdopted = tickets.filter((t) => t.is_simulated === 1 && t.draft_adopted === 1).length;
  const realReopened = tickets.filter((t) => t.is_simulated === 0 && t.reopen_count > 0).length;
  const simReopened = tickets.filter((t) => t.is_simulated === 1 && t.reopen_count > 0).length;

  // Sheet 2: 覆盖与运营汇总 (strictly separating real is_simulated=0 vs simulated is_simulated=1 vs scenario drills!)
  const s2Rows = [
    ["指标项（真实与模拟严格分列）", "分子/数值（Excel 公式）", "分母（Excel 公式）", "比率（零分母安全公式）", "口径与边界说明"],
    [
      "总工单数（下两行拆分真实与模拟）",
      { formula: `COUNTA('工单与审核明细'!A2:A${lastTicketRow})`, cached: ticketTotalCount },
      { formula: `COUNTA('工单与审核明细'!A2:A${lastTicketRow})`, cached: ticketTotalCount },
      "100.0%",
      "总览计数；禁止直接混算采用率或收益",
    ],
    [
      "真实非模拟工单（is_simulated=0）",
      { formula: `COUNTIF('工单与审核明细'!C2:C${lastTicketRow},0)`, cached: realTicketCount },
      { formula: `COUNTA('工单与审核明细'!A2:A${lastTicketRow})`, cached: ticketTotalCount },
      {
        formula: `IF(C3=0,"N/A",ROUND(100*B3/C3,2)&"%")`,
        cached: ticketTotalCount ? `${((100 * realTicketCount) / ticketTotalCount).toFixed(2)}%` : "N/A",
      },
      "仅统计真实线上/外部非模拟工单（CASE-001 等合成材料内核联调工单归入 is_simulated=1）",
    ],
    [
      "受控模拟/公开练习/合成演练工单（is_simulated=1）",
      { formula: `COUNTIF('工单与审核明细'!C2:C${lastTicketRow},1)`, cached: simTicketCount },
      { formula: `COUNTA('工单与审核明细'!A2:A${lastTicketRow})`, cached: ticketTotalCount },
      {
        formula: `IF(C4=0,"N/A",ROUND(100*B4/C4,2)&"%")`,
        cached: ticketTotalCount ? `${((100 * simTicketCount) / ticketTotalCount).toFixed(2)}%` : "N/A",
      },
      "含 O2 公开练习、受控模拟与合成材料内核演练工单（保留 pi_harness_live 执行模式）；严禁估算真实线上占比",
    ],
    [
      "含手填情景演练工单（is_scenario_drill=1）",
      { formula: `COUNTIF('工单与审核明细'!D2:D${lastTicketRow},1)`, cached: drillTicketCount },
      { formula: `COUNTA('工单与审核明细'!A2:A${lastTicketRow})`, cached: ticketTotalCount },
      {
        formula: `IF(C5=0,"N/A",ROUND(100*B5/C5,2)&"%")`,
        cached: ticketTotalCount ? `${((100 * drillTicketCount) / ticketTotalCount).toFixed(2)}%` : "N/A",
      },
      "手填情景演练值不作原图 OCR，不作正式放行",
    ],
    [
      "【真实非模拟】分诊草稿采纳率",
      { formula: `COUNTIFS('工单与审核明细'!C2:C${lastTicketRow},0,'工单与审核明细'!Q2:Q${lastTicketRow},1)`, cached: realAdopted },
      { formula: `COUNTIFS('工单与审核明细'!C2:C${lastTicketRow},0,'工单与审核明细'!O2:O${lastTicketRow},"<>")`, cached: realDrafted },
      {
        formula: `IF(C6=0,"N/A（分母为0）",ROUND(100*B6/C6,2)&"%")`,
        cached: realDrafted ? `${((100 * realAdopted) / realDrafted).toFixed(2)}%` : "N/A（分母为0）",
      },
      "仅统计 is_simulated=0，零分母返回 N/A",
    ],
    [
      "【受控模拟】分诊草稿采纳率（单列）",
      { formula: `COUNTIFS('工单与审核明细'!C2:C${lastTicketRow},1,'工单与审核明细'!Q2:Q${lastTicketRow},1)`, cached: simAdopted },
      { formula: `COUNTIFS('工单与审核明细'!C2:C${lastTicketRow},1,'工单与审核明细'!O2:O${lastTicketRow},"<>")`, cached: simDrafted },
      {
        formula: `IF(C7=0,"N/A（分母为0）",ROUND(100*B7/C7,2)&"%")`,
        cached: simDrafted ? `${((100 * simAdopted) / simDrafted).toFixed(2)}%` : "N/A（分母为0）",
      },
      "仅统计受控模拟样本，不可当真实线上采纳率",
    ],
    [
      "【真实非模拟】工单重开率",
      { formula: `COUNTIFS('工单与审核明细'!C2:C${lastTicketRow},0,'工单与审核明细'!N2:N${lastTicketRow},">0")`, cached: realReopened },
      { formula: `COUNTIF('工单与审核明细'!C2:C${lastTicketRow},0)`, cached: realTicketCount },
      {
        formula: `IF(C8=0,"N/A（分母为0）",ROUND(100*B8/C8,2)&"%")`,
        cached: realTicketCount ? `${((100 * realReopened) / realTicketCount).toFixed(2)}%` : "N/A（分母为0）",
      },
      "仅统计 is_simulated=0",
    ],
    [
      "【受控模拟】工单重开率（单列）",
      { formula: `COUNTIFS('工单与审核明细'!C2:C${lastTicketRow},1,'工单与审核明细'!N2:N${lastTicketRow},">0")`, cached: simReopened },
      { formula: `COUNTIF('工单与审核明细'!C2:C${lastTicketRow},1)`, cached: simTicketCount },
      {
        formula: `IF(C9=0,"N/A（分母为0）",ROUND(100*B9/C9,2)&"%")`,
        cached: simTicketCount ? `${((100 * simReopened) / simTicketCount).toFixed(2)}%` : "N/A（分母为0）",
      },
      "仅统计受控模拟样本",
    ],
    ["", "", "", "", ""],
    ["统计分组（回放与演练严格分离）", "数据来源 & 规则版本", "总单元/运行数", "支持执行(ok)", "未支持 / 异常说明"],
    ...coverage.map((c) => [
      c.stat_bucket,
      `${c.source} · ${c.rule_namespace}/${c.rule_id}@${c.rule_version}`,
      c.total_units,
      c.ok_units,
      `未支持 ${c.unsupported_units} / 异常 ${c.error_units}`,
    ]),
  ];

  // Sheet 3: 模拟商品测算 (exact formula: retail_price*(1-fee_rate) - purchase - logistics - other; explicit anomaly flags!)
  const s3Rows = [
    [
      "模拟货号",
      "款式名称",
      "尺码",
      "渠道",
      "币种",
      "库存",
      "零售价",
      "采购成本",
      "物流成本",
      "平台费率",
      "其他费用",
      "模拟单件贡献额（非净利润）",
      "数据校验状态",
      "备注",
    ],
    ...skus.map((s, idx) => {
      const r = idx + 2;
      const validPrice = typeof s.retail_price === "number" && s.retail_price > 0;
      const validCosts =
        typeof s.purchase_cost === "number" &&
        typeof s.logistics_cost === "number" &&
        typeof s.other_cost === "number";
      const validFee = typeof s.platform_fee_rate === "number" && s.platform_fee_rate >= 0 && s.platform_fee_rate < 1;
      const computed =
        validPrice && validCosts && validFee
          ? Number((s.retail_price * (1 - s.platform_fee_rate) - s.purchase_cost - s.logistics_cost - s.other_cost).toFixed(2))
          : "数据异常/缺值";
      const flag = !validPrice
        ? "异常：零售价缺失或非正"
        : !validFee
        ? "异常：平台费率越界或缺失"
        : !validCosts
        ? "缺值：成本项不完整"
        : computed < 0
        ? "预警：单件贡献额为负（非净利润）"
        : "正常（模拟单件贡献额，非净利润）";
      return [
        s.sku_code,
        s.style_name,
        s.size,
        s.channel,
        s.currency,
        s.stock_qty ?? "",
        s.retail_price ?? "",
        s.purchase_cost ?? "",
        s.logistics_cost ?? "",
        s.platform_fee_rate ?? "",
        s.other_cost ?? "",
        {
          formula: `IF(OR(ISBLANK(G${r}),G${r}<=0,ISBLANK(H${r}),ISBLANK(I${r}),ISBLANK(J${r}),J${r}<0,J${r}>=1,ISBLANK(K${r})),"数据异常/缺值",ROUND(G${r}*(1-J${r})-H${r}-I${r}-K${r},2))`,
          cached: computed,
        },
        {
          formula: `IF(OR(ISBLANK(G${r}),G${r}<=0),"异常：零售价缺失或非正",IF(OR(ISBLANK(J${r}),J${r}<0,J${r}>=1),"异常：平台费率越界或缺失",IF(OR(ISBLANK(H${r}),ISBLANK(I${r}),ISBLANK(K${r})),"缺值：成本项不完整",IF(L${r}<0,"预警：单件贡献额为负（非净利润）","正常（模拟单件贡献额，非净利润）"))))`,
          cached: flag,
        },
        s.note,
      ];
    }),
  ];
  const lastSkuRow = Math.max(2, s3Rows.length);
  const validSkuTotal = skus.reduce((acc, s) => {
    if (
      typeof s.retail_price === "number" &&
      s.retail_price > 0 &&
      typeof s.purchase_cost === "number" &&
      typeof s.logistics_cost === "number" &&
      typeof s.other_cost === "number" &&
      typeof s.platform_fee_rate === "number" &&
      s.platform_fee_rate >= 0 &&
      s.platform_fee_rate < 1
    ) {
      return acc + Number((s.retail_price * (1 - s.platform_fee_rate) - s.purchase_cost - s.logistics_cost - s.other_cost).toFixed(2));
    }
    return acc;
  }, 0);
  s3Rows.push([
    "合计（仅含有效行，跨币种未折算）",
    "",
    "",
    "",
    "多币种未汇兑",
    { formula: `SUM(F2:F${lastSkuRow})`, cached: skus.reduce((a, b) => a + (b.stock_qty || 0), 0) },
    "",
    "",
    "",
    "",
    "",
    { formula: `SUM(L2:L${lastSkuRow})`, cached: Number(validSkuTotal.toFixed(2)) },
    "公式自动忽略异常文本行；非净利润",
    "请按单币种分别决策",
  ]);

  // Sheet 4: 需求与FAQ清单
  const s4Rows = [
    ["类型", "编号", "标题", "优先级/版本", "状态", "负责人/审批人", "关联工单数/适用范围", "验收标准或例外说明"],
    ...reqs.map((r) => [
      "产品需求",
      r.req_id,
      r.title,
      `${r.priority}（模拟排序单列）`,
      r.status,
      r.owner,
      `关联 ${r.linked_tickets} 条工单`,
      r.acceptance_criteria,
    ]),
    ...faqs.map((f) => [
      "人工审批 FAQ",
      f.faq_id,
      f.title,
      `v${f.version} (${f.rule_namespace}/${f.rule_id}@${f.rule_version})`,
      f.status,
      f.approved_by || "待审批",
      f.scope,
      `例外：${f.exceptions}`,
    ]),
  ];

  // Sheet 5: 指标口径与公式核验
  const s5Rows = [
    ["指标/核验项", "定义与计算公式", "分子 / 分母规则", "零分母与缺值处置", "局限与使用边界"],
    [
      "M01_O2_COVERAGE",
      "支持执行的 O2 单元数 / 64 个 O2 公开单元",
      "分子=execution_status='ok'，分母=64",
      "未支持与执行异常单列，不计入正确率",
      "支持数≠正确数；公开集已见，禁止外推盲测准确率",
    ],
    [
      "M02_TICKETS_OPEN",
      "未结工单数 / 当前范围总工单数",
      "未结含 new/triaged/awaiting_supplement/pending_review",
      "分母为 0 时输出 N/A",
      "区分 is_simulated=0（真实线上非模拟）与 1（受控模拟/合成材料内核演练）；真实执行模式 pi_harness_live 在执行列单独保留",
    ],
    [
      "M03_DRAFT_ADOPTION",
      "采纳草稿工单数 / 已生成草稿工单数",
      "分子=draft_adopted=1，分母=draft_source 非空",
      "无草稿时返回 N/A（分母为0）",
      "草稿均仅限内部复核，禁止自动向商家发送",
    ],
    [
      "M04_REOPEN_RATE",
      "reopen_count > 0 的工单数 / 总工单数",
      "按工单去重计数",
      "分母为 0 返回 N/A",
      "用于跟踪一次解决质量",
    ],
    [
      "单件贡献额（模拟）",
      "零售价 × (1 - 平台费率) - 采购成本 - 物流成本 - 其他费用",
      "仅在价格>0、0<=费率<1且成本齐全时计算",
      "缺值或越界返回“数据异常/缺值”并标明原因",
      "纯模拟商品测算；单件贡献额不含广告、退货、仓储与固定摊销，绝非净利润",
    ],
    [
      "公式自检校验",
      { formula: `IF(AND(ISNUMBER('覆盖与运营汇总'!B2),ISNUMBER('覆盖与运营汇总'!B3),ISNUMBER('覆盖与运营汇总'!B4),'覆盖与运营汇总'!B2='覆盖与运营汇总'!B3+'覆盖与运营汇总'!B4),"PASS：总工单=真实+模拟","FAIL：工单合计不一致")`, cached: "PASS：总工单=真实+模拟" },
      "校验 Sheet2 总数与拆分项守恒",
      "如 Excel 重新计算后不守恒即显式报错",
      "可在 Excel / WPS / openpyxl 中直接核查",
    ],
  ];

  const sheets = [
    { name: "工单与审核明细", rows: s1Rows, widths: [16, 22, 14, 16, 18, 24, 14, 18, 14, 12, 18, 22, 12, 10, 16, 12, 12, 16, 28, 24] },
    { name: "覆盖与运营汇总", rows: s2Rows, widths: [34, 24, 24, 22, 46] },
    { name: "模拟商品测算", rows: s3Rows, widths: [16, 24, 10, 14, 10, 10, 12, 12, 12, 12, 12, 24, 30, 32] },
    { name: "需求与FAQ清单", rows: s4Rows, widths: [14, 14, 34, 22, 12, 18, 34, 48] },
    { name: "指标口径与公式核验", rows: s5Rows, widths: [22, 40, 28, 28, 46] },
  ];

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("\n  ")}
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <calcPr calcId="191029" fullCalcOnLoad="1"/>
  <sheets>
    ${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("\n    ")}
  </sheets>
</workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("\n  ")}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="PingFang SC"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="PingFang SC"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF102B49"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`;

  const entries = [
    { name: "[Content_Types].xml", content: contentTypes },
    { name: "_rels/.rels", content: rootRels },
    { name: "xl/workbook.xml", content: workbookXml },
    { name: "xl/_rels/workbook.xml.rels", content: workbookRels },
    { name: "xl/styles.xml", content: stylesXml },
    ...sheets.map((s, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      content: buildWorksheetXml(s.rows, s.widths),
    })),
  ];

  return {
    buffer: createZipBuffer(entries),
    sheet_names: sheets.map((s) => s.name),
    ticket_rows: tickets.length,
    sku_rows: skus.length,
  };
}
