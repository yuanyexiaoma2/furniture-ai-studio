/* eslint-disable @next/next/no-img-element -- 结果和原图都走鉴权接口 */
"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {Button} from "./ui/button";
import {studioFetch} from "./studio-fetch";
import {usePreviewStore} from "./store";

type Progress={status:string;stage:string;asset?:{id:string;width:number;height:number};error?:string};
type Props={
 productId:string;jobId:string;sourceId?:string;busy:boolean;error:string;
 adjust:()=>void;again?:()=>void;extend?:(id:string)=>void;reset:()=>void;
};
export function ToolResult({productId,jobId,sourceId,busy,error,adjust,again,extend,reset}:Props){
 const [progress,setProgress]=useState<Progress>();
 const [readError,setReadError]=useState(""),[attempt,retry]=useState(0);
 const [view,setView]=useState<"result"|"original"|"compare">("result"),[broken,fail]=useState(false);
 useEffect(()=>{
  let stopped=false,timer:number;
  const poll=async()=>{
   try{
    const data=await studioFetch<Progress>("/api/studio/"+productId+"/jobs/"+jobId);
    if(stopped)return;
    setProgress(data);
    if(data.status==="running"||data.status==="pending")timer=window.setTimeout(poll,2500);
   }catch(e){if(!stopped)setReadError(e instanceof Error?e.message:"暂时无法读取进度");}
  };
  void poll();return ()=>{stopped=true;window.clearTimeout(timer);};
 },[productId,jobId,attempt]);
 const asset=progress?.asset;
 const done=!!progress&&["success","failed","cancelled"].includes(progress.status);
 const assetId=view==="original"?sourceId:asset?.id;
 return <div className="image-tool-layout">
  <section className="image-tool-preview">
   {view==="compare"&&asset&&sourceId?<div className="it-compare-split"><figure><img alt="处理前原图" src={"/api/assets/"+sourceId}/><figcaption>原图</figcaption></figure><figure><img alt="生成结果" src={"/api/assets/"+asset.id}/><figcaption>生成结果</figcaption></figure></div>:
    assetId?<div className="image-tool-source"><img key={assetId} alt={view==="original"?"处理前原图":"生成结果"} src={"/api/assets/"+assetId} onLoad={()=>fail(false)} onError={()=>fail(true)}/></div>:
    <div className="it-wait" role="status">{readError?"进度读取中断":progress?.stage??"正在读取任务…"}</div>}
   {broken&&<p role="alert">图片预览失败，请刷新后重试。</p>}
   {asset&&sourceId&&<div className="image-tool-upload-actions">{([["result","生成结果"],["original","原图"],["compare","并排对比"]] as const).map(([key,label])=><Button key={key} aria-pressed={view===key} variant={view===key?"default":"outline"} onClick={()=>setView(key)}>{label}</Button>)}</div>}
  </section>
  <section className="image-tool-settings">
   <h2 aria-live="polite">{readError?"暂时无法更新进度":progress?.stage??"已提交"}</h2>
   {readError?<><p role="alert">{readError}</p><Button variant="outline" onClick={()=>{setReadError("");retry(n=>n+1);}}>重新读取进度</Button></>:
    asset?<>{asset.width&&asset.height&&<p className="it-hint">{asset.width} × {asset.height} px · 已自动保存到画布</p>}
    <Button asChild><a href={"/api/assets/"+asset.id+"?download=1"} download>下载结果</a></Button>
    {extend&&<Button variant="outline" disabled={busy} onClick={()=>extend(asset.id)}>继续扩图</Button>}</>:
    done?<p className="image-tool-error" role="alert">{progress?.error||"暂无可用结果，请到工作台检查任务。"}</p>:
    <p className="it-hint">正在自动更新进度，离开页面后任务仍会继续，也可在工作台查看。</p>}
   {error&&<p role="alert" className="image-tool-error">{error}</p>}
   <div className="it-result-actions">
   {done&&again&&<Button variant="outline" disabled={busy} onClick={again}>{busy?"提交中…":asset?"再生成一张":"重新生成"}</Button>}
   {done&&<Button variant="outline" disabled={busy} onClick={adjust}>返回调整</Button>}
   </div>
   <Button variant="ghost" asChild><Link href={"/workspace?sku="+productId} onClick={()=>usePreviewStore.setState({revealJob:{jobId,productId}})}>进入工作台继续编辑 →</Link></Button>
   <Button variant="ghost" disabled={busy} onClick={reset}>开始新任务</Button>
  </section>
 </div>;
}
