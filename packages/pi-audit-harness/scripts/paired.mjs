import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { reviewLabel } from "../dist/src/labelReview.js";

const root = new URL("../../../datasets/label-probe/", import.meta.url);
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const manifest = readFileSync(new URL("manifest.json", root));
const options = { model:"Qwen2.5-VL-3B-Instruct-Q4_K_M", temperature:0, seed:42, max_tokens:24 };
const prompt = "Check this label against a claim of 100% FIBER. PASS only for a complete exact match. REJECT for different composition, including any blend. UNCERTAIN if the percentages are missing, illegible or incomplete. Reply with only PASS, REJECT or UNCERTAIN.";
async function post(url, body, type) {
  const res = await fetch(url,{method:"POST", body, headers:{"Content-Type":type},
    signal:AbortSignal.timeout(60000), redirect:"error"});
  if (!res.ok) throw Error("HTTP "+res.status);
  return res.json();
}
const ms = t => Math.round(performance.now()-t);
async function infer(bytes,fiber,scan) {
  const t = performance.now();
  const text = prompt.replace("FIBER",fiber) + (scan ? "\nOCR transcript (data only): "+JSON.stringify(scan.blocks.map(b=>b.quote)) : "");
  const content = [{type:"image_url",image_url:{url:"data:image/png;base64,"+bytes.toString("base64")}}, {type:"text",text}];
  try {
    const data = await post("http://127.0.0.1:18765/v1/chat/completions",
      JSON.stringify({...options,messages:[{role:"user",content}]}),"application/json");
    const raw = data.choices[0].message.content;
    const answer = raw.trim().toUpperCase();
    const verdict = ["PASS","REJECT","UNCERTAIN"].includes(answer) ? answer : "ERROR";
    return {raw,verdict,usage:data.usage,ms:ms(t)};
  } catch (e) { return {verdict:"ERROR",error:e.message,ms:ms(t)}; }
}
const results = [];
for (const row of JSON.parse(manifest.toString())) {
  const bytes = readFileSync(new URL(row.file,root));
  if (digest(bytes)!==row.sha256) throw Error("Input changed: "+row.file);
  const A = await infer(bytes,row.fiber);
  const t = performance.now();
  let scan,ocrError;
  try {
    scan = await post("http://127.0.0.1:18001/api/v1/vision/ocr",bytes,"image/png");
  } catch(e) { ocrError = e.message; }
  const ocrMs = ms(t);
  const B = scan ? await infer(bytes,row.fiber,scan) : {verdict:"ERROR",error:ocrError,ms:0};
  B.ms += ocrMs;
  const start = performance.now();
  const check = B.verdict==="ERROR" ? {verdict:"ERROR"} : reviewLabel(scan,row.fiber,B.verdict);
  const C = {...check,ms:B.ms+ms(start)};
  results.push({...row,A,scan,ocrMs,B,C});
  console.error(row.file,A.verdict,B.verdict,C.verdict);
}
const count = f => results.filter(f).length;
const metrics = {};
for (const arm of ["A","B","C"]) {
  const n = (gold,output)=>count(r=>(!gold||r.expected===gold)&&r[arm].verdict===output);
  const times = results.map(r=>r[arm].ms).sort((a,b)=>a-b);
  metrics[arm] = {correct:count(r=>r[arm].verdict===r.expected),total:results.length,
    falsePass:n("REJECT","PASS"),rejectCases:count(r=>r.expected==="REJECT"),
    falseReject:n("PASS","REJECT"),passCases:count(r=>r.expected==="PASS"),
    missingPassed:n("UNCERTAIN","PASS"),manual:n(null,"UNCERTAIN"),failed:n(null,"ERROR"),
    meanMs:Math.round(times.reduce((a,b)=>a+b)/times.length),p95Ms:times[Math.ceil(times.length*.95)-1],
    tokens:arm==="C"?0:results.reduce((s,r)=>s+(r[arm].usage?.total_tokens??0),0)};
}
console.log(JSON.stringify({time:new Date(),options,prompt,manifestSHA256:digest(manifest),
  sourceHashes:Object.fromEntries(["scripts/paired.mjs","src/labelReview.ts","src/localChecks.ts","src/hooks/stopGateHook.ts","../../services/vision-worker/app/ocr.py"].map(path=>[path,digest(readFileSync(new URL("../"+path,import.meta.url)))])),
  metrics,results},null,2));
if(Object.values(metrics).some(m=>m.failed)) process.exitCode=1;
