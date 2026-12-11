import type {ImageResolution} from "./image-provider";
import type {ModelCandidate} from "./models.config";

// 2026-10-27核对KIE官方文档和价格卡；标准Qwen3的参考图另计0.5积分/张。
export type KieImageSpec={id:string;name:string;model:string;textModel?:string;brand:"google"|"openai"|"qwen";description:string;prices:Partial<Record<ImageResolution,number>>;inputImageCredits?:number;tokenInputs?:{text:number;image:number};maxReferences:number;minReferences?:number;maxPrompt:number;maxReferenceBytes:number;ratios:readonly string[];format:"banana"|"gpt25"|"gpt26"|"qwen3";source:string};
const bananaRatios=["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9","1:4","4:1","1:8","8:1","auto"];
const commonRatios=["1:1","3:2","2:3","4:3","3:4","16:9","9:16","21:9"];
const gpt26Model="gpt-image-2-6/sunburst-image-to-image";
export const ZENMUX_GPT26="openai/gpt-image-2.6-sunburst";
// 官方 Sunburst medium 档 1:1 的输出 token，仅用于预估。
const gpt26OutputTokens:Record<ImageResolution,number>={"1K":1449,"2K":2944,"4K":4894};
function gpt26OutputPrices(rate:number){
 return {"1K":gpt26OutputTokens["1K"]*rate/1_000_000,"2K":gpt26OutputTokens["2K"]*rate/1_000_000,"4K":gpt26OutputTokens["4K"]*rate/1_000_000};
}

// KIE 各分辨率档的实际像素，供同款回退保持画幅。
const gpt26Sizes:Record<string,readonly [string,string,string]>={
 "1:1":["1024x1024","2048x2048","2880x2880"],
 "3:2":["1536x1024","2048x1360","3520x2336"],
 "2:3":["1024x1536","1360x2048","2336x3520"],
 "4:3":["1024x768","2048x1536","3312x2480"],
 "3:4":["768x1024","1536x2048","2480x3312"],
 "5:4":["1280x1024","2560x2048","3216x2576"],
 "4:5":["1024x1280","2048x2560","2576x3216"],
 "16:9":["1536x864","2048x1152","3840x2160"],
 "9:16":["864x1536","1152x2048","2160x3840"],
 "21:9":["2016x864","2688x1152","3840x1648"],
};
export function gpt26ImageSize(resolution:ImageResolution,ratio:string){
 return gpt26Sizes[ratio==="auto"?"1:1":ratio]?.[({"1K":0,"2K":1,"4K":2} as const)[resolution]];
}
export const DEFAULT_IMAGE_ID="image-banana";
export const kieImageModels:readonly KieImageSpec[]=[
 {id:DEFAULT_IMAGE_ID,name:"Nano Banana 2.1",model:"nano-banana-2-1",brand:"google",description:"多图参考与产品场景，支持1K/2K/4K",prices:{"1K":4,"2K":6,"4K":9},maxReferences:10,minReferences:0,maxPrompt:20000,maxReferenceBytes:30*1024*1024,ratios:bananaRatios,format:"banana",source:"https://kie.ai/nano-banana-2-1"},
 {id:"image-gpt-25",name:"GPT Image 2.5",model:"gpt-image-2-5-sunburst-image-to-image",brand:"openai",description:"Sunburst画质版，多图参考与指令精修",prices:{"1K":6,"2K":10,"4K":16},maxReferences:16,maxPrompt:20000,maxReferenceBytes:30*1024*1024,ratios:[...commonRatios,"auto"],format:"gpt25",source:"https://kie.ai/gpt-image-2-5"},
 {id:"image-banana-2",name:"Nano Banana 2",model:"nano-banana-2",brand:"google",description:"快速多图生成，支持1K/2K/4K",prices:{"1K":8,"2K":12,"4K":18},maxReferences:10,minReferences:0,maxPrompt:20000,maxReferenceBytes:30*1024*1024,ratios:bananaRatios,format:"banana",source:"https://kie.ai/nano-banana-2"},
 {id:"image-banana-pro",name:"Nano Banana Pro",model:"nano-banana-pro",brand:"google",description:"材质细节与精细修改，支持1K/2K/4K",prices:{"1K":18,"2K":18,"4K":24},maxReferences:8,minReferences:0,maxPrompt:20000,maxReferenceBytes:30*1024*1024,ratios:[...commonRatios,"4:5","5:4","auto"],format:"banana",source:"https://kie.ai/nano-banana-pro"},
 {id:"image-qwen3",name:"Qwen3",model:"qwen3/image-to-image",brand:"qwen",description:"Qwen Image 3.0，支持1K/2K、最多3张参考图",prices:{"1K":4.8,"2K":4.8},inputImageCredits:.5,maxReferences:3,maxPrompt:5000,maxReferenceBytes:10*1024*1024,ratios:commonRatios,format:"qwen3",source:"https://kie.ai/qwen-image-3?model=qwen3%2Fimage-to-image"},
 {id:"image-banana-3",name:"Nano Banana 3",model:"nano-banana-3",brand:"google",description:"多图参考与产品场景，支持1K/2K/4K",prices:{"1K":4,"2K":6,"4K":9},maxReferences:14,minReferences:0,maxPrompt:20000,maxReferenceBytes:50*1024*1024,ratios:bananaRatios,format:"banana",source:"https://kie.ai/nano-banana-3"},
 {id:"image-gpt-26",name:"GPT Image 2.6 Sunburst",model:gpt26Model,textModel:"gpt-image-2-6/sunburst-text-to-image",brand:"openai",description:"纯文字生图、多图参考与指令精修",prices:gpt26OutputPrices(5400),tokenInputs:{text:900,image:1440},maxReferences:16,minReferences:0,maxPrompt:20000,maxReferenceBytes:30*1024*1024,ratios:[...commonRatios,"4:5","5:4","auto"],format:"gpt26",source:"https://kie.ai/gpt-image-2-6?model=gpt-image-2-6%2Fsunburst-image-to-image"},
];
export function kieImageSpec(model:string){return kieImageModels.find(spec=>spec.model===model||spec.textModel===model);}
export function kieModelForReferences(model:string,count:number){
 const spec=kieImageSpec(model);
 return spec?.textModel ? (count ? spec.model : spec.textModel) : model;
}
export function imageCandidate(spec:KieImageSpec):ModelCandidate{
 return {provider:"kie",model:spec.model,supportsTools:false,pricing:{currency:"credits",images:spec.prices,inputImage:spec.inputImageCredits,inputPerMillion:spec.tokenInputs?.text,imageInputPerMillion:spec.tokenInputs?.image,estimateSource:spec.source}};
}

// 同款映射核对自ZenMux模型页和Google Gemini图片协议；不可用相近型号替换。
export const zenmuxImageModels:{kieModel:string;candidate:ModelCandidate;maxReferences:number}[]=[
 {kieModel:"nano-banana-2-1",maxReferences:14,candidate:{provider:"zenmux",model:"google/gemini-nano-banana-2.1",imageProtocol:"gemini",supportsTools:false,pricing:{currency:"USD",inputPerMillion:1.5,outputPerMillion:7.5,imageOutputPerMillion:30,imageTokens:{"1K":1120,"2K":1680,"4K":3780},estimateSource:"https://zenmux.ai/google/gemini-nano-banana-2.1"}}},
 {kieModel:"nano-banana-2",maxReferences:14,candidate:{provider:"zenmux",model:"google/gemini-3.1-flash-image",imageProtocol:"gemini",supportsTools:false,pricing:{currency:"USD",inputPerMillion:.5,outputPerMillion:3,imageOutputPerMillion:60,imageTokens:{"1K":1120,"2K":1680,"4K":2520},estimateSource:"https://ai.google.dev/gemini-api/docs/pricing"}}},
 {kieModel:"nano-banana-pro",maxReferences:14,candidate:{provider:"zenmux",model:"google/gemini-3-pro-image",imageProtocol:"gemini",supportsTools:false,pricing:{currency:"USD",inputPerMillion:2,outputPerMillion:12,imageOutputPerMillion:120,imageTokens:{"1K":1120,"2K":1120,"4K":2000},estimateSource:"https://zenmux.ai/google/gemini-3-pro-image"}}},
 {kieModel:"gpt-image-2-5-sunburst-image-to-image",maxReferences:16,candidate:{provider:"zenmux",model:"openai/gpt-image-2.5-sunburst",imageProtocol:"vertex-edit",supportsTools:false,pricing:{currency:"USD",images:{"1K":.03,"2K":.05,"4K":.08},estimateSource:"https://kie.ai/gpt-image-2-5；仅沿用KIE同款预算作回退预留参考，不是ZenMux报价；实际成功费用由ZenMux账单回填"}}},
 {kieModel:"qwen3/image-to-image",maxReferences:3,candidate:{provider:"zenmux",model:"qwen/qwen-image-3.0",imageProtocol:"vertex-edit",supportsTools:false,pricing:{currency:"USD",images:{"1K":.03,"2K":.03},inputImage:.003,estimateSource:"https://zenmux.ai/qwen/qwen-image-3.0"}}},
 {kieModel:"nano-banana-3",maxReferences:14,candidate:{provider:"zenmux",model:"google/gemini-nano-banana-3",imageProtocol:"gemini",supportsTools:false,pricing:{currency:"USD",inputPerMillion:1.5,outputPerMillion:7.5,imageOutputPerMillion:30,imageTokens:{"1K":1120,"2K":1680,"4K":3780},estimateSource:"https://zenmux.ai/google/gemini-nano-banana-3"}}},
 {kieModel:gpt26Model,maxReferences:16,candidate:{provider:"zenmux",model:ZENMUX_GPT26,imageProtocol:"vertex-edit",supportsTools:false,pricing:{currency:"USD",images:gpt26OutputPrices(30),inputPerMillion:5,imageInputPerMillion:8,estimateSource:"https://zenmux.ai/openai；按 1:1 估算，成功费用由账单回填"}}},
];
export function imageRouteCandidates(selected:ModelCandidate){
 const spec=selected.provider==="kie"?kieImageSpec(selected.model):undefined;
 const match=zenmuxImageModels.find(m=>selected.provider==="kie"?m.kieModel===spec?.model:m.candidate.model===selected.model);
 if(!match)return selected.provider==="kie"?[selected]:[];
 const primary=imageCandidate(spec??kieImageSpec(match.kieModel)!);
 return [selected.provider==="kie"?{...primary,model:selected.model}:primary,match.candidate];
}
