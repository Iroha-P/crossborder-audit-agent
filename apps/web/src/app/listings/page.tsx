"use client";

import Link from "next/link";
import { useState } from "react";
import s from "./page.module.css";

const base=(process.env.NEXT_PUBLIC_API_BASE_URL||"http://localhost:8000").replace(/\/+$/,"");
const names={DIFFERENCE:"比例差异",VARIANT:"核对色款",PART:"核对部位",CATEGORY:"核对品类",QUALIFIER:"限定条件",CLAIM:"缺少申报",MISSING:"证据不足",MATCH:"文案相符"};
type Listing={product_id:string;title:string;lines:string[]};
type Evidence={line:number;quote:string;scope?:keyof typeof names;complete:boolean;difference:boolean;values:Record<string,number>};
type Result={product_id:string;title:string;reason:keyof typeof names;action:string;numeric_difference:boolean;
  fingerprint:string;version:string;evidence:Evidence[]};
type Note={decision:string;reason:string};
const examples:Listing[]=[
  {product_id:"TEE-NAVY",title:"100% Cotton Navy T-Shirt",lines:["100% Cotton","Ash 99% Cotton, 1% Polyester"]},
  {product_id:"COAT-01",title:"100% Wool Jacket",lines:["Shell 100% Wool","Lining 100% Polyester"]},
  {product_id:"SOCK-02",title:"100% Cotton Socks",lines:["92% Cotton / 5% Polyester / 3% Spandex"]},
  {product_id:"TEE-02",title:"100% Cotton T-shirt",lines:["Cotton","Machine wash cold"]},
  {product_id:"SILK-03",title:"100% Silk Shirt",lines:["100% Silk","Do not bleach"]},
];
const decisions=["待补件","排除误报","转人工核查","已核对相符"];
function saveFile(data:object){
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
  const a=document.createElement("a");
  a.href=url;a.download="listing-review-"+Date.now()+".json";a.click();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
}

export default function Listings(){
  const [input,setInput]=useState(examples[0]);
  const [rows,setRows]=useState<Result[]>([]);
  const [notes,setNotes]=useState<Record<string,Note>>({});
  const [filter,setFilter]=useState("全部");
  const [selection,setSelection]=useState("");
  const [error,setError]=useState("");
  const [pending,setPending]=useState(false);
  const [source,setSource]=useState("");
  const [draft,setDraft]=useState<Note>({decision:"待补件",reason:""});
  const visible=rows.filter(r=>filter==="全部"||(filter==="有数字差异"&&r.numeric_difference)||
    (filter==="未处理"&&!notes[r.fingerprint])||filter===r.reason);
  const active=visible.find(r=>r.fingerprint===selection)??visible[0];
  const done=rows.filter(r=>notes[r.fingerprint]).length;
  function reset(){setSelection("");setDraft({decision:"待补件",reason:""});}
  async function run(items:Listing[],label:string,prior:Record<string,Note>={}){
    setError("");setPending(true);
    try {
      const body=JSON.stringify(items);
      if(!Array.isArray(items)||items.length<1||items.length>500||new Blob([body]).size>1048576)
        throw Error("每批 1 至 500 条，商品文本合计不超过 1 MiB。");
      const res=await fetch(base+"/api/v1/audit/listings",{method:"POST",body,headers:{"Content-Type":"application/json"},
        signal:AbortSignal.timeout(20000),redirect:"error",cache:"no-store"});
      if(!res.ok)throw Error("请检查编号是否重复、标题是否为空、每条卖点是否为单行文字。");
      const data:{items:Result[]}=await res.json();
      const restored:Record<string,Note>={};
      for(const row of data.items){
        const n=prior?.[row.fingerprint];
        if(n && decisions.includes(n.decision) && typeof n.reason==="string" && n.reason.trim() && n.reason.length<=500)
          restored[row.fingerprint]=n;
      }
      setRows(data.items);setSource(label);setFilter("全部");setNotes(restored);reset();
    }catch(e){setError(e instanceof TypeError?"审核服务无法连接，请检查网络或服务状态。":String(e));}
    finally{setPending(false);}
  }
  async function loadFile(file:File){
    try{
      if(file.size>10*1024*1024)throw Error();
      const data=JSON.parse(await file.text());
      const values=Array.isArray(data)?data:data.items;
      if(!Array.isArray(values))throw Error();
      await run(values.map(({product_id,title,lines})=>({product_id,title,lines})),"本地导入",data.notes);
    }catch{setError("无法读取，请使用不超过 10 MiB 的 JSON 数组或已导出的复核记录。");}
  }
  function exportRows(){
    saveFile({exported_at:new Date().toISOString(),source,
      items:rows.map(r=>({product_id:r.product_id,title:r.title,lines:r.evidence.map(e=>e.quote)})),
      results:rows,notes});
  }
  return <main className={s.page}>
    <header><Link href="/">← 返回取证工作台</Link><Link href="/label">单张标签核验 ↗</Link></header>
    <h1>商品成分预审</h1>
    <p>核对英文标题和卖点。先区分色款、部位和套装，再检查成分数字。预审不会自动处罚或放行商品。</p>
    <section>
      <div className={s.inputs}>
        <label>商品编号<input value={input.product_id} onChange={e=>setInput({...input,product_id:e.target.value})}/></label>
        <label>标题<input value={input.title} onChange={e=>setInput({...input,title:e.target.value})}/></label>
        <label>卖点 · 每行一条<textarea rows={3} value={input.lines.join("\n")} onChange={e=>setInput({...input,lines:e.target.value.split("\n")})}/></label>
      </div>
      <div className={s.actions}>
        <button disabled={pending} className={s.primary} onClick={()=>run([input],"输入核验")}>核验当前商品</button>
        <button disabled={pending} onClick={()=>run(examples,"合成示例")}>试跑 5 个示例</button>
        <label>导入 JSON <input type="file" accept=".json" disabled={pending} onChange={e=>{
          const f=e.target.files?.[0];if(f)void loadFile(f);e.target.value="";
        }}/></label>
        <button disabled={!rows.length||pending} onClick={exportRows}>导出本批记录</button>
      </div>
      <p>支持标题声明 100% 棉、丝、羊毛或亚麻。每批最多 500 条。仅提交至配置的审核服务。切换批次或刷新前请导出，文件含商品原文。</p>
      <details><summary>查看导入格式及处理方式</summary>
        <pre>{JSON.stringify(examples.slice(0,1),null,2)}</pre>
        <p>编号不得重复。重新导入导出文件时会重新计算，只有原文、编号和规则版本均相同才恢复处理意见。请勿导入个人信息。</p>
      </details>
      <div role="status">{pending?"正在核验…":error}</div>
    </section>
    {rows.length>0 && <>
      <div className={s.summary}>
        <strong>{source}　{rows.length} 件　·　{rows.filter(x=>x.numeric_difference).length} 件数字有差异　·　已处理 {done} 件</strong>
        <select aria-label="筛选队列" value={filter} onChange={e=>{setFilter(e.target.value);reset();}}>
          {["全部","有数字差异","未处理"].map(v=><option key={v}>{v}</option>)}
          {Object.entries(names).map(([k,v])=><option key={k} value={k}>{v} ({rows.filter(r=>r.reason===k).length})</option>)}
        </select>
      </div>
      {!active?<p>此筛选条件下没有待查看的记录。</p>:<div className={s.columns}>
        <section className={s.queue}>
          {visible.map(r=><button key={r.fingerprint} aria-pressed={active===r} onClick={()=>{
            reset();setSelection(r.fingerprint);
          }}>{r.product_id}　{names[r.reason]} {r.numeric_difference?" · 有差异":""}<small>{notes[r.fingerprint]?.decision??"未处理"}</small></button>)}
        </section>
        <section>
          <h2>{names[active.reason]}　·　{active.product_id}</h2>
          <p className={s.alert}>{active.action}</p>
          <strong>{active.title}</strong>
          {active.evidence.map(e=><div key={e.line} className={s.line}>
            <small>卖点 {e.line}　{e.scope?names[e.scope]:""}　{e.complete?(e.difference?"数字有差异":"已解析比例"):"无完整比例"}</small>
            <div>{e.quote}</div>
            <b>{Object.entries(e.values).map(([k,v])=>v+"% "+k).join(" · ")}</b>
          </div>)}
          {notes[active.fingerprint]&&<p>已记入本批　{notes[active.fingerprint].decision} · {notes[active.fingerprint].reason}</p>}
          <div className={s.actions}>
            <select aria-label="处理方式" value={draft.decision} onChange={e=>setDraft({...draft,decision:e.target.value})}>
              {decisions.map(v=><option key={v}>{v}</option>)}
            </select>
            <input maxLength={500} aria-label="处理依据" placeholder="填写复核依据或需补材料" value={draft.reason} onChange={e=>setDraft({...draft,reason:e.target.value})}/>
            <button disabled={!draft.reason.trim()||pending} className={s.primary} onClick={()=>{
              setNotes({...notes,[active.fingerprint]:draft});setDraft({decision:"待补件",reason:""});
            }}>记录处理意见</button>
          </div>
          <small>本批暂存 · {active.version} · {active.fingerprint.slice(0,12)}</small>
        </section>
      </div>}
    </>}
  </main>;
}
