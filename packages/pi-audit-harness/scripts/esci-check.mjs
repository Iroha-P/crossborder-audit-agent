// Offline text cross-check only. Never map ESCI search labels to compliance verdicts.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { composition } from "../dist/src/localChecks.js";

const [, , input, output] = process.argv;
const { source, file_sha256, counts, items } = JSON.parse(readFileSync(input,"utf8"));
const checks = items.map(({product_id, title, fiber, lines})=>{
  const facts = lines.map(text=>({text, parsed:Object.fromEntries(composition(text))}));
  const complete = facts.filter(({text,parsed})=>{
    const components = Object.values(parsed);
    return components.length === text.split("%").length-1 &&
      components.every(n=>n>0 && n<=100) &&
      Math.abs(components.reduce((acc,n)=>acc+n,0)-100)<1e-6;
  });
  const checks = complete.map(({parsed})=>parsed[fiber]===100);
  const status = !checks.length ? "no_complete_line" :
    checks.every(Boolean) ? "numeric_match" : "review_difference";
  return { product_id, title, fiber, facts, status };
});
const report = {source, file_sha256, counts, parser_sha256:createHash("sha256")
 .update(readFileSync(new URL("../src/localChecks.ts",import.meta.url))).digest("hex"),
 unique_percent_texts:new Set(items.map(i=>i.lines.join("\n"))).size,
 results:Object.fromEntries(["numeric_match","review_difference","no_complete_line"]
 .map(key=>[key,checks.filter(r=>r.status===key).length]))};
console.log(JSON.stringify(report,null,2));
writeFileSync(output,JSON.stringify({report,checks},null,2)+"\n");
