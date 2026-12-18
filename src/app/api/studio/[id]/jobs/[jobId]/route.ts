import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jobStage } from "@/lib/delivery";
import { studioUser, studioError, StudioError } from "@/lib/studio-api";

// 工具页只读取本人当前任务，避免轮询整个工作台和会话。
export async function GET(request: Request, context: { params: Promise<{id:string;jobId:string}> }) {
  try {
    const user = await studioUser(request);
    const {id:productId, jobId} = await context.params;
    const job = await db.generationJob.findFirst({
      where:{id:jobId, productId, createdById:user.id},
      select:{status:true, externalTaskId:true, provider:true, fallback:true, input:true, error:true, resultAssetIds:true},
    });
    if (!job) throw new StudioError("找不到这次生成任务，请到工作台查看",404);
    const stage = jobStage({...job, accepted:!!job.externalTaskId, input:(job.input??{}) as Record<string,unknown>});
    const id = Array.isArray(job.resultAssetIds) && job.resultAssetIds[0];
    const asset = job.status==="success" && typeof id==="string" ? await db.asset.findFirst({
      where:{id,productId,type:"generated",deletedAt:null}, select:{id:true,width:true,height:true},
    }) : null;
    return NextResponse.json({status:job.status, stage, asset, error:job.status==="failed"?job.error:null},
      {headers:{"Cache-Control":"private, no-store"}});
  } catch (error) {
    return studioError(error,"读取生成进度失败，请重试");
  }
}
