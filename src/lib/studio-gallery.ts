import "server-only";
import {shotName} from "./delivery";
import {db} from "./db";
import {deletedProductIds} from "./product-deletion";

export async function studioGallery(user:{id:string;role:string}){
  const deleted=await deletedProductIds();
  const rows=await db.product.findMany({where:{id:{notIn:deleted}},select:{
   id:true,sku:true,name:true,category:true,updatedAt:true,createdById:true,
   assets:{where:{type:"photo",deletedAt:null},orderBy:[{sortOrder:"asc"},{createdAt:"asc"}],take:1,select:{id:true}},
   chatMessages:{where:{role:"user"},orderBy:{createdAt:"desc"},take:1,select:{createdAt:true}},
   generationJobs:{orderBy:{updatedAt:"desc"},take:1,select:{updatedAt:true}},
   imagePacks:{where:{isCurrent:true},select:{updatedAt:true,slots:{where:{deletedAt:null},orderBy:{order:"asc"},select:{id:true,slotType:true,finalAssetId:true}}}}
  }});
  // 单独取每个项目最新的有效生成图，避免将任务输入或完整提示词传给列表。
  const covers=await db.asset.findMany({where:{productId:{in:rows.map(row=>row.id)},type:"generated",deletedAt:null},distinct:["productId"],orderBy:[{createdAt:"desc"},{id:"desc"}],select:{id:true,productId:true}});
  const coverByProduct=new Map(covers.map(a=>[a.productId,a.id]));
  const direct=rows.filter(row=>row.sku.startsWith("DIRECT-")&&row.name==="自由生图");
  const titles=direct.length?await db.generationJob.findMany({
   where:{productId:{in:direct.map(p=>p.id)},slot:{deletedAt:null,pack:{isCurrent:true}}},
   orderBy:[{createdAt:"desc"},{id:"desc"}],distinct:["productId"],select:{productId:true,slot:{select:{name:true,goal:true}}}
  }):[];
  const latest=new Map(titles.map(t=>[t.productId,t.slot]));
  const result=rows.map(({createdById,chatMessages,generationJobs,...row})=>{
   const slot=latest.get(row.id),pack=row.imagePacks[0];
   const name=slot?shotName(slot.name,slot.goal):row.name;
   const activity=[row.updatedAt,chatMessages[0]?.createdAt,generationJobs[0]?.updatedAt,pack?.updatedAt];
   const updatedAt=new Date(Math.max(...activity.map(t=>t?.getTime()??0)));
   const coverId=pack?.slots.find(s=>s.slotType==="main")?.finalAssetId??pack?.slots.find(s=>s.finalAssetId)?.finalAssetId??coverByProduct.get(row.id)??row.assets[0]?.id;
   return {...row,name,coverId,updatedAt,canDelete:user.role==="admin"||user.role!=="viewer"&&createdById===user.id};
  });
  return result.sort((a,b)=>b.updatedAt.getTime()-a.updatedAt.getTime()||b.id.localeCompare(a.id));
}
