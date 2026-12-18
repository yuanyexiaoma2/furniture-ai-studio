import type {StudioSnapshot} from "./studio-main";
export type Shot=StudioSnapshot["pack"]["slots"][number];
export type Job=Shot["jobs"][number];
export function shotName(name:string,goal:string){
 if(!/^单张生图\s*\d*$/.test(name))return name;
 const title=goal.split(/[\n，。！？;；,!?]/).map(part=>part.trim().replace(/^(请|帮我|拍摄|生成|制作|一张|新的|一个|同一个|实拍感|单张|高清|图片|展示|这个|参考图|的|\s)+/g,"")).find(t=>t.length>=3);
 return title?Array.from(title).slice(0,18).join(""):name;
}
export function jobStage(j:Pick<Job,"status"|"accepted"|"input"|"provider"|"fallback">){
 if(j.status==="success")return "已完成";
 if(j.status==="failed")return "未完成";
 if(j.status==="cancelled")return "已取消";
 if(j.status==="pending")return j.fallback?"等待同款备用线路":"本地排队";
 if(j.provider==="kie"&&j.input.kieResultReady)return "正在保存图片";
 if(!j.accepted)return j.provider==="zenmux"?"备用线路处理中":"准备素材或提交中";
 if(j.input.pollStage==="generating")return "服务商生成中";
 if(["waiting","queuing"].includes(String(j.input.pollStage)))return "服务商排队中";
 return "已接单，等待结果";
}
export function versions(s:Shot){
 return s.jobs.flatMap(job=>job.assets.map(asset=>({id:asset.id,job})));
}
export function versionName(j:Job){
 return j.input.postKind==="typeset"?"排版":j.input.postKind==="import"?"外部成品":j.input.appearanceChange?"换色":j.input.sourceAssetId?"修改":"生成";
}
export const exportModes={latest:"每个图位的最新版",final:"已有终稿",selected:"已选图片",all:"全部版本",original:"无排版底图",pair:"最新版和底图"};
export type Mode=keyof typeof exportModes;
export function chooseImages(slots:Shot[],mode:Mode,selected:string[]){
 return slots.flatMap(slot=>{
  const rows=versions(slot),current=rows[0];
  if(!current)return [];
  const base=rows.find(r=>r.id===current.job.input.baseAssetId)??current;
  const picked=mode==="latest"?[current]:mode==="original"?[base]:mode==="pair"?base===current?[current]:[current,base]:rows.filter(r=>mode==="all"||(mode==="final"?r.id===slot.finalAssetId:selected.includes(r.id)));
  return picked.map(r=>({...r,slot,version:rows.length-rows.indexOf(r)}));
 });
}
export function orderedShots(slots:Shot[],order:string[]){
 const index=new Map(order.map((id,i)=>[id,i]));
 return [...slots].sort((a,b)=>(index.get(a.id)??Infinity)-(index.get(b.id)??Infinity));
}
export function filePart(name:string){
 return Array.from(name.replace(/[<>:"/\\|?*\x00-\x1f]/g,"_").trim()).slice(0,32).join("")||"图片";
}
export type Layer={kind:"text"|"arrow"|"dimension";text:string;color:string;font:string;size:number;x:number;y:number;angle:number;length:number;spacing:number;bold:boolean};
export type Suite={id:string;name:string;brief:string;styles:Layer[][]};
