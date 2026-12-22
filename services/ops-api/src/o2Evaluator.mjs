// Deterministic live 4-rule O2 evaluator (R010, R014, R041, R048 @ 3.0)
// Mirrors benchmarks/o2/evaluate.py semantics without touching reference answers.

export const SUPPORTED_O2_RULES = new Set(["R010", "R014", "R041", "R048"]);

class MissingEvidenceError extends Error {
  constructor(message) {
    super(message);
    this.name = "MissingEvidenceError";
  }
}

export function normText(s) {
  if (typeof s !== "string") return "";
  return s
    .normalize("NFKC")
    .replace(/：/g, ":")
    .replace(/\s+/g, " ")
    .trim();
}

export function normModel(s) {
  return normText(s).toUpperCase().replace(/[\s-]/g, "");
}

export function validBatchNumber(s) {
  if (!/^[0-9]{8}-[0-9]{3}$/.test(s)) return false;
  const year = Number(s.slice(0, 4));
  const month = Number(s.slice(4, 6));
  const day = Number(s.slice(6, 8));
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

// Returns scaled integer in micro-grams (1 mg = 1000 ug, 1 g = 1_000_000 ug, 1 kg = 1_000_000_000 ug)
// so exact 1% boundary checks (e.g. 1 kg vs 990 g / 989 g) have zero floating-point drift.
export function parseMicroGrams(s) {
  const m = normText(s).match(/^([+-]?[0-9]+(?:\.[0-9]+)?)\s*(kg|g|mg)$/i);
  if (!m) throw new MissingEvidenceError("unreadable weight");
  const numStr = m[1];
  const unit = m[2].toLowerCase();
  const sign = numStr.startsWith("-") ? -1n : 1n;
  const unsigned = numStr.replace(/^[+-]/, "");
  const [intPart, fracPart = ""] = unsigned.split(".");
  const scale = unit === "kg" ? 9 : unit === "g" ? 6 : 3;
  const padded = (fracPart + "0".repeat(scale)).slice(0, scale);
  const extra = fracPart.slice(scale);
  if (extra && /[1-9]/.test(extra)) {
    // retain precision if sub-microgram digits exist by rejecting malformed ultra-precision
    throw new MissingEvidenceError("weight precision exceeds supported scale");
  }
  const value = BigInt(intPart) * (10n ** BigInt(scale)) + BigInt(padded || "0");
  return sign * value;
}

export function checkWeightWithinOnePercent(aUg, bUg) {
  if (aUg <= 0n || bUg <= 0n) return false;
  const diff = aUg >= bUg ? aUg - bUg : bUg - aUg;
  const maxVal = aUg >= bUg ? aUg : bUg;
  return diff * 100n <= maxVal;
}

function parseIsoDateDays(iso) {
  if (typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(iso.trim())) {
    throw new MissingEvidenceError(`invalid date: ${iso}`);
  }
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new MissingEvidenceError(`invalid calendar date: ${iso}`);
  }
  return Math.floor(dt.getTime() / 86400000);
}

export function effectiveConfidence(line) {
  const base = Number(line?.confidence ?? 0);
  const zoom = Number(line?.zoomConfidence ?? 0);
  return Math.max(Number.isFinite(base) ? base : 0, Number.isFinite(zoom) ? zoom : 0);
}

export function buildO2ScanLines(unit, ocrByPath) {
  const metadata = unit?.metadata;
  if (!metadata || typeof metadata !== "object") {
    throw new TypeError("Invalid unit metadata");
  }
  const context = metadata.material_context && typeof metadata.material_context === "object"
    ? metadata.material_context
    : {};
  const lines = [];
  for (const m of unit.materials || []) {
    const ctx = context[m.material_id] || {};
    const skus = new Set([m.sku_id, ctx.sku_id].filter(Boolean));
    const allMatched = [m, ctx].every((item) => (item.binding ?? "MATCHED") === "MATCHED");
    const matched = skus.size === 1 && allMatched;
    const rawLines = ocrByPath[m.relative_path];
    if (!Array.isArray(rawLines)) {
      throw new MissingEvidenceError(`missing OCR lines for ${m.relative_path}`);
    }
    for (const line of rawLines) {
      lines.push({
        ...line,
        material_id: m.material_id,
        relative_path: m.relative_path,
        page_index: m.page_index ?? 1,
        role: m.role,
        face: ctx.face_id ?? m.face ?? null,
        sku_id: matched ? [...skus][0] : null,
        binding: matched || unit.rule_id !== "R041"
          ? (ctx.binding ?? m.binding ?? "MATCHED")
          : "UNVERIFIED",
      });
    }
  }
  return lines;
}

export function evaluateO2UnitLive(unit, ocrByPath) {
  const ruleId = unit.rule_id;
  const ruleVersion = unit.rule_version;
  if (!SUPPORTED_O2_RULES.has(ruleId) || ruleVersion !== "3.0") {
    return {
      key: `o2/${ruleId}@${ruleVersion}`,
      execution_status: "unsupported",
      verdict: null,
      evidence: [],
      reason: "unsupported",
      summary: `规则 o2/${ruleId}@${ruleVersion} 当前未接入现场执行器，保持只读展示，不跳转至其他类目规则。`,
    };
  }

  let lines;
  try {
    lines = buildO2ScanLines(unit, ocrByPath);
  } catch (err) {
    if (err instanceof MissingEvidenceError) {
      return {
        key: `o2/${ruleId}@${ruleVersion}`,
        execution_status: "ok",
        verdict: "ambiguous",
        evidence: [],
        reason: err.message,
        summary: `缺少可读 OCR 证据（${err.message}），按规则转人工复核。`,
      };
    }
    return {
      key: `o2/${ruleId}@${ruleVersion}`,
      execution_status: "error",
      verdict: null,
      evidence: [],
      reason: err?.name || "ExecutionError",
      summary: `执行异常：${err?.message || "unknown error"}`,
    };
  }

  const evidence = [];
  const meta = unit.metadata || {};

  const readField = (fieldName, face = null) => {
    const role = ruleId === "R048" ? "certificate_pages" : "package_photos";
    const hits = lines.filter((line) => {
      if (line.role !== role) return false;
      if (face !== null && line.face !== face) return false;
      const normalized = normText(line.text);
      const colonIdx = normalized.indexOf(":");
      const label = (colonIdx >= 0 ? normalized.slice(0, colonIdx) : normalized).trim();
      return label === fieldName;
    });
    evidence.push(...hits);
    if (hits.length !== 1 || effectiveConfidence(hits[0]) < 0.65) {
      throw new MissingEvidenceError(`missing, uncertain or conflicting ${fieldName}`);
    }
    const normalized = normText(hits[0].text);
    const colonIdx = normalized.indexOf(":");
    const value = colonIdx >= 0 ? normalized.slice(colonIdx + 1).trim() : "";
    if (!value) {
      throw new MissingEvidenceError(`unreadable ${fieldName}`);
    }
    return value;
  };

  try {
    let ok = false;
    let detail = "";
    if (ruleId === "R010") {
      const mainModel = readField("主型号");
      const compatModel = readField("兼容型号");
      const declared = meta.declared_model;
      if (!declared || !normModel(declared)) {
        throw new MissingEvidenceError("missing declaration");
      }
      ok = normModel(mainModel) === normModel(declared);
      detail = ok
        ? `主型号（${mainModel}）与申报型号（${declared}）一致（兼容型号：${compatModel}）。`
        : `包装主型号为 ${mainModel}，申报型号 ${declared} 与主型号不一致（兼容型号 ${compatModel} 不得替代主型号）。`;
    } else if (ruleId === "R014") {
      const batchVal = readField("批次号");
      ok = validBatchNumber(batchVal);
      detail = ok
        ? `批次号 ${batchVal} 符合真实公历日期 YYYYMMDD-NNN 格式。`
        : `批次号 ${batchVal} 不符合真实公历日期或 3 位流水号格式。`;
    } else if (ruleId === "R041") {
      const frontRaw = readField("标称重量", "front");
      const backRaw = readField("标称重量", "back");
      const frontEv = evidence[0];
      const backEv = evidence[1];
      const sku = frontEv?.sku_id;
      if (
        !sku ||
        sku !== backEv?.sku_id ||
        !frontEv?.material_id ||
        !backEv?.material_id ||
        frontEv.material_id === backEv.material_id ||
        evidence.some((e) => (e.binding ?? "MATCHED") !== "MATCHED")
      ) {
        throw new MissingEvidenceError("unverified or conflicting product binding");
      }
      const frontUg = parseMicroGrams(frontRaw);
      const backUg = parseMicroGrams(backRaw);
      ok = checkWeightWithinOnePercent(frontUg, backUg);
      detail = ok
        ? `正面标称重量（${frontRaw}）与背面（${backRaw}）换算差值在 1% 以内，归属同一 SKU（${sku}）。`
        : `正面标称重量（${frontRaw}）与背面（${backRaw}）差值超过较大值的 1%。`;
    } else if (ruleId === "R048") {
      const issued = readField("签发日");
      const start = readField("有效起始日");
      const end = readField("有效截止日");
      const reviewDate = unit.review_date;
      const withdrawalDate = meta.withdrawal_date;
      const issuedDays = parseIsoDateDays(issued);
      const startDays = parseIsoDateDays(start);
      const endDays = parseIsoDateDays(end);
      const reviewDays = parseIsoDateDays(reviewDate);
      const withdrawnDays = parseIsoDateDays(withdrawalDate);
      if (withdrawnDays < issuedDays) {
        throw new MissingEvidenceError("withdrawal precedes issue");
      }
      ok = startDays <= reviewDays && reviewDays <= endDays && reviewDays < withdrawnDays;
      detail = ok
        ? `审核基准日 ${reviewDate} 处于有效期 [${start}, ${end}] 内且早于撤回日 ${withdrawalDate}。`
        : `审核基准日 ${reviewDate} 已达或晚于撤回日 ${withdrawalDate}（或超出有效期 [${start}, ${end}]）。`;
    }

    return {
      key: `o2/${ruleId}@${ruleVersion}`,
      execution_status: "ok",
      verdict: ok ? "pass" : "reject",
      evidence,
      reason: "comparison",
      summary: detail,
    };
  } catch (err) {
    if (err instanceof MissingEvidenceError) {
      return {
        key: `o2/${ruleId}@${ruleVersion}`,
        execution_status: "ok",
        verdict: "ambiguous",
        evidence,
        reason: err.message,
        summary: `证据不足、模糊或归属未确认（${err.message}），转人工复核，禁止猜测数值。`,
      };
    }
    return {
      key: `o2/${ruleId}@${ruleVersion}`,
      execution_status: "error",
      verdict: null,
      evidence: [],
      reason: err?.name || "ExecutionError",
      summary: `规则执行异常：${err?.message || "unknown error"}`,
    };
  }
}
