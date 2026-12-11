import "server-only";
import {db} from "./db";
import {json} from "./agent-state";
import {studioAgents,canonicalAgentId,preserveProbeHistory} from "./agent-models";
import type {ModelCandidate} from "./models.config";

export async function configureTask14Models(agentIds:string[]=[]){
 const requested=new Set(agentIds),targeted=requested.size>0;
 const models=targeted?studioAgents.filter(model=>requested.has(model.id)):studioAgents;
 if(targeted&&models.length!==requested.size)throw new Error("指定的智能体 ID 不在项目目录中");
 return db.$transaction(async tx=>{
  if(!targeted)await tx.studioModel.deleteMany({where:{kind:"agent",OR:[{id:"agent-zenmux"},{candidate:{path:["model"],equals:"google/gemini-2.5-pro"}}]}});
  const rows=await tx.studioModel.findMany({where:{kind:"agent"}});
  for(const definition of models){
   const related=rows.filter(r=>canonicalAgentId(r.id)===definition.id),current=related.find(r=>r.id===definition.id);
   const previous=current??related[0];
   const previousProbe=previous?.probe as {history?:unknown}|undefined;
   const modelChanged=previous&&(previous.candidate as ModelCandidate).model!==definition.candidate.model;
   const probe=preserveProbeHistory(modelChanged?{history:previousProbe?.history}:previousProbe??{},related);
   const data={name:definition.name,kind:"agent",candidate:json(definition.candidate),probe:json(probe)};
   const availability={enabled:true,visible:true};
   await tx.studioModel.upsert({where:{id:definition.id},create:{id:definition.id,...data,...availability},update:{...data,...(targeted?availability:{})}});
   // 保留旧行及其探测证据，旧ID作为别名解析；目录只显示规范行。
   for(const alias of related.filter(r=>r.id!==definition.id))await tx.studioModel.update({where:{id:alias.id},data:{candidate:json(definition.candidate),probe:json({...alias.probe as object,aliasOf:definition.id})}});
  }
  return models.map(m=>({id:m.id,model:m.candidate.model,provider:m.candidate.provider}));
 });
}
