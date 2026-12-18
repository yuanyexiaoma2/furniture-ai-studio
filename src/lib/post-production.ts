import "server-only";
import {createHash,randomUUID} from "node:crypto";
import {z} from "zod";
import {db} from "./db";
import {json} from "./agent-state";
import {lockActiveProduct} from "./product-deletion";
import {StudioError} from "./studio-error";
import {inspectPhoto,putObject,deleteObject} from "./storage";
import {conversationImages} from "./generation-references";

const layer=z.object({
 kind:z.enum(["text","arrow","dimension"]),text:z.string().max(500),font:z.enum(["Georgia","Arial","Microsoft YaHei","Times New Roman","Verdana"]),
 color:z.string().regex(/^#[0-9a-f]{6}$/i),size:z.number().min(1).max(18),x:z.number().min(0).max(100),y:z.number().min(0).max(100),
 angle:z.number().min(-180).max(180),length:z.number().min(5).max(100),spacing:z.number().min(-1).max(3),bold:z.boolean()
});
const layers=z.array(layer).max(40);
const name=z.string().trim().min(1).max(80);
const change=z.discriminatedUnion("action",[
 z.object({action:z.literal("rename"),slotId:z.string(),name}),
 z.object({action:z.literal("template"),name,brief:z.string().trim().min(1).max(14000),styles:z.array(layers).max(60)}),
 z.object({action:z.literal("classify"),ids:z.array(z.string()).min(1).max(15),purpose:z.enum(["场景与布景","文字排版","尺寸与比例","材质与细节","暂不参考"])})
]);
export async function saveProductionChange(productId:string,userId:string,raw:unknown){
 const c=change.parse(raw);
 return db.$transaction(async tx=>{
  await lockActiveProduct(tx,productId);
  if(c.action==="rename"){
   const result=await tx.imageSlot.updateMany({where:{id:c.slotId,pack:{productId,isCurrent:true},deletedAt:null},data:{name:c.name}});
   if(!result.count)throw new StudioError("当前图位不可用",409);
   await tx.imagePack.updateMany({where:{productId,isCurrent:true},data:{updatedAt:new Date()}});
   return {ok:true};
  }
  if(c.action==="template"){
   const id="suite:"+randomUUID();
   await tx.studioLibraryEntry.create({data:{id,kind:"suite_template",name:c.name,data:json({ownerId:userId,brief:c.brief,styles:c.styles})}});
   return {id};
  }
  const assets=await tx.asset.findMany({where:{id:{in:c.ids},type:{in:["style_ref","white_bg"]},productId,deletedAt:null}});
  if(assets.length!==c.ids.length)throw new StudioError("请选择当前项目有效的辅助资料");
  const where={productId_createdById:{productId,createdById:userId}};
  const {id}=await tx.agentSession.findUniqueOrThrow({where});
  await tx.$queryRaw`SELECT id FROM "AgentSession" WHERE id=${id} FOR UPDATE`;
  const session=await tx.agentSession.findUniqueOrThrow({where}),roles=new Map(conversationImages(session.settings).map(a=>[a.assetId,a]));
  for(const assetId of c.ids)roles.set(assetId,{assetId,role:c.purpose==="暂不参考"?"source":"reference",purpose:c.purpose,mode:"prompt_only"});
  await tx.agentSession.update({where,data:{settings:json({...session.settings as object,conversationImages:[...roles.values()]})}});
  return {ok:true};
 });
}
export async function saveLocalVersion(productId:string,userId:string,form:FormData){
 const sourceAssetId=z.string().min(1).parse(form.get("assetId"));
 const postKind=z.enum(["typeset","import"]).parse(form.get("kind"));
 const artwork=postKind==="typeset"?layers.min(1).parse(JSON.parse(String(form.get("layers")))):[];
 const file=form.get("file");
 if(!(file instanceof File))throw new StudioError("请选择成品图片");
 const bytes=Buffer.from(await file.arrayBuffer()),meta=await inspectPhoto(bytes);
 const digest=createHash("sha256").update(JSON.stringify([productId,userId,sourceAssetId,postKind,artwork])).update(bytes).digest("hex");
 const key="products/"+productId+"/production/"+randomUUID()+"."+meta.extension;
 await putObject(key,bytes,meta.mime);
 let saved=false;
 try{
  const result=await db.$transaction(async tx=>{
   await lockActiveProduct(tx,productId);
   const parent=await tx.generationJob.findFirst({where:{productId,status:"success",slot:{deletedAt:null,pack:{isCurrent:true,productId}},resultAssetIds:{array_contains:[sourceAssetId]}}});
   const base=await tx.asset.findFirst({where:{id:sourceAssetId,productId,type:"generated",deletedAt:null}});
   if(!parent||!base)throw new StudioError("请重新选择当前项目中的原图",409);
   const old=await tx.generationJob.findFirst({where:{productId,slotId:parent.slotId,createdById:userId,input:{path:["postDigest"],equals:digest}}});
   if(old)return {assetId:(old.resultAssetIds as string[])[0],duplicate:true};
   const src=parent.input as Record<string,unknown>;
   const input:Record<string,unknown>={sourceAssetId,sourceJobId:parent.id,postKind,postDigest:digest,layers:artwork,baseAssetId:postKind==="typeset"&&src.postKind==="typeset"?src.baseAssetId:sourceAssetId};
   // 仅继承编辑所需的来源和身份，不复制上游任务、请求编号、费用或重试状态。
   for(const field of ["referenceUsage","referenceAssetIds","promptReferences","referenceLimit","omittedReferences","appearanceChange","generationMode","visualPlan","identityTraits","identityVersionId","editCount","basePrompt","sceneIntent","prompt","aspect_ratio","resolution"])input[field]=src[field];
   const asset=await tx.asset.create({data:{productId,createdById:userId,type:"generated",storageKey:key,width:meta.width,height:meta.height}});
   await tx.generationJob.create({data:{productId,slotId:parent.slotId,logicalModel:"postprocess",createdById:userId,status:"success",provider:"local",model:postKind,costUsd:0,input:json(input),resultAssetIds:[asset.id],completedAt:new Date()}});
   return {assetId:asset.id,duplicate:false};
  });
  saved=!result.duplicate;
  return result;
 }finally{if(!saved)await deleteObject(key).catch(()=>undefined);}
}