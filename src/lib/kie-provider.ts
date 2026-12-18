import "server-only";
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { readObject, inspectPhoto } from "@/lib/storage";
import { KieError, kieRequest, kieFailure, ReferenceImageFailure, referenceImageUnavailable } from "@/lib/kie-http";
import { models } from "./models.config";
import { kieCreditCost } from "./gateway-cost";
import type { ImageInput, ImageProvider, ImageResult, ImageRequest, ImageGeneration } from "@/lib/image-provider";
import {buildKieImageInput,validateImageSelection} from "./image-model-input";
import {kieImageSpec,kieModelForReferences} from "./image-models";
import { ImageTaskFailure,ImageResultTransferFailure } from "@/lib/gateway-error";
import { downloadResultImage } from "@/lib/remote-image";
import { expansionGuide } from "./expanded-edit";
import type { Expansion } from "./expansion-rules";

export class KieProvider implements ImageProvider {
  constructor(private model = models["scene-main"].find(c => c.provider === "kie")!.model, private download: (url: string) => Promise<Buffer> = downloadResultImage) {}
  isConfigured() { return Boolean(process.env.KIE_API_KEY?.trim()); }
  async generate(input: ImageRequest): Promise<ImageGeneration> {
    validateImageSelection({provider:"kie",model:this.model,supportsTools:false,pricing:{currency:"credits"}},input.resolution,input.aspectRatio,input.prompt,input.referenceImages.length);
    const urls: string[] = [];
    for (const asset of input.referenceImages) urls.push(await this.uploadFile(asset.id, input.forceReferenceUpload,kieImageSpec(this.model)?.maxReferenceBytes,asset.expansion));
    const requestInput=buildKieImageInput(this.model,input,urls);
    const taskId = await this.submit(kieModelForReferences(this.model, urls.length), requestInput);
    return { kind: "pending", taskId, requestInput };
  }
  async poll(taskId: string, onGenerated?: () => Promise<void>): Promise<ImageGeneration> {
    const result = await this.getResult(taskId, onGenerated);
    if (result.status === "pending") return { kind: "pending", taskId, stage:result.stage };
    if (result.status === "failed") { if (result.referenceUnavailable) throw new ReferenceImageFailure(result.error, result.cost); const classified=kieFailure(result.code??500,result.error);if(!classified.retryable)throw classified; const status = result.code && result.code >= 400 && result.code <= 599 ? result.code : 500; const error = new ImageTaskFailure("kie", result.error, status, status === 429 || status >= 500); Object.assign(error, { cost: result.cost }); throw error; }
    try{return { kind: "done", images: await Promise.all(result.urls.map((url) => this.download(url))), cost: result.cost };}catch{throw new ImageResultTransferFailure("kie","生成已成功，结果下载暂时失败；继续下载原任务",502,true,false);}
  }
  private baseUrl = process.env.KIE_BASE_URL?.trim() || "https://api.kie.ai";
  private uploadBaseUrl = process.env.KIE_UPLOAD_BASE_URL?.trim() || "https://kieai.redpandaai.co";

  async uploadFile(assetId: string, force = false,maxBytes=30*1024*1024,expansion?:Expansion) {
    const key = process.env.KIE_API_KEY?.trim();
    if (!key) throw new KieError("尚未配置 KIE_API_KEY，请联系管理员", 401);
    const asset = await db.asset.findUniqueOrThrow({ where: { id: assetId } });
    const file = await readObject(asset.storageKey);
    const bytes = expansion ? await expansionGuide(file.bytes,expansion) : file.bytes;
    if(bytes.length>maxBytes)throw new KieError(`${kieImageSpec(this.model)?.name??"所选模型"}的参考图每张不能超过${maxBytes/1024/1024}MB，请压缩后重新上传`,400);
    const photo = await inspectPhoto(bytes);
    const contentHash = createHash("sha256").update(bytes).digest("hex");
    const account = createHash("sha256").update(key + this.uploadBaseUrl).digest("hex");
    const id = `${account}:${contentHash}`;
    // 事务级锁避免多个 worker 同时上传同一个文件，跨进程缓存持久化到 Postgres。
    return db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
      const cached = await tx.kieUpload.findUnique({ where: { id } });
      if (!force && cached && cached.expiresAt.getTime() > Date.now() && Date.now() - cached.uploadedAt.getTime() < 23 * 3600000) return cached.url;
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(bytes)], { type: photo.mime }), `${contentHash}.${photo.extension}`);
      form.append("uploadPath", "furniture-ai-studio/references");
      form.append("fileName", `${contentHash}.${photo.extension}`);
      const response = await kieRequest(`${this.uploadBaseUrl}/api/file-stream-upload`, { method: "POST", body: form });
      if (response.success !== true || typeof response.data?.downloadUrl !== "string") throw new KieError("KIE 参考图上传失败：未返回可用文件地址");
      const url = response.data.downloadUrl as string;
      if (!/^https:\/\//.test(url)) throw new KieError("KIE 参考图上传返回了不安全的地址");
      const uploadedAt = new Date(), expiresAt = new Date(uploadedAt.getTime() + 23 * 3600000);
      await tx.kieUpload.upsert({ where: { id }, create: { id, url, uploadedAt, expiresAt }, update: { url, uploadedAt, expiresAt } });
      return url;
    }, { timeout: 180000, maxWait: 180000 });
  }

  async submit(model: string, input: ImageInput|Record<string,unknown>) {
    const callBackUrl = process.env.KIE_CALLBACK_URL?.trim();
    const response = await kieRequest(`${this.baseUrl}/api/v1/jobs/createTask`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, input, ...(callBackUrl ? { callBackUrl } : {}) }),
    });
    if (typeof response.data?.taskId !== "string" || !response.data.taskId) throw new KieError("KIE 未返回任务编号，请检查账户任务记录后再试");
    return response.data.taskId as string;
  }

  async getResult(taskId: string, onGenerated?: () => Promise<void>): Promise<ImageResult> {
    const response = await kieRequest(`${this.baseUrl}/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(taskId)}`, { method: "GET" });
    const data = response.data;
    if (["waiting", "queuing", "generating"].includes(data?.state)) return { status: "pending", stage:data.state };
    if (data?.state === "fail") { const failure = kieFailureForTask(data.failCode, data.failMsg); return { status: "failed", code: failure.status, referenceUnavailable: referenceImageUnavailable(data.failMsg), error: failure.message, cost: kieCreditCost(data.creditsConsumed) }; }
    if (data?.state === "success") {
      // 先持久化上游成功状态，下载、解析及本地转存都不得再触发付费回退。
      try {
        await onGenerated?.();
      } catch {
        throw new ImageResultTransferFailure("kie","结果状态暂时无法保存，继续查询原任务");
      }
      let result;
      try { result = JSON.parse(data.resultJson); } catch { throw new ImageResultTransferFailure("kie","KIE 结果数据无法解析，继续查询原任务"); }
      if (!Array.isArray(result?.resultUrls) || !result.resultUrls.length || result.resultUrls.some((url: unknown) => typeof url !== "string" || !url.startsWith("https://"))) throw new ImageResultTransferFailure("kie","KIE 已完成任务但未返回有效图片地址");
      return { status: "success", urls: result.resultUrls, cost: kieCreditCost(data.creditsConsumed) };
    }
    throw new KieError("KIE 返回了未知任务状态，请检查账户任务记录");
  }
}
function kieFailureForTask(code: unknown, msg: unknown) {
  return kieFailure(Number(code) || 500, msg);
}
