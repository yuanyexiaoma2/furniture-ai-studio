import "server-only";
import {visualPlanSchema,visualSlotSchema,composeIdentityLock,composeVisualSlot,wrapImagePrompt,sanitizePrompt,referenceAdaptationChanged} from "./visual-plan-rules";
import { fromPrisma } from "pg-boss";
import { db } from "@/lib/db";
import { getBoss, SUBMIT_QUEUE, workerIsReady, MAX_JOB_MS } from "@/lib/generation-queue";
import { IMAGE_DEFAULTS, sceneAspectRatios, sceneResolutions, type SceneAspectRatio, type SceneResolution } from "@/lib/models.config";
import {validateImageSelection} from "./image-model-input";
import {selectGenerationReferences,referencePurposePrompt,inheritedReferences,type SlotReference} from "./generation-references";
import { estimateImageUsd } from "./gateway-cost";
import { configuredCandidate, assertUsdQuota, monthlySpendUsd } from "./quota";
export { quotaMonth } from "./quota";
import { candidatesFor, gatewayConfigured } from "./gateway-router";
import { buildScenePrompt } from "@/prompts/scene";
import { buildEditPrompt } from "@/prompts/edit";
import { StudioError } from "@/lib/studio-error";
import type { Prisma } from "@/generated/prisma/client";
import type { ModelCandidate } from "./models.config";
import { validateExpansion, expansionAspectRatio, type Expansion } from "./expansion-rules";
import {appearanceChangeSchema,appearanceInstruction,type AppearanceChange} from "./appearance-change";
import {directReferenceSnapshot,directReferencePrompt} from "./direct-image-rules";
import {assertProductActive} from "./product-deletion";
import {storedPhotoSize} from "./storage";

// 单张与图包共用身份冻结、参考图和事务入队，批次负责一次性校验总配额。
export async function prepareSceneInput(tx: Prisma.TransactionClient, productId: string, intent: string, aspectRatio: SceneAspectRatio, candidate: ModelCandidate, resolution: SceneResolution = "2K", frozen?:unknown) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${productId}, 0))`;
  const product = await tx.product.findUnique({ where: { id: productId }, include: { assets: { where: { type: "photo", deletedAt: null }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }], take: 3 } } });
  if (!product) throw new StudioError("商品不存在", 404);
  if (product.assets.length < 1) throw new StudioError("没有原始实拍，无法保持产品外观；请先上传至少1张实拍");
  if(!frozen)throw new StudioError("请先规划并确认视觉方案，再生成图位",409);
  const snapshot=frozen as {plan:unknown;slot:unknown;confirmationCardId?:string},plan=visualPlanSchema.parse(snapshot.plan),slot=visualSlotSchema.parse(snapshot.slot);
  if(plan.productId!==productId||!plan.slots.some(s=>s.key===slot.key&&JSON.stringify(s)===JSON.stringify(slot)))throw new StudioError("图位快照无效，请重新确认方案",409);
  if(referenceAdaptationChanged(slot))throw new StudioError("参考图已更换，请重新适配画面描述",409);
  if(slot.slotType==="main"&&resolution==="1K")throw new StudioError("亚马逊主图长边需至少2000像素，请选择2K或4K");
  const refs=await tx.asset.findMany({where:{id:{in:plan.identityLock.referenceAssetIds},productId,type:"photo",deletedAt:null}});
  if(refs.length!==plan.identityLock.referenceAssetIds.length)throw new StudioError("方案参考图已变更，请重新规划",409);
  const orderedRefs=plan.identityLock.referenceAssetIds.map(id=>refs.find(a=>a.id===id)!);
  const styles=slot.references??[],styleAssets=await tx.asset.findMany({where:{id:{in:styles.map(r=>r.assetId)},productId,type:{not:"mask"},deletedAt:null}});
  if(styleAssets.length!==styles.length)throw new StudioError("图位参考图已删除或不属于本产品，请重新确认方案",409);
  const referenceSnapshot=selectGenerationReferences(candidate,orderedRefs.map(a=>a.id),styles);
  const all=[...orderedRefs,...styleAssets],selectedRefs=referenceSnapshot.referenceAssetIds.map(id=>all.find(a=>a.id===id)!);
  const basePrompt=sanitizePrompt(buildScenePrompt(composeIdentityLock(plan.identityLock),composeVisualSlot(slot)),[product.id,product.sku,...plan.libraryIds,...plan.identityLock.referenceAssetIds,...styles.map(r=>r.assetId)]);
  const prompt = wrapImagePrompt(basePrompt+"\n"+referencePurposePrompt(referenceSnapshot.referenceUsage),[product.id,product.sku,...plan.libraryIds,...plan.identityLock.referenceAssetIds,...styles.map(r=>r.assetId)]);
  if (prompt.length > 20000) throw new StudioError("组合后的提示词不能超过 20000 字符");
  validateImageSelection(candidate,resolution,aspectRatio,prompt,selectedRefs.length);
  const version = plan.identityLock.identityVersionId?await tx.productIdentityVersion.findUnique({where:{id:plan.identityLock.identityVersionId}}):null;
  return { estimate: estimateImageUsd(candidate, resolution, prompt, selectedRefs), input: { prompt,basePrompt,...referenceSnapshot, visualPlan:JSON.parse(JSON.stringify({plan,slot,confirmationCardId:snapshot.confirmationCardId??null})), sceneIntent: composeVisualSlot(slot), identityTraits: composeIdentityLock(plan.identityLock), identityVersionId: plan.identityLock.identityVersionId, identitySavedById: version?.savedById ?? null, identitySavedAt: version && !version.historical ? version.savedAt.toISOString() : null, image_input: [], aspect_ratio: aspectRatio, resolution, output_format: IMAGE_DEFAULTS.output_format, submissionAttempted: false } };
}
export async function enqueueImageJob(tx: Prisma.TransactionClient, data: Prisma.GenerationJobUncheckedCreateInput) {
  const boss = await getBoss();
  if(data.productId){await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${data.productId}, 0))`;await assertProductActive(tx,data.productId);}
  const createdAt = new Date();
  const job = await tx.generationJob.create({ data: { createdAt, deadlineAt: new Date(createdAt.getTime() + MAX_JOB_MS), ...data } });
  if (!await boss.send(SUBMIT_QUEUE, { jobId: job.id }, { db: fromPrisma(tx) })) throw new StudioError("任务未能入队，美元配额未预留，请稍后重试", 503);
  return job.id;
}

export async function generationAvailability(userId: string) {
  const [user, used, ready, candidate] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: userId }, select: { monthlyQuota: true } }),
    monthlySpendUsd(db, userId),
    workerIsReady(),
    configuredCandidate("scene-main").catch(() => null),
  ]);
  return { quota: Number(user.monthlyQuota), used, remaining: Math.max(0, Number(user.monthlyQuota) - used), workerReady: ready, configured: candidatesFor("scene-main").some(c => gatewayConfigured(c.provider)), estimates: { "1K": candidate ? estimateImageUsd(candidate,"1K") : 0, "2K": candidate ? estimateImageUsd(candidate, "2K") : 0, "4K": candidate ? estimateImageUsd(candidate, "4K") : 0 }, estimateProvider: candidate?.provider ?? null };
}
export type GenerationAvailability = Awaited<ReturnType<typeof generationAvailability>>;

type EditSource = { sourceJobId?: string; sourceAssetId: string };
export async function createSceneJob(userId: string, productId: string, sceneIntent: string, aspectRatio: SceneAspectRatio, resolution: SceneResolution = "2K",frozen?:unknown) {
  return createImageJob(userId, productId, sceneIntent, aspectRatio, resolution,undefined,frozen);
}
export async function createEditJob(userId: string, productId: string, editIntent: string, aspectRatio: SceneAspectRatio, resolution: SceneResolution, source: Required<EditSource>, requestKey?:string) {
  if (requestKey) {
    const replay=await lookupProductEdit(db,userId,productId,requestKey,source,editIntent,aspectRatio,resolution);
    if(replay)return replay;
  }
  return createImageJob(userId, productId, editIntent, aspectRatio, resolution, source,undefined,requestKey);
}
async function lookupProductEdit(client:Pick<Prisma.TransactionClient,"generationJob">,userId:string,productId:string,key:string,source:EditSource,intent:string,ratio:string,resolution:string){
  const existing=await client.generationJob.findFirst({where:{createdById:userId,productId,input:{path:["productEditKey"],equals:key}},select:{id:true,input:true}});
  if(!existing)return;
  const input=existing.input as Record<string,unknown>;
  if(input.sourceJobId!==source.sourceJobId||input.sourceAssetId!==source.sourceAssetId||input.editIntent!==intent||input.aspect_ratio!==ratio||input.resolution!==resolution)throw new StudioError("本次修改内容与提交编号不一致，请重新提交",409);
  return existing.id;
}
async function createImageJob(userId: string, productId: string, intent: string, aspectRatio: SceneAspectRatio, resolution: SceneResolution, source?: Required<EditSource>,frozen?:unknown,requestKey?:string) {
  if (!sceneAspectRatios.includes(aspectRatio) || !sceneResolutions.includes(resolution)) throw new StudioError("不支持该比例或分辨率");
  if (!candidatesFor("scene-main").some(c => gatewayConfigured(c.provider))) throw new StudioError("没有已配置的生图网关，请管理员填写 API Key 并重启网页与 worker", 503);
  if (!await workerIsReady()) throw new StudioError("生图 worker 未启动或已离线，请运行 npm run worker 后重试", 503);
  const logicalModel = source ? "edit" : "scene-main";
  const candidate = await configuredCandidate(logicalModel);
  await getBoss();
  return db.$transaction(async (tx) => {
    // 与预留在同一事务锁定用户；两个并发请求不能使用同一份剩余额度。
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.role === "viewer") throw new StudioError("只读成员不能生成图片", 403);
    if (!source) {
      const prepared = await prepareSceneInput(tx, productId, intent, aspectRatio, candidate, resolution,frozen);
      await assertUsdQuota(tx, userId, prepared.estimate);
      return enqueueImageJob(tx, { productId, logicalModel, createdById: userId, reservedUsd: prepared.estimate, input: prepared.input });
    }
    if(requestKey){
      const replay=await lookupProductEdit(tx,userId,productId,requestKey,source,intent,aspectRatio,resolution);
      if(replay)return replay;
    }
    const session=await tx.agentSession.upsert({where:{productId_createdById:{productId,createdById:userId}},create:{productId,createdById:userId},update:{}});
    const prepared = await prepareEditInput(tx, productId, intent, aspectRatio, resolution, source, candidate);
    const parent=await tx.generationJob.findUniqueOrThrow({where:{id:source.sourceJobId},include:{slot:{include:{pack:true}}}});
    if(parent.slot&&(parent.slot.deletedAt||!parent.slot.pack.isCurrent||parent.slot.pack.productId!==productId))throw new StudioError("原图位已失效，请刷新后重试",409);
    if(parent.slot?.visualPlan&&prepared.input.generationMode!=="direct"&&(!session.confirmedProfileId||!session.confirmedPack))throw new StudioError("请先确认产品档案和图包方案，再修改图片",409);
    let slotId=parent.slotId;
    if(!slotId){
      // 早期单张结果没有图位，独立挂载新版本，保留历史任务和终稿。
      const pack=await tx.imagePack.findFirst({where:{productId,isCurrent:true}})??await tx.imagePack.create({data:{productId}});
      const last=await tx.imageSlot.aggregate({where:{packId:pack.id},_max:{order:true}});
      const order=(last._max.order??0)+1;
      slotId=(await tx.imageSlot.create({data:{packId:pack.id,order,name:"二次编辑 "+order,slotType:"scene",method:"manual_upload",candidateCount:1,goal:intent,aspectRatio}})).id;
    }
    await assertUsdQuota(tx, userId, prepared.estimate);
    return enqueueImageJob(tx, { productId, slotId, sessionId:session.id, logicalModel, reservedUsd: prepared.estimate, createdById: userId, input: {...prepared.input,...(requestKey?{productEditKey:requestKey}:{})} });
  }, { timeout: 15000 });
}

export async function prepareEditInput(tx: Prisma.TransactionClient, productId: string, intent: string, aspectRatio: SceneAspectRatio, resolution: SceneResolution, source: EditSource, candidate: ModelCandidate,additionalReferenceIds:string[] = [],referenceOverride?:SlotReference[],expansion?:Expansion,appearanceChange?:AppearanceChange,readSize:(key:string)=>Promise<{width:number;height:number}>=storedPhotoSize) {
    if(appearanceChange&&(additionalReferenceIds.length||expansion||referenceOverride))throw new StudioError("同款换色不能同时提交蒙版、扩图或场景参考，请分步调整");
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${productId}, 0))`;
    const product = await tx.product.findUnique({ where: { id: productId }, include: { assets: { where: { type: "photo", deletedAt: null }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }], take: 3 } } });
    if (!product) throw new StudioError("商品不存在", 404);
    if (source.sourceJobId) {
      const [originalJob, originalAsset] = await Promise.all([
        tx.generationJob.findUnique({ where: { id: source.sourceJobId } }),
        tx.asset.findUnique({ where: { id: source.sourceAssetId } }),
      ]);
      if (!originalJob || originalJob.productId !== productId || originalJob.status !== "success" || !Array.isArray(originalJob.resultAssetIds) || !originalJob.resultAssetIds.includes(source.sourceAssetId) || !originalAsset || originalAsset.productId !== productId || originalAsset.type !== "generated" || originalAsset.deletedAt) throw new StudioError("请选择当前商品已完成的生成图片进行编辑", 400);
    }

    // 新上传的原图无需先生成一次；历史生成图仍严格校验原任务及结果归属。
    if(!source.sourceJobId){
      const uploaded=await tx.asset.findUnique({where:{id:source.sourceAssetId}});
      if(!uploaded||uploaded.productId!==productId||uploaded.deletedAt||!["photo","style_ref","white_bg"].includes(uploaded.type))throw new StudioError("请选择当前项目中有效的上传图片",400);
    }
    const sourceInput:Record<string,unknown>=source.sourceJobId?(await tx.generationJob.findUniqueOrThrow({where:{id:source.sourceJobId}})).input as Record<string,unknown>:{generationMode:"direct",identityTraits:"以本次上传原图为准，保持产品造型、部件、尺寸比例、材质和未要求修改的内容。",referenceUsage:[]};
    const direct=sourceInput.generationMode==="direct";
    const appearance=appearanceChange?appearanceChangeSchema.parse(appearanceChange):sourceInput.appearanceChange?appearanceChangeSchema.parse(sourceInput.appearanceChange):undefined;
    const identity=String(sourceInput.identityTraits??product.identityTraits);
    if(!identity.trim()||identity==="null")throw new StudioError("源图没有有效身份快照，请先重新分析产品");
    if(expansion&&additionalReferenceIds.length)throw new StudioError("扩图不能同时使用局部修改蒙版");
    const asset = await tx.asset.findUniqueOrThrow({ where: { id: source.sourceAssetId } });
    // 历史照片的数据库尺寸可能记录了旋转前的宽高，扩图始终以可见方向为准。
    const originalAsset=expansion?{...asset,...await readSize(asset.storageKey)}:asset;
    const extent=expansion?validateExpansion(expansion,{width:originalAsset.width!,height:originalAsset.height!}):undefined;
    if(extent)aspectRatio=expansionAspectRatio(extent,candidate) as SceneAspectRatio;
    const extra=additionalReferenceIds.length?await tx.asset.findMany({where:{id:{in:additionalReferenceIds},productId,type:"mask",deletedAt:null}}):[];
    if(extra.length!==new Set(additionalReferenceIds).size)throw new StudioError("蒙版不属于当前SKU或已删除");
    const lockedPlan=(sourceInput.visualPlan as {plan?:unknown}|null)?.plan;
    const parsedPlan=visualPlanSchema.safeParse(lockedPlan);
    // 已归档实拍的文件为历史任务保留，连续编辑沿用原始快照，不换成后来上传的照片。
    const directProductIds=direct?(sourceInput.referenceUsage as import("./generation-references").ReferenceUse[]|undefined)?.filter(r=>r.role==="product").map(r=>r.assetId)??[]:[];
    const originalPhotos=parsedPlan.success?await tx.asset.findMany({where:{id:{in:parsedPlan.data.identityLock.referenceAssetIds},productId,type:"photo"}}):direct?(directProductIds.length?await tx.asset.findMany({where:{id:{in:directProductIds},productId,type:"photo"}}):[]):product.assets;
    if(directProductIds.length!==0&&originalPhotos.length!==directProductIds.length)throw new StudioError("源图的产品实拍已不可用，请重新选择模板生成",409);
    if(parsedPlan.success&&originalPhotos.length!==parsedPlan.data.identityLock.referenceAssetIds.length)throw new StudioError("源图的身份参考已删除，请重新分析产品并规划",409);
    const orderedPhotos=(parsedPlan.success?parsedPlan.data.identityLock.referenceAssetIds.map(id=>originalPhotos.find(a=>a.id===id)!):direct?directProductIds.map(id=>originalPhotos.find(a=>a.id===id)!):originalPhotos).filter(a=>a.id!==appearance?.referenceAssetId);
    if(!orderedPhotos.length&&!direct)throw new StudioError("修图必须包含原始实拍；请先上传至少1张实拍");
    const styles:SlotReference[]=appearanceChange?(appearanceChange.referenceAssetId?[{assetId:appearanceChange.referenceAssetId,mode:"image",purpose:"仅替换产品颜色与材质，保持原图造型、机位和构图"}]:[]):referenceOverride??inheritedReferences(sourceInput);
    if(appearance?.referenceAssetId&&!styles.some(r=>r.assetId===appearance.referenceAssetId))styles.unshift({assetId:appearance.referenceAssetId,mode:"image",purpose:"保持已指定的产品颜色与材质变体"});
    if(styles.length>2||new Set(styles.map(r=>r.assetId)).size!==styles.length)throw new StudioError("每次修改最多使用两张不同参考图");
    const styleAssets=await tx.asset.findMany({where:{id:{in:styles.map(r=>r.assetId)},productId,type:{not:"mask"},...((referenceOverride||appearanceChange)?{deletedAt:null}:{})}});
    if(styleAssets.length!==styles.length)throw new StudioError("修改参考图已失效或不属于本产品，请重新选择",409);
    const referenceSnapshot=direct?directReferenceSnapshot(candidate,[{assetId:originalAsset.id,role:"source",purpose:"待修改原图，只修改本次要求的内容"},...extra.map(a=>({assetId:a.id,role:"mask" as const,purpose:"修改蒙版，只修改白色区域"})),...orderedPhotos.map(a=>({assetId:a.id,role:"product" as const,purpose:appearance?"原产品实拍，只核对结构与比例，旧颜色不覆盖已指定的换色要求":"当前产品实拍，保持结构、比例、颜色和材质"})),...styles.filter(r=>r.mode!=="prompt_only").map(r=>({assetId:r.assetId,role:"reference" as const,purpose:r.purpose}))]):selectGenerationReferences(candidate,orderedPhotos.map(a=>a.id),styles,originalAsset.id,extra[0]?.id);
    if(direct && styles.some(r=>r.mode==="prompt_only"))referenceSnapshot.promptReferences=styles.filter(r=>r.mode==="prompt_only");
    if(appearance?.referenceAssetId&&!referenceSnapshot.referenceAssetIds.includes(appearance.referenceAssetId))throw new StudioError("当前模型输入上限无法保留颜色材质参考，请选择支持更多图片的模型",409);
    const all=[originalAsset,...extra,...orderedPhotos,...styleAssets],references=referenceSnapshot.referenceAssetIds.map(id=>all.find(a=>a.id===id)!);
    const expansionInstruction=extent?`\n编辑源图已放在扩展画布中，四周白色新增区域需要延续背景。画布为${extent.width}×${extent.height}像素，原图左上角为(${extent.offsetX},${extent.offsetY})，原图区域为${originalAsset.width}×${originalAsset.height}像素。保持原图的位置、比例、产品和已有场景，只补全新增区域；白色边缘不是原场景。`:"";
    const basePrompt=sanitizePrompt(buildEditPrompt(identity,intent,additionalReferenceIds.length>0,appearance?(appearanceChange?appearanceInstruction(appearance):`延续第一张原图已完成的颜色材质变体。${appearance.description} 原颜色参考仅用于核对当前变体，不重新改变已经完成的产品配色、环境或道具；本轮仅执行此次修改要求。`):undefined)+expansionInstruction,[product.id,product.sku,...all.map(a=>a.id)]);
    const prompt=wrapImagePrompt(basePrompt+"\n"+(direct?directReferencePrompt(referenceSnapshot.referenceUsage):referencePurposePrompt(referenceSnapshot.referenceUsage,appearance)),[product.id,product.sku,...all.map(a=>a.id)]);
    if (prompt.length > 20000) throw new StudioError("组合后的提示词不能超过 20000 字符");
    validateImageSelection(candidate,resolution,aspectRatio,prompt,references.length);
    const version = await tx.productIdentityVersion.findFirst({ where: { productId }, orderBy: [{ savedAt: "desc" }, { id: "desc" }] });
    if(extra.some(m=>m.width!==originalAsset.width||m.height!==originalAsset.height))throw new StudioError("蒙版尺寸必须与原图完全一致");
    if(additionalReferenceIds.length>1)throw new StudioError("一次局部修改只能使用一张蒙版");
    if(extra.length&&!references.some(r=>r.id===extra[0].id))throw new StudioError("当前模型不能同时接收原图和蒙版，请更换编辑模型");
    const estimatedReferences=references.map(r=>extent&&r.id===source.sourceAssetId?{...r,width:extent.width,height:extent.height}:r);
    return { estimate: estimateImageUsd(candidate, resolution, prompt, estimatedReferences), input: { prompt,basePrompt,...referenceSnapshot, ...(direct?{generationMode:"direct"}:{}), ...(appearance?{appearanceChange:appearance}:{}), ...source, editIntent: intent, editMode:extent?"expanded":extra.length?"masked":"whole", ...(extent?{expansion:extent}:{}), maskAssetId:extra[0]?.id??null,visualPlan:JSON.parse(JSON.stringify(sourceInput.visualPlan??null)),identityTraits:identity, identityVersionId: (sourceInput.identityVersionId as string|null)??version?.id??null, identitySavedById: (sourceInput.identitySavedById as string|null)??null, identitySavedAt: (sourceInput.identitySavedAt as string|null)??null, image_input: [], aspect_ratio: aspectRatio, resolution, output_format: IMAGE_DEFAULTS.output_format, submissionAttempted: false } };
}
