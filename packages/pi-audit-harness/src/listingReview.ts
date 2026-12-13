import { createHash } from "node:crypto";
import { composition } from "./localChecks.js";

// Screening only. A seller's title and bullets are never independent lab evidence.
export interface Listing { product_id: string; title: string; lines: string[] }
export const scopeVersion = "listing-1";
export type Scope = "CATEGORY" | "VARIANT" | "PART" | "QUALIFIER";
const category = /\b(?:duvet|pillowcases?|pillow|bedspread|bed sheets?|mattress|curtains?|rugs?|sofa|blanket|bath towels?)\b/i;
const part = /\b(?:shell|outer|lining|liner|interlining|trim|filling|padding|fill|panel|sleeves|body|waistband|ribbing|cuffs?|collar|contrast|exclusive of decoration|set|sets|outfit|two[- ]piece|upper|lower)\b/i;
const variant = /\b(?:heather\w*|ash|marled|melange|colou?rs?|varies|variants?|depending on|solid[s]?|printed|grey|gray|black|white|navy|blue|red|green|yellow|pink|orange|purple|beige|brown)\b/i;
const qualifier = /\b(?:not|except|excluding|excludes|exclusive|only|at least|up to|about|approx\w*|less than|more than|non(?=[ -]?(?:cotton|silk|wool|linen)\b)|without)\b|[<>~±]|\d\s*%?\s*[-–]\s*\d+(?:\.\d+)?\s*%/i;
export function scopeOf(text: string): Scope | undefined {
  // A negation inside a care instruction does not negate the composition.
  text = text.replace(/\bdo not (?:bleach|wash|dry clean|iron|tumble dry|wring|soak)\b/gi, "");
  if (category.test(text)) return "CATEGORY";
  if (part.test(text)) return "PART";
  if (variant.test(text)) return "VARIANT";
  if (qualifier.test(text)) return "QUALIFIER";
}

export const guidance = {
  CATEGORY: "疑似家居或其他品类，请先核对类目，再选择适用规则。",
  VARIANT: "含色款或变体条件，请核对当前 SKU 与卖点是否对应同一款。",
  PART: "含部位或套装信息，请分开核对面料、里料和不同单件。",
  QUALIFIER: "含例外、范围或否定条件，请核对完整限定语。",
  CLAIM: "标题缺少唯一、明确的纯纤维声明，请提供申报成分。",
  MISSING: "没有可核验的完整比例，请补齐同款标签或报告。",
  DIFFERENCE: "成分比例出现差异，请调取同款实物标签和检测报告。",
  MATCH: "可核验的文案比例相符，仍需核对独立材料。",
} as const;

export function validListing(v: unknown): v is Listing {
  if (!v || typeof v !== "object") return false;
  const x = v as Partial<Listing>;
  return typeof x.product_id === "string" && /^[\p{L}\p{N}_.-]{1,100}$/u.test(x.product_id) &&
    typeof x.title === "string" && x.title.trim().length > 0 && x.title.length <= 2000 &&
    Array.isArray(x.lines) && x.lines.length <= 64 &&
    x.lines.every(s=>typeof s==="string" && s.length <= 6000 && !/[\r\n]/.test(s));
}

export function reviewListing({product_id, title, lines}: Listing) {
  const claims = [...title.matchAll(/\b100\s*%\s*(cotton|silk|wool|linen)\b/gi)];
  const fiber = claims.length===1 && title.split("%").length===2 ? claims[0][1].toLowerCase() : null;
  const evidence = lines.map((quote,i)=>{
    const values = composition(quote);
    const percent = quote.split("%").length-1;
    const amounts = [...values.values()];
    const complete = percent>0 && values.size===percent &&
      amounts.every(n=>n>0 && n<=100) && Math.abs(amounts.reduce((a,b)=>a+b,0)-100)<1e-6;
    const scope = scopeOf(quote);
    return {line:i+1,quote,scope,values:Object.fromEntries(values),complete,
      difference:complete && !!fiber && values.get(fiber)!==100};
  });
  const complete = evidence.filter(e=>e.complete);
  const titleScope = scopeOf(title);
  const scope = evidence.find(e=>e.scope)?.scope;
  // A general title can still describe a colour; an unqualified line is not
  // automatically evidence about another colour. Route bounded claims to review.
  const condition = titleScope === "VARIANT" ? scope : titleScope ?? scope;
  const reason: keyof typeof guidance = category.test(title) ? "CATEGORY" :
    !fiber ? "CLAIM" : condition ?? (!complete.length ? "MISSING" :
    complete.some(e=>e.difference) ? "DIFFERENCE" :
    evidence.some(e=>!e.complete && /%|\b(?:cotton|linen|silk|wool|polyester|spandex)\b/i.test(e.quote))
      ? "MISSING" : "MATCH");
  const fingerprint = createHash("sha256").update(JSON.stringify([scopeVersion,product_id,title,lines])).digest("hex");
  return { product_id,title,fiber,reason,action:guidance[reason],evidence,
    numeric_difference:complete.some(e=>e.difference),fingerprint,version:scopeVersion };
}
