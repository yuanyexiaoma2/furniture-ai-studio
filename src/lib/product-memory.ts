import "server-only";
import {createHash} from "node:crypto";
import {db} from "./db";
import {profileFields,profileSchema} from "./profile-rules";
import {reusableVisualIdentity,visualIdentityInputs,type VisualIdentityInputs} from "./visual-identity";

type Session = {id:string;productId:string;createdById:string;settings:unknown;draftRevision:number;profileDraft:unknown;confirmedProfileId:string|null;confirmedPack:boolean};
type Evidence = {images:Record<string,string>;documents:Record<string,string>;summary:string};
type MemorySettings = {productEvidence?:Evidence[];photoAngles?:Record<string,string>};
const fingerprint=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const short=(s:string,n:number)=>s.length<=n?s:s.slice(0,Math.floor(n*.7))+"…"+s.slice(-Math.ceil(n*.3));

// 历史只保留用户要求的短摘录，当前请求原样发送，不复播旧工具调用或供应商签名。
export function requestHistory(texts:string[]){
 const [latest,...older]=texts;
 const seen=new Set([latest?.trim()]);
 return [latest,...older.slice(0,19).flatMap(text=>{
  const key=text.trim();
  if(!key||seen.has(key))return [];
  seen.add(key);
  return [short(key.replace(/\s+/g," "),80)];
 })].filter(Boolean);
}
export function profileDigest(raw:unknown){
 const parsed=profileSchema.safeParse(raw);
 if(!parsed.success)return {};
 return Object.fromEntries(profileFields.flatMap(field=>{
  const {value,status,conflicts}=parsed.data[field];
  return value||conflicts.length?[[field,{value:short(value,320),status,conflicts:conflicts.map(c=>short(c.value,100))}]]:[];
 }));
}
export function materialKeys(inputs:VisualIdentityInputs){
 const images=new Map(inputs.photos.map(p=>[p.id,fingerprint([p.id,p.storageKey,p.createdAt])]));
 const documents=new Map<string,string>();
 for(const doc of inputs.allDocuments){
  const key=fingerprint([doc.id,doc.storageKey,doc.text,doc.imageType,doc.assetId,doc.createdAt]);
  if(doc.assetId)images.set(doc.assetId,fingerprint([images.get(doc.assetId),key]));
  else documents.set(doc.id,key);
 }
 return {images,documents};
}
export function evidenceFor(inputs:VisualIdentityInputs,ids:string[],docIds:string[],summary:string):Evidence{
 const keys=materialKeys(inputs);
 return {images:Object.fromEntries([...keys.images].filter(([id])=>ids.includes(id))),
  documents:Object.fromEntries([...keys.documents].filter(([id])=>docIds.includes(id))),summary:short(summary.trim(),2400)};
}
export function validEvidence(inputs:VisualIdentityInputs,settings:unknown){
 const keys=materialKeys(inputs);
 // 多图联合结论必须仍有完整依据，不能把已删除或改为风格参考的图继续当作产品事实。
 return ((settings as MemorySettings|null)?.productEvidence??[]).filter(group=>
  group.summary&&Object.entries(group.images).every(([id,key])=>keys.images.get(id)===key)
  &&Object.entries(group.documents).every(([id,key])=>keys.documents.get(id)===key));
}
export async function rememberEvidence(sessionId:string,inputs:VisualIdentityInputs,ids:string[],docIds:string[],summary:string,refresh=false){
 const entry=evidenceFor(inputs,ids,docIds,summary);
 if(!entry.summary||!Object.keys(entry.images).length&&!Object.keys(entry.documents).length)return;
 await db.$transaction(async tx=>{
  const [session]=await tx.$queryRaw<{settings:unknown}[]>`SELECT settings FROM "AgentSession" WHERE id=${sessionId} FOR UPDATE`;
  const keep=validEvidence(inputs,session.settings).filter(group=>
   !Object.keys(group.images).some(id=>entry.images[id])&&!Object.keys(group.documents).some(id=>entry.documents[id]));
  const patch=JSON.stringify({productEvidence:[...keep,entry],...(refresh?{imageReviewRevision:fingerprint(entry)}:{})});
  await tx.$executeRaw`UPDATE "AgentSession" SET settings=settings || ${patch}::jsonb WHERE id=${sessionId}`;
 });
}

export function directProductIds(inputs:VisualIdentityInputs,jobs:{input:unknown}[]){
 const photos=new Set(inputs.photos.map(p=>p.id));
 if(!inputs.facts.confirmedIdentity?.trim())return [];
 return [...new Set(jobs.flatMap(job=>{
  const input=job.input as {generationMode?:string;referenceUsage?:{assetId:string;role:string}[]};
  return input?.generationMode==="direct"?(input.referenceUsage??[]).filter(r=>r.role==="product"&&photos.has(r.assetId)).map(r=>r.assetId):[];
 }))];
}
export async function productMemory(session:Session,inputs?:VisualIdentityInputs){
 const data=inputs??await visualIdentityInputs(db,session.productId,session.settings,session.draftRevision);
 const keys=materialKeys(data),profile=profileDigest(session.profileDraft);
 const observations=validEvidence(data,session.settings);
 const covered=new Map<string,string>(),docs=new Set<string>();
 for(const group of observations){
  for(const id of Object.keys(group.images))covered.set(id,group.summary);
  for(const id of Object.keys(group.documents))docs.add(id);
 }
 const identity=await reusableVisualIdentity(session,data);
 if(identity){
  for(const id of [...data.photoIds,...data.supplementIds])covered.set(id,identity.traits);
  for(const doc of data.documents)if(!doc.assetId)docs.add(doc.id);
 }
 const settings=session.settings as MemorySettings|null;
 const previouslyTracked=new Set(settings?.productEvidence?.flatMap(group=>Object.keys(group.images)));
 const legacy=(id:string)=>!covered.has(id)&&!previouslyTracked.has(id);
 // 兼容旧版工具记录。只接受真实成功、有文字分析且所有图片仍是本产品资料的结果。
 if([...keys.images.keys()].some(legacy)){
  const previous=await db.agentToolCall.findMany({where:{sessionId:session.id,name:"view_images",status:"success"},select:{result:true},orderBy:{createdAt:"desc"},take:30});
  for(const {result} of previous){
   const view=result as {images?:string[];analysis?:string;reused?:string[]}|null;
   if(!view?.analysis?.trim()||view.reused||!view.images?.length||!view.images.every(id=>keys.images.has(id)&&!previouslyTracked.has(id)))continue;
   for(const id of view.images)if(!covered.has(id))covered.set(id,short(view.analysis,1800));
  }
 }
 // 旧工作台中已识别的实拍只在仍有产品档案与对应角度记录时复用。
 if(Object.keys(profile).length){
  for(const photo of data.photos)if(settings?.photoAngles?.[photo.id]&&legacy(photo.id))covered.set(photo.id,"已有识别档案："+JSON.stringify(profile));
 }
 // 独立生图项目可以沿用用户记录的外观和同一会话明确绑定的实拍。只作为文字资料，不能冒充读图成功或人工确认。
 const recordedIds:string[]=[];
 if(data.facts.confirmedIdentity?.trim()&&data.photos.some(p=>legacy(p.id))){
  const jobs=await db.generationJob.findMany({where:{productId:session.productId,createdById:session.createdById,sessionId:session.id,status:"success",input:{path:["generationMode"],equals:"direct"}},select:{input:true},orderBy:{createdAt:"desc"},take:30});
  for(const id of directProductIds(data,jobs))if(legacy(id)){
   recordedIds.push(id);
   covered.set(id,"沿用项目外观文字，未经本次读图核实："+data.facts.confirmedIdentity);
  }
 }
 const missing=[...keys.images.keys()].filter(id=>!covered.has(id));
 const unread=[...keys.documents.keys()].filter(id=>!docs.has(id));
 const summary={profile,traits:identity?.traits??data.facts.confirmedIdentity,recordedIds,knownImageIds:[...covered.keys()],missingImageIds:missing,unreadDocumentIds:unread,
  observations:[...new Set(covered.values())].filter(text=>text!==identity?.traits&&!text.startsWith("沿用项目外观文字")&&!text.startsWith("已有识别档案")).map(text=>short(text,480)).slice(-4)};
 return {sessionId:session.id,inputs:data,covered,unread,summary};
}

export function splitImageRequest(ids:string[],covered:Map<string,string>,refresh:boolean,reviewed:Set<string>){
 const requested=[...new Set(ids)];
 const fresh=requested.filter(id=>!covered.has(id)||refresh&&!reviewed.has(id));
 const reused=requested.filter(id=>!fresh.includes(id));
 return {fresh,reused,summaries:[...new Set(reused.map(id=>covered.get(id)!))]};
}
