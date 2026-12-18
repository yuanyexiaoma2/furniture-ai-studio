/* eslint-disable @next/next/no-img-element -- 预览本地切片及项目素材 */
"use client";
import {useState,useEffect,useRef} from "react";
import {toast} from "sonner";
import {Upload} from "@/components/icons/concept-icons";
import {studioFetch,useLiveStore} from "./live-store";
import {Button} from "./ui/button";
import type {StudioSnapshot} from "@/lib/studio-main";
import {versions,type Shot,type Layer,type Suite} from "@/lib/delivery";
import {conversationImages} from "@/lib/generation-references";

const purposes=["场景与布景","文字排版","材质与细节","尺寸与比例","暂不参考"];
async function split(file:Blob,margin:number){
 const image=await createImageBitmap(file);
 try{
  const pieces:string[]=[];
  for(let i=0;i<9;i++){
   const canvas=document.createElement("canvas"),w=image.width/3,h=image.height/3;
   if(Math.min(w,h)<16)throw Error("图片太小，请上传清晰九宫格");
   const scale=Math.min(1,2048/Math.max(w,h)),cut=Math.min(w,h)*margin/100;
   canvas.width=Math.round((w-2*cut)*scale);canvas.height=Math.round((h-2*cut)*scale);
   canvas.getContext("2d")!.drawImage(image,w*(i%3)+cut,h*Math.floor(i/3)+cut,w-2*cut,h-2*cut,0,0,canvas.width,canvas.height);
   pieces.push(canvas.toDataURL("image/jpeg",.95));
  }
  return pieces;
 }finally{image.close();}
}
type Props={s:StudioSnapshot;templates:boolean;slots:Shot[];current:(slot:Shot)=>ReturnType<typeof versions>[number];busy:boolean;run:(fn:()=>Promise<void>)=>Promise<void>;url:string;close:()=>void;apply:(styles:Layer[][])=>void};
export function ProductionExtras({s,templates,slots,current,busy,run,url,close,apply}:Props){
 const [name,setName]=useState(s.product.name.slice(0,70)+" · 套图"),[data,list]=useState<Suite[]>([]),[index,pick]=useState(0);
 const [brief,setBrief]=useState(()=>slots.map((row,i)=>[i+1+". "+row.name,"比例 "+row.aspectRatio,row.goal.slice(0,Math.max(100,Math.min(700,Math.floor(11500/slots.length))))].join(" · ")).join("\n"));
 const [pieces,setPieces]=useState<string[]>([]),[ids,select]=useState<number[]>([]),[purpose,role]=useState(purposes[0]),[margin,trim]=useState(1),[source,retain]=useState<Blob>();
 const gridInput=useRef<HTMLInputElement>(null);
 const item=data[index],pid=s.product.id,roles=conversationImages(s.settings);
 useEffect(()=>{if(templates)studioFetch<Suite[]>(url).then(list).catch(()=>toast.error("读取整套模板失败"));},[url,templates]);
 function post(body:object){return studioFetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});}
 function change(file:Blob){return run(async()=>{setPieces(await split(file,margin));retain(file);select([]);});}
 async function upload(){
  const done:number[]=[];
  try{
   for(let n=0;n<ids.length;n+=3){
    const group=ids.slice(n,n+3),form=new FormData();form.set("conversation","true");
    for(const i of group)form.append("files",await (await fetch(pieces[i])).blob(),"参考格-"+(i+1)+".jpg");
    const {results}=await studioFetch<{results:{assetId?:string;error?:string}[]}>("/api/products/"+pid+"/documents",{method:"POST",body:form});
    const added=results.flatMap((r,j)=>{if(!r.assetId)return [];done.push(group[j]);return [r.assetId];});
    if(added.length)await post({action:"classify",ids:added,purpose});
    if(added.length!==group.length)throw Error("部分切片未上传，请重试剩余选项");
   }
   toast.success("已添加 "+done.length+" 张参考资料，未提交模型");
  }finally{select(old=>old.filter(i=>!done.includes(i)));await useLiveStore.getState().load(pid);}
 }
 if(templates)return <div className="prod-export"><section><h3>保存本套构图与排版</h3>
 <input aria-label="模板名称" value={name} maxLength={80} onChange={e=>setName(e.target.value)}/>
 <p>按预览顺序保存图位、场景、构图要求和当前版本的文字图层。可先去掉只适合旧产品的描述。</p>
 <textarea aria-label="套图策划" maxLength={14000} rows={10} value={brief} onChange={e=>setBrief(e.target.value)}/>
 <Button disabled={!slots.length||!name.trim()||!brief.trim()||busy} onClick={()=>void run(async()=>{
 await post({action:"template",name,brief,styles:slots.map(row=>current(row)?.job.input.layers??[])});
 list(await studioFetch<Suite[]>(url));pick(0);toast.success("已保存到我的整套模板");
 })}>保存整套模板</Button></section>
 <section><h3>我的整套模板</h3>{item?<><select aria-label="已存模板" onChange={e=>pick(+e.target.value)} value={index}>{data.map((d,i)=><option key={d.id} value={i}>{d.name}</option>)}</select>
 <p>策划带入当前对话，发送前可继续修改。新产品用当前项目的实拍和档案。</p>
 <pre>{item.brief}</pre>
 <div className="prod-row"><Button onClick={()=>{window.dispatchEvent(new CustomEvent("studio-suite",{detail:"请先核对本项目实拍与档案，沿用下列图位顺序、用途、场景、道具、视角与光色，为当前新品重新策划。旧产品的结构、尺寸、用法和文案均不可直接套用，不支持的卖点请替换。暂不生成。\n"+item.brief}));close();toast.success("方案已带入对话，请核对后发送");}}>交给搭档适配</Button>
 <Button variant="outline" disabled={!slots.length||!item.styles.some(a=>a.length)} onClick={()=>apply(item.styles)}>按顺序套用排版</Button></div></>:<p>保存后，在其他产品的整套模板中也能找到。</p>}</section></div>;
 return <div className="prod-export"><section><h3>九宫格拆分</h3>
 <label className="prod-export-field"><span>每格去边 {margin}%</span><input type="range" min="0" max="10" step=".5" value={margin} onChange={e=>trim(+e.target.value)}/></label>
 <input ref={gridInput} className="sr-only" aria-label="上传九宫格" type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)void change(f);e.target.value="";}}/>
 <button type="button" className="prod-upload-zone" disabled={busy} onClick={()=>gridInput.current?.click()} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const f=e.dataTransfer.files?.[0];if(f&&!busy)void change(f);}}><Upload size="md"/><span>{source?"更换九宫格图片（支持拖拽）":"选择或拖入九宫格图片"}</span></button>
 {source&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void change(source)}>按当前去边重新切分</Button>}
 <div className="prod-pieces">{pieces.map((p,i)=><button key={i} disabled={busy} aria-pressed={ids.includes(i)} onClick={()=>select(ids.includes(i)?ids.filter(v=>v!==i):[...ids,i].sort((a,b)=>a-b))}><img alt={"第"+(i+1)+"格"} src={p}/><span>{ids.includes(i)?"✓ ":""}{i+1}</span></button>)}</div>
 {!!pieces.length&&<div className="prod-row"><select aria-label="切片用途" value={purpose} onChange={e=>role(e.target.value)}>{purposes.slice(0,-1).map(t=><option key={t}>{t}</option>)}</select><Button disabled={busy||!ids.length} onClick={()=>void run(upload)}>添加所选 {ids.length} 张</Button></div>}</section>
 <section><h3>产品主体与辅助资料</h3><p>主图身份由产品卡管理。辅助资料默认只用于文字适配，不改变已冻结的任务。</p>
 {s.product.assets.map((v,i)=><div className="prod-row" key={v.id}><img src={"/api/assets/"+v.id} alt=""/><span className="prod-aux-name">产品实拍 {i+1}</span></div>)}
 {s.conversationAssets.map((v,i)=><div className="prod-row" key={v.id}><img src={"/api/assets/"+v.id} alt="参考资料"/><span className="prod-aux-name">辅助资料 {i+1}</span>
 <select disabled={busy} aria-label="修改用途" value={roles.find(r=>r.assetId===v.id)?.purpose??""} onChange={e=>{const purpose=e.target.value;void run(async()=>{await post({action:"classify",ids:[v.id],purpose});await useLiveStore.getState().load(pid);});}}>
 <option disabled value="">指定用途</option>{roles.filter(r=>r.assetId===v.id&&r.purpose&&!purposes.includes(r.purpose)).map(r=><option disabled key={r.assetId} value={r.purpose}>{r.purpose}</option>)}{purposes.map(t=><option key={t}>{t}</option>)}</select>
 <button disabled={busy} onClick={()=>void run(async()=>{const r=await fetch("/api/assets/"+v.id);const f=await r.blob();setPieces(await split(f,margin));retain(f);select([]);})}>拆九宫格</button></div>)}</section></div>;
}