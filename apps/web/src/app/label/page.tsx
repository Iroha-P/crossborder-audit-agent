"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import s from "./page.module.css";

const base = (process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000").replace(/\/+$/, "");
const fibers = {cotton:"棉",silk:"真丝",wool:"羊毛",linen:"亚麻"};
const titles = {PASS:"成分一致", REJECT:"成分冲突", UNCERTAIN:"转人工复核"};
type Result = { verdict:keyof typeof titles; reason:string; width:number; height:number;
  context:{quote:string}[]; anchors:{quote:string; confidence:number; bbox:number[]}[] };

export default function LabelPage(){
  const [fiber,setFiber] = useState("cotton");
  const [file,setFile] = useState<File>();
  const [src,setSrc] = useState("/label-demo.png");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [result,setResult] = useState<Result>();
  const [active,setActive] = useState(0);
  useEffect(()=>{
    if (!file) { setSrc("/label-demo.png"); return; }
    const url=URL.createObjectURL(file);
    setSrc(url);
    return ()=>URL.revokeObjectURL(url);
  },[file]);
  const clear=()=>{setResult(undefined);setError("");setActive(0);};
  async function run(){
    clear();
    setBusy(true);
    try {
      const body=file ?? await (await fetch("/label-demo.png")).blob();
      const res=await fetch(base+"/api/v1/audit/label?fiber="+fiber,{
        method:"POST",body,signal:AbortSignal.timeout(20000),redirect:"error"});
      if(!res.ok) {
        setError([400,413,422].includes(res.status) ? "请检查图片格式、大小和分辨率。" : "OCR 暂不可用，请转人工复核。");
        return;
      }
      setResult(await res.json());
    } catch { setError("连接失败，请检查核验服务并转人工复核。"); }
    finally { setBusy(false); }
  }
  return <main className={s.page}>
    <div className={s.bar}><Link href="/">← 智审跨境工作台</Link><span>APPAREL　/　B001　v2.0</span></div>
    <h1>单张英文标签核验</h1>
    <p>对照单一纤维申报，核查成分比例。结果仅适用于本张标签，不代表整案结论。</p>
    <div className={s.grid}>
      <section>
        <div className={s.bar}><strong>{file?"上传的标签":"合成示例 · 洗护标签"}</strong><span>{result ? result.width+" × "+result.height : "PNG / JPEG"}</span></div>
        <div className={s.preview}>
          <img src={src} alt="正在核验的标签原图" />
          {result?.anchors.map(({bbox:[x,y,r,b]},i)=><button key={i} className={s.box} aria-label={"证据 "+(i+1)}
            aria-pressed={i===active} onClick={()=>setActive(i)}
            style={{left:x*100+"%",top:y*100+"%",width:(r-x)*100+"%",height:(b-y)*100+"%"}}/>)}
        </div>
        <label>更换图片<input disabled={busy} type="file" accept="image/png,image/jpeg" onChange={event=>{
          clear();
          const f=event.target.files?.[0];
          if(f && (f.size>4194304 || !["image/jpeg","image/png"].includes(f.type))){
            setFile(undefined);event.target.value="";setError("仅支持 4 MiB 以内的 PNG 或 JPEG，已恢复示例。");return;
          }
          setFile(f);
        }}/></label>
        <p>请仅上传获授权的英文标签。上限 4 MiB、800 万像素，最长边 5000 像素。</p>
      </section>
      <section>
        <label>商家申报<select disabled={busy} value={fiber} onChange={e=>{clear();setFiber(e.target.value);}}>
          {Object.entries(fibers).map(([k,v])=><option key={k} value={k}>100% {v} · {k.toUpperCase()}</option>)}
        </select></label>
        <button className={s.run} disabled={busy} onClick={run}>{busy?"正在读取图片…":"提取文字并核验"}</button>
        <div aria-live="polite">
          {error && <p role="alert">{error}</p>}
          {result ? <>
            <h2 style={{color:result.verdict==="PASS"?"var(--accent)":"#ffbd79"}}>{titles[result.verdict]} · {result.verdict}</h2>
            <p>{result.reason}</p>
            {result.context.length>0 && <p>标签上下文　{result.context.map(x=>x.quote).join(" · ")}</p>}
            {result.anchors.map((a,i)=><button key={i} className={s.quote} aria-pressed={active===i} onClick={()=>setActive(i)}>
              <strong>{a.quote}</strong><br/>第 1 页 · 识别置信度 {(a.confidence*100).toFixed(1)}%
            </button>)}
          </> : <p>核验后选择原文，可在左图定位百分比所在行。缺少比例或文字不清时，请人工复核。</p>}
        </div>
      </section>
    </div>
    <p>像素识别 · Tesseract 英文 OCR　 /　确定性规则与结案检查　 /　不调用大模型</p>
  </main>;
}
