import "server-only";
import {db} from "./db";
import {json} from "./agent-state";
import {configureTask14Models} from "./configure-task14-models";
import {DEFAULT_AGENT} from "./agent-default";
import {imageCandidate,kieImageModels} from "./image-models";

// 仅登记用户授权的模型目录，不执行模型探测或真实生成，保留历史probe与调用记录。
export async function configureStudioModels(imageIds:string[]=[]){
 const images=kieImageModels.map(spec=>({id:spec.id,name:spec.name,kind:"image",candidate:imageCandidate(spec)}));
 const selectedIds=new Set(imageIds);
 const targeted=selectedIds.size>0;
 const entries=targeted?images.filter(entry=>selectedIds.has(entry.id)):[{id:DEFAULT_AGENT.id,name:DEFAULT_AGENT.name,kind:"agent",candidate:DEFAULT_AGENT.candidate},...images];
 if(targeted&&entries.length!==selectedIds.size)throw new Error("指定的生图模型 ID 不在项目目录中");
 const defaults={enabled:true,visible:true};
 await db.$transaction(entries.map(entry=>{
  const data={name:entry.name,kind:entry.kind,candidate:json(entry.candidate)};
  return db.studioModel.upsert({where:{id:entry.id},create:{id:entry.id,...data,...defaults},update:targeted?data:{...data,...defaults}});
 }));
 if(!targeted)await configureTask14Models();
 return entries.map(({id,name,kind,candidate})=>({id,name,kind,provider:candidate.provider,model:candidate.model}));
}
