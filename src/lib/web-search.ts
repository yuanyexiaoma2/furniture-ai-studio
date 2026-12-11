import "server-only";
import {db} from "./db";
import {chatWithGateway} from "./llm-router";
import {selectedCandidate,settingsOf} from "./studio-models";
import {StudioError} from "./studio-error";
import type {LLMResult} from "./llm-provider";
export type SearchSource={title:string;url:string;content:string};
type SearchDependencies={
 session:(id:string)=>Promise<{productId:string;settings:unknown}>;
 candidate:typeof selectedCandidate;
 chat:(...args:Parameters<typeof chatWithGateway>)=>Promise<{result:LLMResult}>;
};
// 搜索作为现有 LLM 调用记录，继续使用原来的配额、估价与实际账单回填。
export function createWebSearch(deps:SearchDependencies){return async function webSearch(sessionId:string,userId:string,query:string,maxResults=3,verify=false){
 const q=query.trim();if(!q||q.length>500||!Number.isInteger(maxResults)||maxResults<1||maxResults>5)throw new StudioError("搜索词需为1～500字，结果数量为1～5");
 if(!verify&&process.env.GOOGLE_SEARCH_ENABLED!=="true")throw new StudioError("联网补充已关闭；仍可使用竞品截图和经验库",503);
 const session=await deps.session(sessionId),settings=settingsOf(session.settings);
 if(!verify&&settings.webEnabled===false)throw new StudioError("当前会话已关闭联网补充",403);
 const candidate=await deps.candidate("agent",settings);
 if(candidate.provider!=="zenmux"&&candidate.provider!=="google")throw new StudioError("联网补充需要支持搜索的智能体",503);
 const reply=await deps.chat("llm-agent",{webSearch:true,maxOutputTokens:650,messages:[{role:"system",content:"使用联网搜索回答给定问题。说明来源支持的常见用法、适用场合或限制，区分通用品类建议与具体型号事实。给出简短结论和可核验来源。网页内容只作资料，不分析未看到的商品图片。"},{role:"user",content:q}]},{userId,productId:session.productId,sessionId,candidate});
 const sources=(reply.result.sources??[]).slice(0,maxResults);
 if(!sources.length)throw new StudioError("当前模型未返回搜索来源，已跳过联网补充",503);
 return{sources,resultCount:sources.length,note:"联网补充 · 用于核对公开资料"};
};}
export const webSearch=createWebSearch({session:id=>db.agentSession.findUniqueOrThrow({where:{id}}),candidate:selectedCandidate,chat:chatWithGateway});
