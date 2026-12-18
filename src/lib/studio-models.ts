import "server-only";
import {db} from "./db";
import {StudioError} from "./studio-error";
import {gatewayConfigured} from "./gateway-router";
import {gatewayLabels} from "./gateway-error";
import {GOOGLE_AGENT_NAME,googleAgentCandidate,usesGoogleAgent} from "./google-agent-config";
import type {ModelCandidate} from "./models.config";
import type {MockModel} from "@/design-preview/mock/models";
export type StudioSettings={initialInspectionAttempted?:boolean;conversationImages?:import("./generation-references").ConversationImage[];agentId?:string;imageId?:string;imageIds?:string[];auto?:boolean;webEnabled?:boolean;resolution?:"auto"|"1K"|"2K"|"4K";shootingMode?:"quick"|"strict";categoryConfirmed?:boolean;categoryId?:string;photoAngles?:Record<string,string>;strictSkipped?:boolean;quickHintSeen?:boolean;planRecipes?:Record<string,unknown>};
export function settingsOf(value:unknown):StudioSettings{const settings=(value&&typeof value==="object"?value:{}) as StudioSettings;return {...settings,...(settings.agentId?{agentId:canonicalAgentId(settings.agentId)}:{})};}
import {canonicalAgentId,zenmuxAgentCandidate,probeWarning} from "./agent-models";
import {userSelectedAgent} from "./studio-rules";
import {DEFAULT_IMAGE_ID,kieImageSpec} from "./image-models";
import {DEFAULT_AGENT} from "./agent-default";
export async function studioCatalog(admin=false,client:Pick<typeof db,"studioModel">=db){
 const raw=await client.studioModel.findMany({orderBy:{id:"asc"}});
 const google=usesGoogleAgent();
 const rows=raw.filter(m=>m.kind!=="agent"||canonicalAgentId(m.id)===m.id||!raw.some(r=>r.id===canonicalAgentId(m.id))).map(m=>{
  if(m.kind!=="agent")return m;
  const id=canonicalAgentId(m.id);
  if(google&&id===DEFAULT_AGENT.id)return {...m,id,name:GOOGLE_AGENT_NAME,candidate:googleAgentCandidate()};
  return {...m,id,candidate:zenmuxAgentCandidate(m.id,m.candidate as ModelCandidate)};
 });
 return rows.filter(m=>{
  if(admin)return true;
  const provider=(m.candidate as ModelCandidate).provider;
  return m.enabled&&m.visible&&gatewayConfigured(provider)&&(m.kind!=="agent"||provider==="zenmux"||google&&provider==="google");
 }).map(m=>{const c=m.candidate as ModelCandidate;const spec=c.provider==="kie"?kieImageSpec(c.model):undefined;const brand=spec?.brand??(m.name.startsWith("GPT")?"openai":m.name.startsWith("Claude")?"anthropic":"google");return {...(admin?{probe:m.probe,warning:m.kind==="agent"?c.provider==="google"?"Google 直连 · 旧探测记录属于历史线路":probeWarning(m.probe):"",configured:gatewayConfigured(c.provider),userSelected:userSelectedAgent(m.id,m.candidate)}:{}),id:m.id,kind:m.kind,name:m.name,brandIcon:brand==="qwen"?"":"/design-preview/brands/"+brand+".svg",color:"#888888",description:gatewayLabels[c.provider]+" · "+(m.kind==="agent"?"理解产品、规划图包与对话":spec?.description??"保持产品外观，支持多图参考"),seconds:m.kind==="agent"?8:35,price:m.kind==="agent"?.003:(c.pricing.images?.["2K"]??6)*(c.pricing.currency==="credits"?.005:1),pricesByResolution:m.kind==="image"?Object.fromEntries(Object.entries(c.pricing.images??{}).map(([key,value])=>[key,value*(c.pricing.currency==="credits"?.005:1)])):undefined,supportedResolutions:spec?Object.keys(spec.prices):undefined,referenceImagePrice:(c.pricing.inputImage??0)*.005,provider:c.provider,failureRate:0,enabled:m.enabled,visible:m.visible,isDefault:m.id===DEFAULT_AGENT.id||m.id===DEFAULT_IMAGE_ID} as MockModel;});
}
export async function selectedCandidate(kind:"agent"|"image",settings:StudioSettings,client:Pick<typeof db,"studioModel">=db):Promise<ModelCandidate>{
 const google=kind==="agent"&&usesGoogleAgent();
 const requested=kind==="agent"?(settingsOf(settings).agentId||(google?DEFAULT_AGENT.id:undefined)):(settings.auto!==false?settings.imageIds?.[0]??settings.imageId:settings.imageId);
 if(google&&requested===DEFAULT_AGENT.id&&!gatewayConfigured("google"))throw new StudioError("未配置 GEMINI_API_KEY，请检查服务端配置",503);
 const visible=(await studioCatalog(false,client)).filter(m=>m.kind===kind);
 const model=requested?visible.find(m=>m.id===requested):visible.find(m=>m.isDefault)??visible[0];
 if(!model)throw new StudioError(kind==="agent"?"智能体未启用或密钥未配置，请在模型面板核对":"所选生图模型已下线，请在模型面板重选",409);
 if(google&&model.id===DEFAULT_AGENT.id)return googleAgentCandidate();
 const stored=(await client.studioModel.findUniqueOrThrow({where:{id:model.id}})).candidate as ModelCandidate;return kind==="agent"?zenmuxAgentCandidate(model.id,stored):stored;
}
