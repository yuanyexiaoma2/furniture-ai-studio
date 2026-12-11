import "server-only";
import type { ModelCandidate } from "./models.config";
import { KieProvider } from "./kie-provider";
import { ZenMuxImageProvider } from "./zenmux-image-provider";
import {GatewayError} from "./gateway-error";
import { ZenMuxLLMProvider } from "./zenmux-llm-provider";
import { GoogleLLMProvider } from "./google-llm-provider";
import type { ImageProvider } from "./image-provider";
export function imageProvider(candidate: ModelCandidate): ImageProvider { return candidate.provider === "kie" ? new KieProvider(candidate.model) : new ZenMuxImageProvider(candidate.model); }
export function llmProvider(candidate: ModelCandidate) {
  if (candidate.provider === "google") return new GoogleLLMProvider(candidate.model);
  if (candidate.provider === "zenmux") return new ZenMuxLLMProvider(candidate.model);
  throw new GatewayError("kie", "当前工作台智能体不走 KIE", 400, false);
}
