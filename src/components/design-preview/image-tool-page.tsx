/* eslint-disable @next/next/no-img-element -- 用户原图使用鉴权图片接口。 */
"use client";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {Upload,ArrowLeft,X} from "@/components/icons/concept-icons";
import {kieImageModels} from "@/lib/image-models";
import type {DirectImageSelection} from "@/lib/direct-image-rules";
import {presetExtent,extentIssue,type PixelSize} from "@/lib/expansion-layout";
import {ExtentCanvas,ExtentControls,startingLayout,type Layout} from "./expand-editor";
import {ToolResult} from "./tool-result";
import {appearanceInstruction} from "@/lib/appearance-change";
import {availableModels,useModelStore,resolveSelection,demoSession} from "./model-store";
import {useStudioAccess} from "./studio-access";
import {studioFetch,type StudioFetchError} from "./studio-fetch";
import {ToolImagePicker} from "./home-tools";
import {Button} from "./ui/button";
import {Textarea} from "./ui/textarea";
import {submissionKey,forgetSubmission,clientSubmissionSignature} from "./submission-key";
import {readToolDraft,writeToolDraft,type ToolDraft} from "./tool-draft";
import {clipboardImageFiles} from "./clipboard-images";

export type ImageTool="recolor"|"expand"|"cutout"|"direct";
const titles={recolor:"同款换色",expand:"智能扩图",cutout:"产品抠图",direct:"单张生图"};
const commonRatios=["1:1","4:3","3:4","16:9","9:16","4:5","5:4"];
const cutoutPrompt="移除背景，保持产品完整轮廓、原有颜色和材质，不增删产品部件，输出干净白色背景的产品图。";
const swatches=[["奶油白","#f0e6d2"],["浅橡木","#d4b38e"],["胡桃木","#795239"],["炭黑","#302f2d"],["雾灰","#a7a7a4"],["鼠尾草绿","#959e85"]];
function chooseColor(current:string,label:string){
 const first=swatches.find(([name])=>current===name||current.startsWith(name+"，"));
 const detail=first?current.slice(first[0].length+1):current;
 return [label,detail.trim()].filter(Boolean).join("，");
}
type Uploaded=ToolDraft["images"][number];

export function ImageToolPage({tool}:{tool:ImageTool}){
 const access=useStudioAccess();
 if(!access.ready)return null;
 return <ImageToolEditor key={access.userId+":"+tool} tool={tool} userId={access.userId}/>;
}
function ImageToolEditor({tool,userId}:{tool:ImageTool;userId:string}){
 const access=useStudioAccess(),models=useModelStore();
 const scope=userId+":"+tool;
 const [saved]=useState(()=>readToolDraft(scope));
 const catalog=availableModels(models,"image"),selected=resolveSelection(models,demoSession);
 const [modelId,setModelId]=useState(saved?.modelId??""),[resolution,setResolution]=useState(saved?.resolution??"2K"),[ratio,setRatio]=useState(saved?.ratio??"1:1");
 const model=catalog.find(m=>m.id===(modelId||(selected.auto?selected.imageIds[0]:selected.imageId)))??catalog[0];
 const spec=kieImageModels.find(m=>m.id===model?.id);
 const [productId,setProductId]=useState<string|undefined>(saved?.productId),[images,setImages]=useState<Uploaded[]>(saved?.images??[]);
 const [prompt,setPrompt]=useState(saved?.prompt??(tool==="cutout"?cutoutPrompt:"")),[environment,setEnvironment]=useState<"keep"|"adapt">(saved?.environment??"keep");
 const [sourceSize,setSourceSize]=useState<PixelSize>();
 const [layout,setLayout]=useState<Layout>({extent:saved?.extent,ratio:saved?.preset??(saved?.extent?"自定义":"原比例"),anchor:saved?.anchor??(saved?.extent?-1:4),factor:saved?.factor??(saved?.extent?0:1.5)});
 const [jobId,setJobId]=useState(saved?.jobId),[historyOpen,setHistoryOpen]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[loadFailed,setLoadFailed]=useState(false);
 const fileInput=useRef<HTMLInputElement>(null),materialInput=useRef<HTMLInputElement>(null),locked=useRef(false),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{
  if(jobId||disabled||historyOpen)return;
  const onPaste=(event:ClipboardEvent)=>{
   if(event.defaultPrevented)return;
   const files=clipboardImageFiles(event.clipboardData);
   if(files.length){event.preventDefault();void upload(files);}
  };
  window.addEventListener("paste",onPaste);
  return ()=>window.removeEventListener("paste",onPaste);
 });
 const {extent,ratio:preset,anchor,factor}=layout;
 useEffect(()=>{if(userId)writeToolDraft(scope,{productId,images,prompt,environment,modelId,resolution,ratio,extent,preset,anchor,factor,jobId});},[scope,userId,productId,images,prompt,environment,modelId,resolution,ratio,extent,preset,anchor,factor,jobId]);
 const direct=tool==="direct",expand=tool==="expand",source=images[0],disabled=busy||!access.canWrite;
 const required=!!(spec?.minReferences??1);
 const issue=!model?"暂无可用的生图模型":loadFailed?"无法读取原图，请更换图片或刷新重试":
 direct?(!prompt.trim()?"请输入图片描述":required&&!source?"此模型需要参考图，请先上传":""):
 !source?"请先上传产品图片":expand?(!extent||(!sourceSize&&!jobId)?"正在读取原图尺寸…":sourceSize?extentIssue(sourceSize,extent):""):
 tool==="recolor"?!prompt.trim()&&!images[1]?"请选颜色、填写要求或上传材质参考":"":!prompt.trim()?"请填写抠图要求":"";
 const valid=!issue;
 const controls={layout,size:sourceSize??{width:1,height:1},change:setLayout,disabled};
 function reset(){
  setJobId(undefined);setError("");setLoadFailed(false);setProductId(undefined);setImages([]);setSourceSize(undefined);setLayout(startingLayout);
  setPrompt(tool==="cutout"?cutoutPrompt:"");setEnvironment("keep");
 }
 function replaceSource(next:Uploaded[]){
  setSourceSize(undefined);setLoadFailed(false);setImages(next);
  setLayout(old=>({...old,extent:undefined,factor:old.factor||1.5,anchor:old.anchor<0?4:old.anchor}));
 }
 function loaded(img:HTMLImageElement){
  const s={width:img.naturalWidth,height:img.naturalHeight};
  setSourceSize(s);setLoadFailed(false);
  if(expand)setLayout(old=>old.extent?old:{...old,extent:presetExtent(s,old.ratio,old.factor,old.anchor)});
 }
 async function upload(files:File[],material=false){
  if(!files.length||locked.current||!access.canWrite)return;
  if((direct?images.length:0)+files.length>(direct?2:1)){setError(direct?"最多上传两张参考图":"请选择一张要处理的产品图");return;}
  if(files.some(f=>!["image/jpeg","image/png","image/webp"].includes(f.type)||!f.size||f.size>30*1024*1024)){setError("请上传30MB以内的JPG、PNG或WEBP图片");return;}
  locked.current=true;setBusy(true);setError("");
  const uploadScope="direct-upload:"+scope;
  let key:string|undefined;
  try{
   key=submissionKey(uploadScope,await clientSubmissionSignature({productId:productId??null},files));
   const form=new FormData();form.append("requestKey",key);if(productId)form.append("productId",productId);files.forEach(f=>form.append("files",f));
   const result=await studioFetch<{productId:string;results:{filename:string;assetId?:string;error?:string}[]}>("/api/studio/direct",{method:"POST",body:form});
   if(!mounted.current)return;
   setProductId(result.productId);
   const added=result.results.flatMap(r=>r.assetId?[{id:r.assetId,name:r.filename}]:[]);
   forgetSubmission(uploadScope,key);
   if(added.length){if(direct)setImages([...images,...added]);else if(material)setImages([source,...added]);else replaceSource(images[1]?[added[0],images[1]]:added);}
   if(result.results.some(r=>r.error))setError(result.results.filter(r=>r.error).map(r=>r.error).join("；"));
  }catch(e){
   if(key&&(e as StudioFetchError)?.requestState==="failed")forgetSubmission(uploadScope,key);
   if(mounted.current)setError(e instanceof Error?e.message:"上传失败，请重新上传");
  }
  finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 async function pickHistory(picked:{productId:string;assetId:string;label:string}){
  if(locked.current||!access.canWrite||images.length>=2)return;
  if(images.some(i=>i.id===picked.assetId||i.historyId===picked.assetId)){setError("这张图片已在参考图中");return;}
  const requestScope="direct-reference:"+scope;
  const selection={productId,sourceProductId:picked.productId,sourceAssetId:picked.assetId};
  const key=submissionKey(requestScope,JSON.stringify(selection));
  locked.current=true;setBusy(true);setError("");
  try{
   const result=await studioFetch<{productId:string;assetId:string}>("/api/studio/direct",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"copy_reference",...selection,requestKey:key})});
   if(!mounted.current)return;
   setProductId(result.productId);
   setImages([...images,{id:result.assetId,name:picked.label,historyId:picked.assetId}]);
   forgetSubmission(requestScope,key);
  }catch(e){
   if((e as StudioFetchError).requestState==="failed")forgetSubmission(requestScope,key);
   if(mounted.current)setError(e instanceof Error?e.message:"复制历史图片失败，请重新选择");
  }finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 async function submit(){
  if(!valid||locked.current||!access.canWrite||!model)return;
  locked.current=true;setBusy(true);setError("");
  try{
   const appearanceChange={description:prompt.trim(),environment,referenceAssetId:images[1]?.id};
   const instructions=direct?images.map((image,i)=>image.purpose?"\n第"+(i+1)+"张图片仅参考"+image.purpose+"。":"").join(""):"";
   const selection:DirectImageSelection={productId,modelId:model.id,resolution:resolution as DirectImageSelection["resolution"],aspectRatio:ratio as DirectImageSelection["aspectRatio"],prompt:tool==="recolor"?appearanceInstruction(appearanceChange):tool==="expand"?"延续原图的背景、光线与透视，只补全扩展范围。"+(prompt.trim()?" "+prompt.trim():""):prompt.trim()+instructions,referenceAssetIds:direct?images.map(i=>i.id):[],...(!direct?{edit:tool==="recolor"?{tool,sourceAssetId:source.id,appearanceChange}:tool==="expand"?{tool,sourceAssetId:source.id,sourceJobId:source.sourceJobId,expansion:extent!}:{tool:"cutout",sourceAssetId:source.id}}:{})};
   const requestScope="direct-generate:"+scope,key=submissionKey(requestScope,JSON.stringify(selection));
   const quote=await studioFetch<{fingerprint:string}>("/api/studio/direct",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"quote",selection})});
   if(!mounted.current)return;
   const result=await studioFetch<{productId:string;jobId:string}>("/api/studio/direct",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"submit",selection,fingerprint:quote.fingerprint,requestKey:key})});
   if(!mounted.current)return;
   forgetSubmission(requestScope,key);setProductId(result.productId);setJobId(result.jobId);
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:"提交失败，图片与设置已保留");}
  finally{locked.current=false;if(mounted.current)setBusy(false);}
 }
 return <main className="image-tool-page" onPaste={e=>{if(jobId||disabled||historyOpen)return;const files=clipboardImageFiles(e.clipboardData);if(files.length){e.preventDefault();void upload(files);}}}><div className="image-tool-heading"><Link href="/" aria-label="返回首页"><ArrowLeft size="md"/></Link><h1>{titles[tool]}</h1>{!jobId&&<Button variant="ghost" disabled={disabled||direct&&images.length>=2} onClick={()=>setHistoryOpen(true)}>从历史作品选择</Button>}</div>
 {jobId&&productId?<ToolResult key={jobId} productId={productId} jobId={jobId} sourceId={source?.id} busy={busy} error={error}
   again={access.canWrite&&valid?()=>void submit():undefined} reset={reset}
   adjust={()=>{setError("");setJobId(undefined);}}
   extend={expand&&access.canWrite?id=>{replaceSource([{id,name:"上次扩图结果",sourceJobId:jobId}]);setError("");setJobId(undefined);setLayout(startingLayout);}:undefined}/>:
  <div className="image-tool-layout"><section className="image-tool-preview" aria-label="上传新产品图片" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!disabled)void upload(Array.from(e.dataTransfer.files));}}>
   <input ref={fileInput} className="sr-only" type="file" aria-label={direct?"上传新产品参考图":"上传新产品原图"} accept="image/jpeg,image/png,image/webp" multiple={direct} disabled={disabled||direct&&images.length>=2} onChange={e=>{void upload(Array.from(e.target.files??[]));e.target.value="";}}/>
   {source?<>{expand&&extent&&sourceSize?<ExtentCanvas src={"/api/assets/"+source.id} {...controls}/>:<div className="image-tool-source"><img key={source.id} src={"/api/assets/"+source.id} alt="新产品原图" onLoad={e=>loaded(e.currentTarget)} onError={()=>setLoadFailed(true)}/></div>}
    {direct&&images.map((i,index)=><div className="it-ref" key={i.id}>
     <img src={"/api/assets/"+i.id} alt={i.name}/><label>参考图 {index+1}
     <select aria-label={"参考图 "+(index+1)+" 用途"} disabled={disabled} value={i.purpose??""} onChange={e=>setImages(images.map(item=>item===i?{...item,purpose:e.target.value}:item))}>
     <option value="">按描述使用</option>{["产品外观","场景构图","光线色调","材质细节"].map(p=><option key={p}>{p}</option>)}</select></label>
     <Button variant="ghost" size="icon" aria-label={"移除 "+i.name} disabled={disabled} onClick={()=>{setLoadFailed(false);setImages(images.filter(v=>v.id!==i.id));}}><X size="sm"/></Button></div>)}
    <div className="image-tool-upload-actions"><Button variant="outline" disabled={disabled||direct&&images.length>=2} onClick={()=>fileInput.current?.click()}>{direct?"添加参考图":"更换图片"}</Button>
    <Button variant="ghost" disabled={disabled} onClick={reset}>开始新任务</Button></div></>:
    <button className="image-tool-drop" disabled={disabled} onClick={()=>fileInput.current?.click()}>{expand?<span className="it-sample" aria-hidden="true" style={{aspectRatio:preset.includes(":")?preset.replace(":"," / "):"4 / 3"}}><span style={{width:Math.min(100,100/(factor||1.5))+"%",height:Math.min(100,100/(factor||1.5))+"%",left:(anchor%3)*50+"%",top:Math.floor(anchor/3)*50+"%",transform:"translate("+(-(anchor%3)*50)+"%,"+(-Math.floor(anchor/3)*50)+"%)"}}><Upload size="lg"/></span></span>:<Upload size="lg"/>}<strong>{busy?"正在上传…":direct?"上传产品参考图":"上传产品图片"}</strong>
     <span>{direct?(required?"此模型需要参考图，最多 2 张 · 支持拖拽或 Ctrl+V 粘贴":"最多 2 张，也可直接输入描述生成 · 支持 Ctrl+V 粘贴"):expand?"上传后拖动原图，预览四周补全范围 · 支持 Ctrl+V 粘贴":"点击选择、拖入或 Ctrl+V 粘贴产品原图"}</span>
     <span>JPG、PNG、WEBP · 每张不超过 30 MB</span></button>}
  </section><section className="image-tool-settings" aria-label={titles[tool]+"设置"}>
   {expand&&<ExtentControls {...controls}/>}
   {tool==="cutout"&&<><p className="it-note">输出白底产品图，保留产品轮廓。当前不支持透明背景。</p>
    <div className="it-line"><b>底部阴影</b>{["保留自然投影","去除阴影"].map(label=><Button key={label} disabled={disabled} variant={prompt.endsWith(label)?"default":"outline"} onClick={()=>setPrompt(prompt.replace(/\s*(保留自然投影|去除阴影)$/,"")+" "+label)}>{label}</Button>)}</div></>}
   {tool==="recolor"&&<><div className="it-line"><b>常用配色</b><span>选中后可补充换色部位</span></div>
    <div className="it-palette">{swatches.map(([label,color])=>
    <button key={label} disabled={disabled} aria-pressed={prompt===label||prompt.startsWith(label+"，")} onClick={()=>setPrompt(old=>chooseColor(old,label))}><i style={{background:color}}/>{label}</button>)}</div>
    <input type="file" ref={materialInput} className="sr-only" aria-label="上传换色参考图" disabled={!source||disabled} accept="image/jpeg,image/png,image/webp" onChange={e=>{void upload(Array.from(e.target.files??[]),true);e.target.value="";}}/>
    {images[1]?<div className="it-ref"><img src={"/api/assets/"+images[1].id} alt="颜色材质参考"/><span>仅参考颜色和材质</span><Button variant="ghost" size="icon" disabled={disabled} aria-label="移除换色参考" onClick={()=>setImages([source])}><X size="sm"/></Button></div>:
    <Button variant="outline" disabled={!source||disabled} onClick={()=>materialInput.current?.click()}>添加颜色或材质参考图（可选）</Button>}</>}
   <label>{tool==="recolor"?"目标颜色和材质":tool==="expand"?"补充要求（可选）":tool==="cutout"?"抠图要求":"图片描述"}<Textarea aria-label={tool==="recolor"?"目标颜色和材质":"图片处理要求"} rows={expand?2:4} value={prompt} maxLength={tool==="recolor"?2000:6000} disabled={disabled} onChange={e=>setPrompt(e.target.value)} placeholder={tool==="recolor"?"例如：台面换成黑色木纹，框架保持原色":tool==="expand"?"例如：向两侧延伸墙面和地板":"描述你想要的画面…"}/></label>
   {tool==="recolor"&&<label>环境配色<select aria-label="环境配色" disabled={disabled} value={environment} onChange={e=>setEnvironment(e.target.value as "keep"|"adapt")}><option value="keep">保持原环境</option><option value="adapt">随产品配色适配</option></select></label>}
   <div className="image-tool-options"><label>生图模型<select aria-label="工具生图模型" disabled={disabled} value={model?.id??""} onChange={e=>{setModelId(e.target.value);const next=kieImageModels.find(m=>m.id===e.target.value);if(next&&!next.ratios.includes(ratio))setRatio("1:1");const nextModel=catalog.find(m=>m.id===e.target.value);if(nextModel&&!nextModel.supportedResolutions?.includes(resolution))setResolution(nextModel.supportedResolutions?.[0]??"2K");}}>{catalog.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
   {tool!=="expand"&&(()=>{const all=spec?.ratios??["1:1","4:3","3:4"],popular=all.filter(r=>commonRatios.includes(r)),others=all.filter(r=>!commonRatios.includes(r));return <label>比例<select aria-label="工具图片比例" disabled={disabled} value={ratio} onChange={e=>setRatio(e.target.value)}><optgroup label="常用比例">{popular.map(r=><option key={r} value={r}>{r}</option>)}</optgroup>{others.length>0&&<optgroup label="其他比例">{others.map(r=><option key={r} value={r}>{r==="auto"?"自动":r}</option>)}</optgroup>}</select></label>;})()}<label>分辨率<select aria-label="工具图片分辨率" disabled={disabled} value={resolution} onChange={e=>setResolution(e.target.value)}>{(model?.supportedResolutions??["1K","2K","4K"]).map(r=><option key={r}>{r}</option>)}</select></label></div>
   {expand&&<p className="it-hint">分辨率影响补图细节，最终尺寸以画布像素为准。</p>}
   <div className="it-submit">
   {!busy&&access.canWrite&&issue&&!error&&<p role="status" className="it-hint">{issue}</p>}
   {error&&<p role="alert" className="image-tool-error">{error}</p>}{!access.canWrite&&access.ready&&<p role="status">当前账号为只读，不能上传或生成。</p>}
   <Button disabled={disabled||!valid} onClick={()=>void submit()}>{busy?"处理中…":tool==="recolor"?"生成新配色":tool==="expand"?"开始扩图":tool==="cutout"?"开始抠图":"生成一张"}</Button></div>
  </section></div>}
  {historyOpen&&<ToolImagePicker tool={tool} onClose={()=>setHistoryOpen(false)} onSelect={direct?pickHistory:undefined}/>}
 </main>;
}
