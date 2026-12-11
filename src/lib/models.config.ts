import {DEFAULT_AGENT} from "./agent-default";
import {imageCandidate,kieImageModels} from "./image-models";
// 模型值已由官方 createTask 示例核实，详见 docs/kie-notes.md。
export const KIE_USD_PER_CREDIT = 0.005;
export const IMAGE_DEFAULTS = { resolution: "2K", output_format: "png", aspect_ratio: "1:1" } as const;
export const LLM_OUTPUT_BUDGET = 2200;
export const IMAGE_TEXT_OUTPUT_BUDGET = 1024;
export const KIE_IMAGE_MODEL = {
  provider: "kie",
  model: "nano-banana-2-1",
  label: "Nano Banana 2.1",
  resolution: "2K",
  output_format: "png",
  aspect_ratio: "1:1",
  prices: { "1K": 4, "2K": 6, "4K": 9 },
  usdPerCredit: KIE_USD_PER_CREDIT,
} as const;

export type ModelCandidate = {
  provider: "zenmux" | "kie" | "google";
  model: string;
  endpoint?: string;
  protocol?: "chat" | "responses";
  imageProtocol?: "gemini" | "vertex-edit";
  supportsTools: boolean;
  pricing: { currency: "credits" | "USD"; images?: Partial<Record<"1K" | "2K" | "4K", number>>; inputImage?: number; inputPerMillion?: number; imageInputPerMillion?: number; outputPerMillion?: number; imageTokens?: Partial<Record<"1K" | "2K" | "4K", number>>; imageOutputPerMillion?: number; longContextInputPerMillion?: number; longContextOutputPerMillion?: number; estimateSource?: string };
};
const imageCandidates: readonly ModelCandidate[] = [
  imageCandidate(kieImageModels[0]),
  { provider: "zenmux", model: "google/gemini-nano-banana-2.1", supportsTools: false, pricing: { currency: "USD", inputPerMillion: 1.5, outputPerMillion: 7.5, imageOutputPerMillion: 30, imageTokens: { "1K": 1120, "2K": 1680, "4K": 3780 }, estimateSource: "Google 上游价格与图像 token，仅供预估，ZenMux 账单回填为准" } },
];
export const models = {
  "scene-main": imageCandidates,
  edit: imageCandidates,
  "llm-vision": [
    DEFAULT_AGENT.candidate,
  ],
  // 保留原模型目录供历史记录和显式运维探测使用。
  "llm-agent": [
    DEFAULT_AGENT.candidate,
  ],
} satisfies Record<string, readonly ModelCandidate[]>;
export function modelLabel() { return KIE_IMAGE_MODEL.label; }

export const sceneAspectRatios = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9", "1:4", "4:1", "1:8", "8:1", "auto"] as const;
export const sceneResolutions = ["1K", "2K", "4K"] as const;
export type SceneResolution = typeof sceneResolutions[number];
export type SceneAspectRatio = typeof sceneAspectRatios[number];
export type LogicalModel = keyof typeof models;

export function modelCost(_logicalModel: LogicalModel, resolution: SceneResolution = "2K") {
  const config = KIE_IMAGE_MODEL;
  const credits = config.prices[resolution];
  return { credits, usd: credits * config.usdPerCredit };
}
