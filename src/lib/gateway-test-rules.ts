import {z} from "zod";
import {models} from "./models.config";
import {estimateImageUsd,estimateLlmUsd} from "./gateway-cost";
import {googleAgentCandidate} from "./google-agent-config";
import type {GatewayName} from "./gateway-error";
// confirmed仅兼容旧客户端，不再作为费用确认门槛；权限和额度仍由原接口校验。
export const gatewayTestSchema=z.object({provider:z.enum(["zenmux","kie","google"]),kind:z.enum(["llm","image"]),confirmed:z.boolean().optional()}).refine(v=>v.provider!=="google"||v.kind==="llm");
export function gatewayTestEstimate(provider:GatewayName,kind:"llm"|"image"){
 if(provider==="google")return kind==="llm"?estimateLlmUsd(googleAgentCandidate(),100):null;
 const candidate=(kind==="image"?models["scene-main"]:models["llm-vision"]).find(c=>c.provider===(kind==="llm"?"zenmux":provider));
 if(!candidate)return null;
 return kind==="image"?estimateImageUsd(candidate,"1K"):estimateLlmUsd(candidate,100);
}
