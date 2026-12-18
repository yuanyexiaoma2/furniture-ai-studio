import "server-only";
import {randomUUID} from "node:crypto";
import type {Prisma} from "@/generated/prisma/client";
import {lockActiveProduct} from "./product-deletion";
import {db} from "./db";
import {json} from "./agent-state";
import {competitorInputSchema,researchEnvelope} from "./visual-reference-rules";
import {StudioError} from "./studio-error";
// 保存、发布与确认用同一把商品锁，外部模型调用始终在锁外完成。
export async function lockCompetitorInputs(tx:Prisma.TransactionClient,productId:string,expected?:string){
 await lockActiveProduct(tx,productId);
 if(expected===undefined)return;
 const row=await tx.product.findUniqueOrThrow({where:{id:productId},select:{visualResearch:true}});
 if(researchEnvelope(row.visualResearch).revision!==expected)throw new StudioError("竞品参考已更新，请按最新资料重新规划",409);
}
export async function saveCompetitorInput(productId:string,raw:unknown){
 const inputs=competitorInputSchema.parse(raw);
 for(const link of inputs.links)if(!/^https?:$/.test(new URL(link).protocol))throw new StudioError("只支持 HTTP/HTTPS 竞品链接");
 const count=await db.asset.count({where:{id:{in:inputs.assetIds},productId,type:"style_ref",deletedAt:null}});
 if(count!==new Set(inputs.assetIds).size)throw new StudioError("竞品截图不属于本产品",400);
 // 缓存和输入一起更新，避免新截图继续复用旧分析。
 await db.$transaction(async tx=>{
  await lockCompetitorInputs(tx,productId);
  await tx.product.update({where:{id:productId},data:{visualResearch:json({inputs,revision:randomUUID(),cache:null})}});
  await tx.agentCard.updateMany({where:{session:{productId},kind:"pack",status:"pending"},data:{status:"cancelled"}});
 });
 return inputs;
}
export async function competitorInput(productId:string){const p=await db.product.findUniqueOrThrow({where:{id:productId}});return researchEnvelope(p.visualResearch).inputs;}
