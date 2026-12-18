import {z} from "zod";
import {DEFAULT_AGENT} from "./agent-default";
// 张数表示本次套图的图位数量，每个图位的候选数仍按原方案处理。
export const planOptionsSchema=z.object({
 count:z.number().int().min(1).max(12).optional(),
 ratio:z.enum(["1:1","4:3","3:4","16:9","9:16"]).optional()
}).strict();
export function planRequestText(text:string,options?:z.infer<typeof planOptionsSchema>){
 const details=[options?.count&&"共 "+options.count+" 张",options?.ratio&&"图片比例 "+options.ratio].filter(Boolean);
 return details.length?[text,"套图要求："+details.join("，")+"。"].filter(Boolean).join("\n"):text;
}

export function passedProbe(probe:unknown){const p=probe as {toolCalls?:number;parameterCorrect?:number;formatCorrect?:number;contextStable?:number};return p?.toolCalls===20&&(p.parameterCorrect??0)>=19&&(p.formatCorrect??0)>=19&&p.contextStable===20;}
export function userSelectedAgent(id:string,candidate:unknown){const c=candidate as {provider?:string;model?:string}|null;return id===DEFAULT_AGENT.id&&c?.provider===DEFAULT_AGENT.candidate.provider&&c.model===DEFAULT_AGENT.candidate.model;}
export function agentCanBeUsed(id:string,candidate:unknown,probe:unknown){void id;void probe;const c=candidate as {provider?:string;model?:string}|null;return c?.provider==="zenmux"&&!!c.model;}
export function imageRetryAllowed(input:Record<string,unknown>,retryable:boolean,uncertain:boolean){return retryable&&!uncertain&&Number(input.autoRetryCount??0)<1&&Number(input.referenceRetryCount??0)<1;}

export function uploadIssue(files:{name:string;size:number;type:string}[]){if(files.filter(f=>f.type.startsWith("image/")||/\.(png|jpe?g|webp)$/i.test(f.name)).length>3)return "本次最多上传3张实拍；请移除多余图片后重试";if(files.length>15)return "本次最多15个文件；请分批上传";if(files.some(f=>f.size<=0||f.size>30*1024*1024))return "文件不能为空且每个不能超过30MB；请检查或压缩文件后重试";if(files.reduce((n,f)=>n+f.size,0)>100*1024*1024)return "文件合计超过100MB；请精简资料后重试";return null;}
