"use client";
import {useEffect,useState} from "react";
import {patternTypes,type VisualPattern} from "@/lib/visual-plan-rules";
import {studioFetch} from "./live-store";
import {TemplateGallery,TemplateProjectPicker} from "./saved-references";
import type {SavedReference} from "@/lib/saved-reference-rules";
import {ListingImport} from "./listing-import";
import {Button} from "./ui/button";
import {ChevronRight} from "@/components/icons/concept-icons";
const labels={scene_pattern:"场景经验",selling_point_pattern:"卖点表达",prop_pool:"配饰与陈列",slot_sequence:"图位顺序",case:"优秀案例"};
const fieldLabels:Record<string,string>={
 roomType:"空间类型",composition:"构图",expression:"表现手法",layout:"版式",placement_rule:"摆放规则",
 decomposition:"拆解说明",displayItems:"陈列物品",scenes:"适用场景",needs_post:"需要后期",overlay:"后期说明",capabilityGuard:"适用条件",detachedShelf:"拆装展示",
 space:"适用空间",scene:"场景描述",display:"陈列摆放",props:"推荐道具",camera:"机位构图",
 light:"光线氛围",palette:"色彩基调",sellingExpression:"卖点表达",reusable:"可复用方式",
 summary:"核心摘要",description:"详细说明",note:"备注",reason:"策划原因",slots:"图位结构",
};
function formatValue(value:unknown):string{
 if(typeof value==="string")return value;
 if(typeof value==="boolean")return value?"是":"否";
 if(typeof value==="number")return String(value);
 if(Array.isArray(value))return value.map(item=>typeof item==="string"?item:typeof item==="object"&&item?Object.values(item as Record<string,unknown>).filter(v=>typeof v==="string").slice(0,2).join(" · "):"").filter(Boolean).join("、");
 return "";
}
function ExperienceContent({content}:{content:unknown}){
 const record=content&&typeof content==="object"&&!Array.isArray(content)?content as Record<string,unknown>:null;
 const breakdown=record?.decomposition;
 const data=breakdown&&typeof breakdown==="object"&&!Array.isArray(breakdown)?{...breakdown,...record}:record;
 const rows=data?Object.entries(fieldLabels).map(([key,label])=>({key,label,text:formatValue(data[key])})).filter(row=>row.text):[];
 return <div className="mt-3 space-y-2 text-xs leading-6">
  {rows.length>0?<dl className="space-y-1.5">{rows.map(row=><div key={row.key} className="grid grid-cols-[72px_minmax(0,1fr)] gap-2"><dt className="text-[var(--p-subtle)]">{row.label}</dt><dd className="break-words text-[var(--foreground)]">{row.text}</dd></div>)}</dl>:<p className="p-subtle">暂无结构化摘要，可展开下方原始记录查看。</p>}
  <details className="pt-1"><summary className="cursor-pointer text-[var(--p-subtle)]">查看原始记录</summary><pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-control)] bg-[var(--muted)] p-2.5 text-xs leading-5">{JSON.stringify(content,null,2)}</pre></details>
 </div>;
}
export function PatternLibrary(){
 const [tab,setTab]=useState("images"),[selectedTemplate,setSelectedTemplate]=useState<SavedReference|null>(null);
 const [entries,setEntries]=useState<VisualPattern[]>([]),[error,setError]=useState(""),[type,setType]=useState<(typeof patternTypes)[number]>("scene_pattern"),[query,setQuery]=useState(""),[limit,setLimit]=useState(24);
 useEffect(()=>{let active=true;void studioFetch<VisualPattern[]>("/api/studio/library").then(rows=>{if(active)setEntries(rows);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[]);
 const keyword=query.trim().toLowerCase();
 const filtered=entries.filter(e=>{
  if(e.type!==type)return false;
  if(!keyword)return true;
  return `${e.name} ${e.categories.join(" ")} ${JSON.stringify(e.content??"")}`.toLowerCase().includes(keyword);
 });
 const shown=filtered.slice(0,limit);
 return <main className="p-pattern-library"><div className="p-pattern-heading"><p className="p-subtle">收藏画面 · 复用灵感</p><h1 className="text-[length:var(--text-xl)] font-medium">模板库</h1><p className="p-subtle">保存好图与提示词，下次为类似产品继续使用。</p></div><div className="ws-template-tabs" role="tablist" aria-label="模板库内容"><Button role="tab" aria-selected={tab==="images"} variant={tab==="images"?"secondary":"ghost"} onClick={()=>setTab("images")}>图片模板</Button><Button role="tab" aria-selected={tab==="experience"} variant={tab==="experience"?"secondary":"ghost"} onClick={()=>setTab("experience")}>品类经验</Button></div>{tab==="images"?<TemplateGallery onUse={setSelectedTemplate}/>:<><ListingImport entries={entries} onImported={entry=>setEntries(rows=>[entry,...rows.filter(row=>row.id!==entry.id)])} onChange={async()=>{setEntries(await studioFetch<VisualPattern[]>("/api/studio/library"));setError("");}}/><div className="flex flex-wrap items-center justify-between gap-3"><div className="flex flex-wrap gap-2">{patternTypes.map(t=><Button key={t} variant={t===type?"secondary":"ghost"} onClick={()=>{setType(t);setLimit(24);}}>{labels[t]} · {entries.filter(e=>e.type===t).length}</Button>)}</div><input className="p-sku-search" aria-label="搜索品类经验" placeholder="搜索品类、场景或关键词…" value={query} onChange={e=>{setQuery(e.target.value);setLimit(24);}}/></div>{error&&<p role="alert">{error}</p>}<div className="grid gap-4 md:grid-cols-2">{shown.map(e=><article key={e.id} className="p-pattern-card"><p className="p-subtle">{e.categories.join(" / ")} · {e.source}</p><h2 className="my-2 font-medium">{e.name}</h2>{e.status!=="ready"&&<p className="p-subtle">{e.status==="pending_images"?"原图待上传，暂不参与检索":"待人工确认"}</p>}<details><summary><ChevronRight size="sm" aria-hidden="true"/>查看内容</summary><ExperienceContent content={e.content}/></details></article>)}</div>{!filtered.length&&!error&&<p className="p-subtle">没有匹配的品类经验，试试换个关键词。</p>}{filtered.length>shown.length&&<div className="mt-4 flex justify-center"><Button variant="outline" onClick={()=>setLimit(n=>n+24)}>加载更多（剩余 {filtered.length-shown.length} 条）</Button></div>}</>}{selectedTemplate&&<TemplateProjectPicker template={selectedTemplate} onClose={()=>setSelectedTemplate(null)}/>}</main>;
}
