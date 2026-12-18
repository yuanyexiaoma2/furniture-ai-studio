/* eslint-disable @next/next/no-img-element -- 图片从当前项目的鉴权接口读取 */
"use client";
import {useState,useEffect,useRef} from "react";
import {toast} from "sonner";
import {useLiveStore,studioFetch} from "./live-store";
import {usePreviewStore} from "./store";
import {useStudioAccess} from "./studio-access";
import {Dialog,DialogContent,DialogTitle,DialogDescription} from "./ui/dialog";
import {Button} from "./ui/button";
import {ArtworkEditor} from "./artwork-editor";
import {ProductionExtras} from "./production-extras";
import {versions,versionName,orderedShots,chooseImages,exportModes,filePart,type Mode,type Layer,type Shot,type Job} from "@/lib/delivery";
import {Download} from "@/components/icons/concept-icons";
import type {StudioSnapshot} from "@/lib/studio-main";

type Tab="整套预览"|"图文排版"|"拆分与分类"|"整套模板"|"导出图包";
const photo=(id:string)=>"/api/assets/"+id;
function versionBadge(job:Job){
 if(job.input.postKind==="typeset")return {label:"排版成品",tone:"typeset"};
 if(job.input.postKind==="import")return {label:"外部成品",tone:"import"};
 if(job.input.appearanceChange)return {label:"换色版",tone:"edit"};
 if(job.input.sourceAssetId)return {label:"修改版",tone:"edit"};
 return {label:"无字原图",tone:"base"};
}
export const productionError=(e:unknown)=>toast.error(e instanceof Error?e.message:"操作失败，请重试");
export function RealExport({open,onOpenChange,review=false}:{open:boolean;onOpenChange:(v:boolean)=>void;review?:boolean}){
 const s=useLiveStore(v=>v.snapshot),{canWrite,userId}=useStudioAccess();
 return <Dialog open={open} onOpenChange={onOpenChange}>{open&&<DialogContent className="p-portal production-room" data-workspace-flow>
 <DialogTitle>{s?.product.name??"工作台"}</DialogTitle>
 <DialogDescription>整套预览与导出 · 拖动调整交付顺序，双击名称改名。排序仅保存在当前浏览器。</DialogDescription>
 {s?<Room key={userId+s.product.id+s.pack.packId} s={s} writable={canWrite} user={userId} review={review} close={()=>onOpenChange(false)}/>:<p>请先打开一个项目。</p>}
 </DialogContent>}</Dialog>;
}
function Room({s,writable,user,review,close}:{s:StudioSnapshot;writable:boolean;user:string;review:boolean;close:()=>void}){
 const pid=s.product.id,url="/api/studio/"+pid+"/production",storage="production-"+user+"-"+pid+"-"+s.pack.packId;
 const [order,sort]=useState<string[]>(()=>{try{return JSON.parse(localStorage.getItem(storage)??"[]")??[];}catch{return [];}});
 const slots=orderedShots(s.pack.slots,Array.isArray(order)?order:[]);
 const selected=usePreviewStore(v=>v.selected);
 const [tab,go]=useState<Tab>(review?"整套预览":"导出图包"),[picks,check]=useState<string[]>(selected),[focus,setFocus]=useState(""),[choices,choose]=useState<Record<string,string>>({});
 const [drafts,setDrafts]=useState<Record<string,Layer[]>>({});
 const [busy,setBusy]=useState(false),[renaming,rename]=useState(""),[mode,setMode]=useState<Mode>("latest"),[format,formatTo]=useState("png"),[size,resize]=useState("original"),[preview,include]=useState(false);
 const [template,apply]=useState<Layer[][]>(()=>{try{return JSON.parse(sessionStorage.getItem(storage+"-style")??"[]")??[];}catch{return [];}}),[useStyle,style]=useState(false);
 const input=useRef<HTMLInputElement>(null);
 const reload=()=>useLiveStore.getState().load(pid);
 const current=(slot:Shot)=>versions(slot).find(r=>r.id===choices[slot.id])??versions(slot)[0];
 const ready=slots.filter(v=>versions(v).length),slot=ready.find(v=>v.id===focus)??ready[0],active=slot&&current(slot);
 const list=chooseImages(slots,mode,picks),selectedCount=chooseImages(slots,"selected",picks).length;
 function move(from:string,to:number){
  const ids=slots.map(v=>v.id),i=ids.indexOf(from);
  if(i<0||to<0||to>=ids.length)return;
  ids.splice(to,0,...ids.splice(i,1));sort(ids);
  try{localStorage.setItem(storage,JSON.stringify(ids));}catch{toast.error("浏览器未能保存顺序");}
 }
 function toggle(id:string){check(prev=>prev.includes(id)?prev.filter(v=>v!==id):[...prev,id]);}
 async function run(fn:()=>Promise<void>){if(busy)return;setBusy(true);try{await fn();}catch(e){productionError(e);}finally{setBusy(false);}}
 async function post(body:object,endpoint=url){
  return studioFetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
 }
 function saveName(row:Shot,value:string){
  rename("");if(value.trim()&&value.trim()!==row.name)void run(async()=>{await post({action:"rename",slotId:row.id,name:value.trim()});await reload();});
 }
 function save(file:File,layers?:Layer[]){
  return run(async()=>{
   const form=new FormData();form.set("file",file);form.set("assetId",active.id);form.set("kind",layers?"typeset":"import");
   if(layers)form.set("layers",JSON.stringify(layers));
   const result=await studioFetch<{assetId:string;duplicate:boolean}>(url,{method:"POST",body:form});
   await reload();choose(prev=>({...prev,[slot.id]:result.assetId}));setFocus(slot.id);go("整套预览");
   toast.success(result.duplicate?"已定位到相同版本":"新版本已保存，原图与终稿保留");
  });
 }
 async function download(){
  const r=await fetch(url+"?export=1",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mode,format,size,preview,ids:list.map(r=>r.id),order:slots.map(r=>r.id)})});
  if(!r.ok)throw Error((await r.json()).error);
  const link=document.createElement("a");link.href=URL.createObjectURL(await r.blob());link.download=filePart(s.product.sku)+"_"+exportModes[mode]+".zip";link.click();setTimeout(()=>URL.revokeObjectURL(link.href),10000);
 }
 const zoom=!!focus&&!!active&&tab==="整套预览";
 useEffect(()=>{
  if(!zoom)return;
  const ids=ready.map(r=>r.id);
  const key=(e:KeyboardEvent)=>{
   if(e.target instanceof HTMLInputElement||!["ArrowLeft","ArrowRight"].includes(e.key))return;
   e.preventDefault();setFocus(ids[(ids.indexOf(focus)+(e.key==="ArrowRight"?1:-1)+ids.length)%ids.length]);
  };
  window.addEventListener("keydown",key);return ()=>window.removeEventListener("keydown",key);
 },[zoom,ready,focus]);
 const tabs:Tab[]=writable?["整套预览","图文排版","拆分与分类","整套模板","导出图包"]:["整套预览","导出图包"];
 function switchTab(t:Tab){if(t==="整套预览")setFocus("");if(t==="图文排版"&&slot)setFocus(slot.id);style(false);go(t);}
 function card(row:Shot,i:number){
  const v=current(row),all=versions(row),badge=v?versionBadge(v.job):null;
  return <article key={row.id} draggable={!renaming&&!busy} onDragStart={e=>e.dataTransfer.setData("application/x-shot",row.id)} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();move(e.dataTransfer.getData("application/x-shot"),i);}}>
  <button className="prod-photo" disabled={!v} onClick={()=>setFocus(row.id)}>{v?<><img src={photo(v.id)} alt={row.name} loading={i<6?"eager":"lazy"}/><span className="prod-photo-badges">{badge&&<span className={"prod-badge prod-badge-"+badge.tone}>{badge.label}</span>}{row.finalAssetId===v.id&&<span className="prod-badge prod-badge-final">终稿</span>}</span></>:"待出图"}</button>
  <div className="prod-row">{v&&<input type="checkbox" aria-label={"选择"+row.name} checked={picks.includes(v.id)} onChange={()=>toggle(v.id)}/>}
  <small>{String(i+1).padStart(2,"0")}</small>
  {renaming===row.id?<input autoFocus aria-label="图位名称" defaultValue={row.name} maxLength={80} onBlur={e=>saveName(row,e.target.value)} onKeyDown={e=>{if(e.nativeEvent.isComposing)return;if(e.key==="Enter")e.currentTarget.blur();if(e.key==="Escape"){e.preventDefault();e.currentTarget.value=row.name;e.currentTarget.blur();}}}/>:<strong title={row.name} onDoubleClick={()=>writable&&rename(row.id)}>{row.name}</strong>}
  {writable&&<button disabled={busy} onClick={()=>rename(row.id)}>改名</button>}</div>
  <div className="prod-row"><small>{all.length} 版{row.finalAssetId?" · 已定稿":""}</small>
  {v&&writable&&<button onClick={()=>{setFocus(row.id);switchTabForArt();}}>排版</button>}
  <button aria-label="前移" disabled={i===0} onClick={()=>move(row.id,i-1)}>←</button><button aria-label="后移" disabled={i===slots.length-1} onClick={()=>move(row.id,i+1)}>→</button></div>
  {all.length>1&&<div className="prod-strip">{all.map((r,j)=><button key={r.id} aria-pressed={r.id===v.id} onClick={()=>choose({...choices,[row.id]:r.id})}><img src={photo(r.id)} alt="" loading="lazy"/>V{all.length-j} {versionName(r.job)}</button>)}</div>}
  </article>;
 }
 function switchTabForArt(){style(false);go("图文排版");}
 const art=active?.job.input,styleFor=template[slots.indexOf(slot)];
 return <>
 <nav className="prod-row">{tabs.map(t=><Button key={t} size="sm" disabled={busy} variant={tab===t?"default":"ghost"} onClick={()=>switchTab(t)}>{t}</Button>)}</nav>
 <div className="prod-body">
 {tab==="整套预览"&&!zoom&&<>
 <div className="prod-row"><span>{ready.length} / {slots.length} 个图位有图 · 已选 {selectedCount} 张</span>
 <Button size="sm" variant="outline" onClick={()=>check(ready.map(r=>current(r).id))}>全选当前展示</Button>
 <Button size="sm" variant="ghost" onClick={()=>check([])}>清空选择</Button>
 <Button size="sm" disabled={!selectedCount} onClick={()=>{setMode("selected");go("导出图包");}}>导出所选</Button></div>
 <div className="prod-grid">{slots.map(card)}</div>{!slots.length&&<p>生成图片后可在这里挑选版本、调整顺序与导出。</p>}</>}
 {(zoom||tab==="图文排版")&&active&&<>
 <div className="prod-row">
 <Button size="sm" variant="outline" disabled={busy} onClick={()=>switchTab("整套预览")}>返回整套</Button>
 <select aria-label="选择图位" disabled={busy} value={slot.id} onChange={e=>{setFocus(e.target.value);style(false);}}>{ready.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select>
 {zoom&&<><span className={"prod-badge prod-badge-"+versionBadge(active.job).tone}>{versionBadge(active.job).label}</span>
 <label className="prod-export-check"><input type="checkbox" checked={picks.includes(active.id)} onChange={()=>toggle(active.id)}/>勾选导出</label>
 <Button size="sm" variant="outline" asChild><a href={photo(active.id)+"?download=1"} download><Download size="sm"/>下载单张</a></Button>
 {writable&&<>
 <Button size="sm" disabled={busy} onClick={switchTabForArt}>图文排版</Button>
 <Button size="sm" variant="outline" disabled={busy} onClick={()=>input.current?.click()}>导入成品为新版本</Button>
 <input ref={input} type="file" hidden accept="image/jpeg,image/webp,image/png" onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(f)void save(f);}}/>
 <Button size="sm" variant="outline" disabled={busy||slot.finalAssetId===active.id} onClick={()=>void run(async()=>{await post({action:"final",slotId:slot.id,assetId:active.id},"/api/products/"+pid+"/pack");await reload();toast.success("已设为终稿");})}>{slot.finalAssetId===active.id?"当前终稿":"设为终稿"}</Button></>}</>}
 {tab==="图文排版"&&styleFor?.length>0&&<label><input type="checkbox" checked={useStyle} onChange={e=>style(e.target.checked)}/> 套用模板排版</label>}</div>
 {zoom?<><img className="prod-full" src={photo(active.id)} alt={slot.name}/><div className="prod-strip">{versions(slot).map((r,i,a)=><button disabled={busy} key={r.id} aria-pressed={r.id===active.id} onClick={()=>choose({...choices,[slot.id]:r.id})}><img src={photo(r.id)} alt=""/>V{a.length-i} · {versionName(r.job)}{slot.finalAssetId===r.id?" ✓":""}</button>)}</div><p>用 ← → 切换图位，点击缩略图切换版本。</p></>:<ArtworkEditor key={active.id+String(useStyle)} busy={busy} base={art.postKind==="typeset"?String(art.baseAssetId):active.id} initial={drafts[active.id+String(useStyle)]??(useStyle?styleFor:art.layers as Layer[]??[])} onDraft={layers=>setDrafts(v=>({...v,[active.id+String(useStyle)]:layers}))} save={save}/>}
 </>}
 {tab==="图文排版"&&!active&&<p>请先生成图片，再添加文字和尺寸线。</p>}
 {(tab==="整套模板"||tab==="拆分与分类")&&<ProductionExtras key={tab} s={s} templates={tab==="整套模板"} slots={slots} current={current} busy={busy} run={run} url={url} close={close} apply={styles=>{setDrafts(v=>Object.fromEntries(Object.entries(v).filter(([key])=>!key.endsWith("true"))));apply(styles);try{sessionStorage.setItem(storage+"-style",JSON.stringify(styles));}catch{toast.info("模板排版仅本次打开有效");}switchTab("图文排版");}}/>}
 {tab==="导出图包"&&<section className="prod-export">
 <div><h3>导出范围</h3>{(Object.keys(exportModes) as Mode[]).map(k=><label key={k} className="prod-export-option" data-selected={mode===k}><input type="radio" name="range" checked={mode===k} onChange={()=>setMode(k)}/><span>{exportModes[k]}</span><span>{chooseImages(slots,k,picks).length} 张</span></label>)}
 <p>只打包成功的图片。无排版底图取工作台排版或导入前的来源，不能自动去除图片内已有文字。</p></div>
 <div><h3>文件设置</h3>
 <label className="prod-export-field"><span>格式</span><select value={format} onChange={e=>formatTo(e.target.value)}><option value="png">PNG</option><option value="jpg">JPG</option></select></label>
 <label className="prod-export-field"><span>分辨率</span><select value={size} onChange={e=>resize(e.target.value)}><option value="original">原始尺寸</option><option>2K</option><option>4K</option></select></label>
 <label className="prod-export-check"><input type="checkbox" checked={preview} onChange={e=>include(e.target.checked)}/>附整套预览图</label>
 <p>等比缩放不会增加真实细节。ZIP 内保留图片来源清单。</p>
 <Button disabled={!list.length||busy} onClick={()=>void run(download)}>{busy?"正在打包…":"下载 ZIP · "+list.length+" 张"}</Button>
 {!list.length&&<p>当前没有匹配的图片，可切换为最新版或去整套预览勾选。</p>}</div>
 <div className="prod-strip">{list.map(r=><img key={r.id} src={photo(r.id)} title={r.slot.name} alt={r.slot.name} loading="lazy"/>)}</div></section>}
 </div></>;
}