import "server-only";
import {createHash} from "node:crypto";
import type {Prisma} from "@/generated/prisma/client";
import {db} from "./db";
import {conversationImages} from "./generation-references";
import {identityLockSchema,visualPlanSchema,type IdentityLock} from "./visual-plan-rules";

type Session = {id:string;productId:string;settings:unknown;confirmedPack:boolean;confirmedProfileId:string|null};
const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");

// 只检查用户填写的意见，跳过自动附加的整套方案和明确否定的重识别要求。
export function correctsProductIdentity(feedback:string){
 const text=feedback.split("\n已编辑方案：",1)[0].replace(/\s+/g,"");
 return text.split(/[，。；!?！？,;]/).some(part=>{
  if(/(?:不用|无需|别|不必|不要|不需要)(?:再|重新|再次)?(?:分析|识别|核对|检查|读图|看图|看一下实拍|核实)/.test(part))return false;
  if(/(?:重新|再)(?:看图|读图|看一下实拍|识别|核实|核对|检查|分析)(?:一下|一次)?(?:这款|这个|全部|所有)?(?:商品|产品|实拍|结构|材质|尺寸|规格|颜色|原图|图片|$)/.test(part))return true;
  if(/(?:背景|墙面|场景|道具|环境|装饰|光线|配饰)/.test(part)&&!/(?:商品|产品|主体)/.test(part))return false;
  const fact=/(?:产品|商品|主体|实拍|结构|材质|尺寸|规格|部件|颜色|层数|板材|数量|五金|高度|宽度|长度)/;
  return fact.test(part)&&/(?:纠正|修正|更正|认错|看错|有误|错误|错了|不对|实际|应为|应该是|不是|原本是|实为|准确的是)/.test(part)
   || /(?:是|应为).{1,12}不是.{1,12}(?:层|个|件|根|厘米|毫米|cm|mm)/i.test(part)
   || /(?:产品|商品|主体)(?:的)?(?:材质|结构|尺寸|规格|颜色|层数)?(?:是|为).+/.test(part);
 });
}

export async function visualIdentityInputs(client:typeof db|Prisma.TransactionClient,productId:string,settings:unknown,draftRevision:number){
 const excluded=conversationImages(settings).filter(image=>image.role==="reference"||image.role==="source").map(image=>image.assetId);
 const product=await client.product.findUniqueOrThrow({where:{id:productId},select:{name:true,category:true,dimensions:true,materials:true,colors:true,sellingPoints:true,identityTraits:true}});
 const version=await client.productIdentityVersion.findFirst({where:{productId},orderBy:[{savedAt:"desc"},{id:"desc"}],select:{id:true}});
 const photos=await client.asset.findMany({where:{productId,type:"photo",deletedAt:null,id:{notIn:excluded}},orderBy:[{sortOrder:"asc"},{id:"asc"}],select:{id:true,storageKey:true,createdAt:true}});
 const allDocuments=await client.productDocument.findMany({where:{productId,parseStatus:"ready",OR:[{assetId:null},{assetId:{notIn:excluded},asset:{deletedAt:null}}]},orderBy:[{createdAt:"asc"},{id:"asc"}],select:{id:true,assetId:true,storageKey:true,filename:true,text:true,imageType:true,createdAt:true}});
 const {name,category,dimensions,materials,colors,sellingPoints,identityTraits}=product;
 const facts={name,category,dimensions,materials,colors,sellingPoints,confirmedIdentity:identityTraits};
 const photoIds=photos.slice(0,3).map(photo=>photo.id);
 const documents=allDocuments.slice(0,20);
 const supplementIds=documents.flatMap(doc=>doc.assetId&&!photoIds.includes(doc.assetId)?[doc.assetId]:[]).slice(0,3);
 const versionId=version?.id??null;
 const sourcesKey=hash({name,category,dimensions,materials,colors,sellingPoints,draftRevision,photos:photos.map(({id,storageKey})=>[id,storageKey]),documents:allDocuments.map(({id,assetId,storageKey,text,imageType})=>[id,assetId,storageKey,hash(text),imageType])});
 const revision=(settings as {imageReviewRevision?:string}|null)?.imageReviewRevision;
 const key=hash({sourcesKey,versionId,identityTraits,revision});
 return {key,sourcesKey,facts,photoIds,documents,supplementIds,versionId,photos,allDocuments};
}
export type VisualIdentityInputs=Awaited<ReturnType<typeof visualIdentityInputs>>;

function matchingIdentity(raw:unknown,inputs:VisualIdentityInputs){
 const saved=identityLockSchema.safeParse(raw);
 if(!saved.success||saved.data.identityVersionId!==inputs.versionId||saved.data.referenceAssetIds.length!==inputs.photoIds.length)return;
 if(inputs.photoIds.every((id,index)=>saved.data.referenceAssetIds[index]===id))return saved.data;
}

export async function reusableVisualIdentity(session:Session,inputs:VisualIdentityInputs,previousPlan?:unknown){
 const cache=(session.settings as {visualIdentityAnalysis?:{key?:string;identity?:unknown}}|null)?.visualIdentityAnalysis;
 const cached=cache?.key===inputs.key?matchingIdentity(cache.identity,inputs):undefined;
 if(cached)return cached;

 const previous=visualPlanSchema.safeParse(previousPlan);
 if(previous.success&&previous.data.productId===session.productId&&previous.data.identityEvidenceKey===inputs.key){
  return matchingIdentity(previous.data.identityLock,inputs);
 }
 if(!session.confirmedPack||!session.confirmedProfileId)return;
 const pack=await db.imagePack.findFirst({where:{productId:session.productId,isCurrent:true},select:{confirmedPlanId:true}});
 if(!pack?.confirmedPlanId)return;
 const card=await db.agentCard.findFirst({where:{id:pack.confirmedPlanId,sessionId:session.id,kind:"pack",status:"executed"},select:{data:true}});
 const data=card?.data as {confirmedVisualPlan?:unknown}|undefined;
 const confirmed=visualPlanSchema.safeParse(data?.confirmedVisualPlan);
 if(!confirmed.success||confirmed.data.productId!==session.productId)return;
 const plan=confirmed.data;
 const identity=matchingIdentity(plan.identityLock,inputs);
 if(!identity)return;
 if(plan.identityEvidenceKey!==undefined)return plan.identityEvidenceKey===inputs.key?identity:undefined;

 // 旧记录没有资料指纹。只在已确认版本相同、实拍完整匹配且没有补充资料的情况下沿用。
 const analyzedAt=Date.parse(plan.createdAt);
 if(!Number.isFinite(analyzedAt)||inputs.photos.length!==inputs.photoIds.length||inputs.photos.some(photo=>photo.createdAt.getTime()>analyzedAt))return;
 if(inputs.allDocuments.some(doc=>!doc.assetId||!inputs.photoIds.includes(doc.assetId)||doc.createdAt.getTime()>analyzedAt))return;
 return identity;
}

export async function saveVisualIdentity(sessionId:string,key:string,identity:IdentityLock){
 // 只更新本地缓存字段，避免覆盖会话中同时保存的模型和参考图设置。
 await db.$executeRaw`UPDATE "AgentSession" SET settings = settings || ${JSON.stringify({visualIdentityAnalysis:{key,identity}})}::jsonb WHERE id = ${sessionId}`;
}
