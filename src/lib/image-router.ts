import "server-only";
import {requestFromGenerationInput} from "./generation-references";
import {imageRouteCandidates} from "./image-models";
import { db } from "./db";
import { routeCall, candidatesFor, gatewayConfigured } from "./gateway-router";
import { databaseCircuit } from "./gateway-circuit";
import { imageProvider } from "./gateway-providers";
import { GatewayError, ImageTaskFailure,ImageResultTransferFailure, gatewayException,switchableGatewayFailure } from "./gateway-error";
import { saveGenerationResult } from "./save-generation-result";
import type { ImageGeneration, ImageRequest, ImageProvider } from "./image-provider";
import type { LogicalModel, ModelCandidate } from "./models.config";
import type { Prisma } from "@/generated/prisma/client";
import { estimateImageUsd, costFields, imageAttemptTotals } from "./gateway-cost";
import { assertUsdQuota } from "./quota";
import { ReferenceImageFailure } from "./kie-http";
import { lockGenerationAttempt } from "./generation-attempt";

export async function submitGatewayJob(id: string, factory = imageProvider) {
  const claimed = await db.generationJob.updateMany({ where: { id, status: "pending" }, data: { status: "running", startedAt: new Date(), workerInstanceId: process.env.GENERATION_WORKER_INSTANCE_ID ?? "manual-test" } });
  if (!claimed.count) return;
  await generate(id, factory);
}
async function generate(id: string, factory: (candidate: ModelCandidate) => ImageProvider, alreadyFallback = false) {
  const job = await db.generationJob.findUniqueOrThrow({ where: { id }, include: { attempts: true } });
  if (job.status !== "running") return;
  const input:Record<string,unknown> = {...job.input as Record<string, unknown>,chargeSuccessfulAttemptOnly:true};
  const request: ImageRequest = requestFromGenerationInput(input);
  const assets = await db.asset.findMany({ where: { id: { in: request.referenceImages.map(p => p.id) } }, select: { id:true, width: true, height: true } });
  const photos=assets.map(asset=>{const expansion=request.referenceImages.find(r=>r.id===asset.id)?.expansion;return expansion?{...asset,width:expansion.width,height:expansion.height}:asset;});
  let activeAttempt: string | undefined,upstreamSucceeded=false;
  try {
    const routed = await routeCall<ImageGeneration>({ logical: job.logicalModel as LogicalModel, circuit: databaseCircuit, alreadyFallback:alreadyFallback||job.attempts.some(a=>a.provider==="kie"&&a.status==="failed"), probe: typeof input.testProvider === "string", isSuccessful: result => result.kind === "done",
      previousErrors: job.attempts.filter(a => a.status === "failed" && a.error).map(a => a.error!), previousProvider: job.provider === "zenmux" ? "zenmux" : "kie",
      candidates: input.selectedCandidate ? imageRouteCandidates(input.selectedCandidate as ModelCandidate) : typeof input.testProvider === "string" ? candidatesFor("scene-main").filter(c => c.provider === input.testProvider) : undefined,
      excluded: job.attempts.map(a => `${a.provider}:${a.model}`), configured: gatewayConfigured,
      async call(candidate) {
        try{const result=await factory(candidate).generate(request);upstreamSucceeded=true;return result;}
        catch(error){if(error instanceof ReferenceImageFailure)throw new GatewayError(candidate.provider,error.message,502,true,false);throw error;}
      },
      hooks: {
        async start(candidate, fallback) {
          activeAttempt = await db.$transaction(async tx => {
            const current = await tx.generationJob.findUniqueOrThrow({ where: { id } });
            if(current.status!=="running"||current.startedAt?.getTime()!==job.startedAt?.getTime())throw new Error("任务已经切换，停止旧请求提交");
            const estimate = estimateImageUsd(candidate, request.resolution, request.prompt, photos);
            const reservation = estimate;
            const failures=await tx.generationAttempt.findMany({where:{jobId:id,status:"failed"},select:{error:true}});
            await assertUsdQuota(tx, current.createdById, reservation, { jobId: id });
            const claimed = await tx.generationJob.updateMany({ where: { id, status: "running", startedAt:job.startedAt }, data: { provider: candidate.provider, model: candidate.model, fallback, reservedUsd: reservation, externalTaskId: null, error: null, input: { ...(current.input as object), chargeSuccessfulAttemptOnly:true,submissionAttempted: true,...(fallback?{switchReason:failures.map(a=>a.error).filter(Boolean).join("；")||String(input.switchReason??"KIE调用失败，切换同款ZenMux")}:{}) } as Prisma.InputJsonValue } });
            if (!claimed.count) throw new Error("任务已结束，停止提交");
            return (await tx.generationAttempt.create({ data: { jobId: id, provider: candidate.provider, model: candidate.model, fallback, costUsd: estimate, costEstimated: true } })).id;
          });
          return activeAttempt;
        },
        async success(attemptId, result, duration) { await complete(id, activeAttempt ?? attemptId, result, duration); },
        async failure(attemptId, error, durationMs) {
          attemptId = activeAttempt ?? attemptId;
          await db.$transaction(async tx=>{
            const active=await lockGenerationAttempt(tx,id,attemptId);
            if(!active)return;
            const {attempt,job:current}=active;
            await tx.generationAttempt.update({ where: { id: attemptId }, data: { status: "failed", durationMs, error: error.message+(error.uncertain?"；原请求扣费状态未确定，保留上游审计供核对":""), completedAt: new Date(), ...costFields(error.cost, error.status < 500 && error.status !== 429 ? 0 : Number(attempt.costUsd ?? 0)), externalGenerationId: error.externalGenerationId, ...(attempt.provider === "zenmux" ? { billingState: error.externalGenerationId ? "pending" : "unavailable", nextBillingAt: error.externalGenerationId ? new Date(Date.now() + 5 * 60_000) : null } : {}) } });
            await tx.generationJob.update({where:{id},data:{reservedUsd:0,costUsd:0,costEstimated:false,...(error.uncertain?{input:{...(current.input as object),submissionAttempted:true,uncertainCharge:true} as Prisma.InputJsonValue}:{})}});
          });
        },
      },
    });
    if (routed.fallback && routed.warnings.length) await db.generationJob.updateMany({ where: { id, startedAt:job.startedAt, provider:routed.candidate.provider, model:routed.candidate.model, status:{in:["running","success"]} }, data: { error: `已自动切换备用线路：${routed.warnings.join('；')}` } });
  } catch (error) {
    if (activeAttempt) await db.generationAttempt.updateMany({ where: { id: activeAttempt, status: "running" }, data: { status: "failed", completedAt: new Date(), error: "调用或结果转存失败，请核对网关记录" } });
    if(upstreamSucceeded){await failGatewayJob(id,new GatewayError(job.provider==="zenmux"?"zenmux":"kie","上游已接受请求或返回图片，本地保存失败；未再次付费提交",500,false,true),activeAttempt);return;}
    const failure=gatewayException(job.provider==="zenmux"?"zenmux":"kie",error);
    if(switchableGatewayFailure(failure)&&await retryOnce(id,factory,activeAttempt))return;
    await failGatewayJob(id, error, activeAttempt);
  }
}
async function retryOnce(id:string,factory:(candidate:ModelCandidate)=>ImageProvider,attemptId?:string){
 const decision=await db.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM "GenerationJob" WHERE id=${id} FOR UPDATE`;
  if(attemptId&&!await lockGenerationAttempt(tx,id,attemptId,["failed"]))return "handled";
  const current=await tx.generationJob.findUniqueOrThrow({where:{id},include:{attempts:true}}),input=current.input as Record<string,unknown>;
  if(current.status!=="running")return "handled";
  const route=input.selectedCandidate?imageRouteCandidates(input.selectedCandidate as ModelCandidate):candidatesFor(current.logicalModel as LogicalModel);
  if(input.kieResultReady||input.testProvider||Number(input.autoRetryCount??0)>=1||current.attempts.some(a=>a.provider==="zenmux")||!current.attempts.some(a=>a.provider==="kie"&&a.status==="failed")||!route.some(c=>c.provider==="zenmux"&&gatewayConfigured(c.provider)))return "unavailable";
  // 先原子认领回退，再由统一入口认领提交；超时扫描不能再次认领旧任务。
  await tx.generationJob.update({where:{id},data:{status:"pending",deadlineAt:new Date(Date.now()+10*60_000),input:{...input,autoRetryCount:1,chargeSuccessfulAttemptOnly:true} as Prisma.InputJsonValue,externalTaskId:null,nextPollAt:null,error:"KIE失败，正在切换同款ZenMux一次"}});
  return "retry";
 });
 if(decision==="retry")await submitGatewayJob(id,factory);
 return decision!=="unavailable";
}
async function complete(jobId: string, attemptId: string, result: ImageGeneration, duration: number) {
  if (result.kind === "pending") {
    return db.$transaction(async tx=>{
      const active=await lockGenerationAttempt(tx,jobId,attemptId);
      if(!active)return false;
      await tx.generationAttempt.update({ where: { id: attemptId }, data: { status: "pending", externalTaskId: result.taskId, durationMs: duration } });
      await tx.generationJob.update({ where: { id: jobId }, data: { externalTaskId: result.taskId, nextPollAt: new Date(Date.now() + 5000), input: { ...(active.job.input as object), ...result.requestInput, pollStage:null, polledAt:null, uncertainCharge: true } as Prisma.InputJsonValue } });
      return true;
    });
  }
  const active=await db.$transaction(async tx=>{
    const current=await lockGenerationAttempt(tx,jobId,attemptId);
    if(!current)return null;
    await tx.generationJob.update({where:{id:jobId},data:{input:{...(current.job.input as object),uncertainCharge:true,...(current.job.provider==="kie"?{kieResultReady:true}:{})}}});
    return current;
  });
  if(!active)return false;
  const {job,attempt}=active;
  await saveGenerationResult(jobId, result.images, { attemptId, durationMs: attempt.status === "pending" ? Date.now() - attempt.createdAt.getTime() : duration, cost: result.cost, estimateUsd: Number(attempt.costUsd ?? job.reservedUsd), usage: result.usage, externalGenerationId: result.externalGenerationId });
  return true;
}
export async function pollGatewayJob(id: string, factory = imageProvider) {
  const job = await db.generationJob.findUnique({ where: { id }, include: { attempts: { orderBy: { createdAt: "desc" }, take: 1 } } });
  if (!job || job.status !== "running" || !job.externalTaskId) return;
  const selected=(job.input as Record<string,unknown>).selectedCandidate as ModelCandidate|undefined;
  const candidate=(selected?imageRouteCandidates(selected):candidatesFor(job.logicalModel as LogicalModel)).find(c=>c.provider===job.provider&&c.model===job.model);
  const attempt = job.attempts[0];
  if (!attempt) return;
  if (!candidate) { await failGatewayJob(id, new Error("任务使用的模型配置已移除"),attempt.id); return; }
  let result: ImageGeneration;
  let generated = (job.input as Record<string,unknown>).kieResultReady === true;
  try {
    result = await factory(candidate).poll!(job.externalTaskId, async () => {
      if (generated) return;
      generated = true;
      await db.$transaction(async tx => {
        const active = await lockGenerationAttempt(tx,id,attempt.id);
        if (!active) throw new Error("已切换任务，停止下载旧结果");
        await tx.generationJob.update({where:{id},data:{input:{...(active.job.input as object),kieResultReady:true}}});
      });
    });
  }
  catch (error) {
    if (generated || error instanceof ImageResultTransferFailure) {
      await scheduleRetry(id,attempt.id,"KIE 已生成，正在重试原结果下载或转存，不会重新生图",true);
      return;
    }
    if(error instanceof ReferenceImageFailure){if(!await finishFailedAttempt(attempt.id,error))return;if(!await retryOnce(id,factory,attempt.id))await failGatewayJob(id,error,attempt.id);return;}
    const failure = gatewayException(candidate.provider, error);
    // 已成功图片的下载/转存只重试原结果，不能再生成；网关查询故障按要求切同款一次。
    if(!await finishFailedAttempt(attempt.id, error))return;
    if (switchableGatewayFailure(failure)) {
      await databaseCircuit.failure(candidate.provider);
      if(!await retryOnce(id,factory,attempt.id))await failGatewayJob(id,failure,attempt.id);
    }
    else await failGatewayJob(id, new GatewayError(candidate.provider, `${failure.message}；未自动切换`, failure.status, false),attempt.id);
    return;
  }
  if (result.kind === "pending") { await scheduleRetry(id,attempt.id,null,generated,result.stage); return; }
  try { if(await complete(id, attempt.id, result, Date.now() - attempt.createdAt.getTime()))await databaseCircuit.success(candidate.provider); }
  catch { await scheduleRetry(id, attempt.id, "结果转存暂时失败，正在重试原任务；不会再次提交付费生成",true); }
}
async function scheduleRetry(id: string, attemptId: string, error: string | null = null, generated = false, stage?:string) {
  await db.$transaction(async tx=>{
    const active=await lockGenerationAttempt(tx,id,attemptId);
    if(!active)return;
    await tx.generationJob.update({where:{id},data:{nextPollAt:new Date(Date.now()+5000),error,...(generated||stage?{input:{...(active.job.input as object),...(generated?{kieResultReady:true}:{}),pollStage:stage??null,polledAt:new Date().toISOString()}}:{})}});
  });
}
async function finishFailedAttempt(id: string, error: unknown) {
  const attempt = await db.generationAttempt.findUniqueOrThrow({ where: { id } });
  return db.$transaction(async tx=>{
  const active=await lockGenerationAttempt(tx,attempt.jobId,id);
  if(!active)return false;
  const cost = error instanceof ReferenceImageFailure ? error.cost : (error as { cost?: import("./image-provider").GatewayCost }).cost;
  const detail = gatewayException(attempt.provider === "zenmux" ? "zenmux" : "kie", error);
  await tx.generationAttempt.update({ where: { id }, data: { status: "failed", completedAt: new Date(), durationMs: Date.now() - attempt.createdAt.getTime(), error: detail.message+(detail.uncertain?"；原请求扣费状态未确定，保留上游审计供核对":""), ...costFields(cost, attempt.externalTaskId || detail.uncertain || error instanceof ReferenceImageFailure || error instanceof ImageTaskFailure ? Number(attempt.costUsd ?? 0) : 0) } });
  const {job}=active;
  if((job.input as Record<string,unknown>).chargeSuccessfulAttemptOnly){const attempts=await tx.generationAttempt.findMany({where:{jobId:job.id}});await tx.generationJob.update({where:{id:job.id},data:{reservedUsd:0,...imageAttemptTotals(job.input as Record<string,unknown>,attempts)}});}
  return true;
  });
}
async function failGatewayJob(id: string, error: unknown, attemptId?:string) {
  await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "GenerationJob" WHERE id = ${id} FOR UPDATE`;
    if(attemptId&&!await lockGenerationAttempt(tx,id,attemptId,["running","pending","failed"]))return;
    const job = await tx.generationJob.findUniqueOrThrow({ where: { id } });
    if (job.status !== "running") return;
    const detail = gatewayException(job.provider === "zenmux" ? "zenmux" : "kie", error);
    const input = job.input as Record<string, unknown>;
    if(input.chargeSuccessfulAttemptOnly){await tx.generationJob.update({where:{id},data:{status:"failed",completedAt:new Date(),reservedUsd:0,costUsd:0,credits:null,costEstimated:false,error:detail.message+"；本次生成未成功，失败预留已释放；上游尝试记录保留供审计"}});return;}
    const release = !input.uncertainCharge && !detail.uncertain;
    const sum = await tx.generationAttempt.aggregate({ where: { jobId: id }, _sum: { costUsd: true, credits: true } });
    const estimated = Boolean(await tx.generationAttempt.findFirst({ where: { jobId: id, costEstimated: true } })) || sum._sum.costUsd === null && !release;
    await tx.generationJob.update({ where: { id }, data: { status: "failed", completedAt: new Date(), reservedUsd: release || !estimated ? 0 : job.reservedUsd, costUsd: sum._sum.costUsd ?? (release ? 0 : job.reservedUsd), credits: sum._sum.credits, costEstimated: estimated, error: `${error instanceof Error ? error.message : detail.message}；${!estimated ? '实际美元消耗已记录' : release ? '美元配额预留已释放' : '扣费状态未确定，美元预估保留，请管理员核对网关账单'}` } });
  });
}
