import {z} from "zod";
import {slotReferenceSchema,conversationImageSchema} from "./generation-references";

export const patternTypes=["scene_pattern","selling_point_pattern","prop_pool","slot_sequence","case"] as const;
export const patternSchema=z.object({
 id:z.string(),type:z.enum(patternTypes),name:z.string(),categories:z.array(z.string()),
 is_sample:z.boolean(),source:z.enum(["用户提供","Codex 生成的示例","人工确认"]),
 sellingPoints:z.array(z.string()).default([]),content:z.record(z.string(),z.unknown()),
 status:z.enum(["ready","pending_images","draft"]).default("ready"),
});
export type VisualPattern=z.infer<typeof patternSchema>;
export const identityLockSchema=z.object({traits:z.string().min(1),structure:z.string(),materials:z.string(),colors:z.string(),functions:z.array(z.string()),sellingPoints:z.array(z.object({name:z.string(),evidence:z.string(),priority:z.number().int()})).min(1),referenceAssetIds:z.array(z.string()).min(1),identityVersionId:z.string().nullable(),
 usageDesign:z.array(z.object({status:z.enum(["supported","inferred"]),use:z.string().trim().min(1),evidence:z.string().trim().min(1)})).max(5).optional(),
 sceneIdeas:z.array(z.string().trim().min(1)).max(6).optional(),
 searchQuestion:z.string().trim().max(200).nullish(),
 referenceTopics:z.array(z.string().trim().min(1).max(40)).max(10).optional(),
});
const referenceArrangementSchema=z.object({
 sourceId:z.string().min(1),
 area:z.string().trim().min(1),
 observed:z.string().trim().min(1),
 placement:z.string().trim().min(1),
 changeReason:z.string().trim().optional(),
 required:z.boolean().optional(),
});
const slotBaseSchema=z.object({key:z.string().min(1),name:z.string().min(1),slotType:z.enum(["main","scene","dimension","selling_point","detail","installation"]),method:z.enum(["ai_scene","manual_upload"]).optional(),aspectRatio:z.enum(["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9","1:4","4:1","1:8","8:1","auto"]).optional(),sellingPoint:z.string(),scene:z.string(),props:z.array(z.string()),display:z.string(),camera:z.string(),light:z.string(),palette:z.string(),composition:z.string(),needs_post:z.boolean(),postNotes:z.string(),evidence:z.array(z.string()).min(1),notes:z.string().default(""),combinationKey:z.string().default(""),
 libraryAdaptations:z.array(z.object({entryId:z.string().min(1),borrowed:z.string().trim().min(1),adapted:z.string().trim().min(1)})).max(2).optional(),
 referenceArrangement:z.array(referenceArrangementSchema).optional(),
 qualityChecks:z.array(z.string().trim().min(1).max(180)).max(5).optional(),
});
export const directionSchema=slotBaseSchema.omit({key:true,name:true,slotType:true,method:true,aspectRatio:true,notes:true,combinationKey:true}).extend({id:z.string().min(1),label:z.string().min(1),reason:z.string().min(1)});
export const visualSlotSchema=slotBaseSchema.extend({references:z.array(slotReferenceSchema).max(2).optional(),adaptedReferences:z.array(slotReferenceSchema).max(2).optional(),directions:z.array(directionSchema).max(3).optional(),selectedDirectionId:z.string().nullable().optional()});
export const referenceBreakdownSchema=z.object({ref:z.string(),space:z.string(),props:z.array(z.string()),display:z.string(),sellingExpression:z.string(),camera:z.string()});
export const researchSchema=z.object({status:z.enum(["success","skipped"]),note:z.string(),commonScenes:z.array(z.string()),commonExpressions:z.array(z.string()),homogeneity:z.array(z.string()),opportunities:z.array(z.string()),sources:z.array(z.object({title:z.string(),url:z.string().url(),content:z.string()})),cachedAt:z.string(),references:z.array(referenceBreakdownSchema).default([]),supplement:z.object({status:z.enum(["success","skipped"]),note:z.string(),text:z.string(),sources:z.array(z.object({title:z.string(),url:z.string(),content:z.string()}))}).optional()});
export const visualPlanSchema=z.object({version:z.literal(1),productId:z.string(),identityLock:identityLockSchema,research:researchSchema,libraryIds:z.array(z.string()),libraryNote:z.string(),reason:z.string(),slots:z.array(visualSlotSchema).min(1).max(30),createdAt:z.string(),conversationImages:z.array(conversationImageSchema).optional(),propPool:z.array(z.string()).optional(),scenePool:z.array(z.string()).optional(),comparisonScope:z.array(z.string()).optional(),excludedCombinationKeys:z.array(z.string()).optional(),
 identityEvidenceKey:z.string().length(64).optional(),scope:z.enum(["single","pack"]).optional(),
 librarySources:z.array(z.object({entryId:z.string(),name:z.string(),assetId:z.string().optional()})).optional(),
});
export type VisualPlan=z.infer<typeof visualPlanSchema>;
export type VisualSlot=z.infer<typeof visualSlotSchema>;
// 反推文字与来源成对保存；换图后不能把旧文字冒充新图的分析。
export function referenceAdaptationChanged(slot:VisualSlot){
 const key=(refs:VisualSlot["references"])=>JSON.stringify((refs??[]).map(r=>[r.assetId,r.purpose,r.mode??"image"]));
 return (slot.adaptedReferences!==undefined||slot.references?.some(r=>r.mode==="prompt_only"))&&key(slot.references)!==key(slot.adaptedReferences);
}
export function bindPlanningReferences(slots:VisualSlot[],images:z.infer<typeof conversationImageSchema>[]){
 return slots.map(slot=>{
  const references=slot.references?.map(r=>{const image=images.find(i=>i.assetId===r.assetId);return {...r,...(image?.mode?{mode:image.mode}:{})};});
  const hasWrittenAdaptation=references?.some(r=>r.mode==="prompt_only"||[slot,...(slot.directions??[])].some(draft=>draft.referenceArrangement?.some(group=>group.sourceId===r.assetId&&draft.evidence.includes(r.assetId))));
  return {...slot,references,adaptedReferences:hasWrittenAdaptation?references?.map(r=>({...r})):undefined};
 });
}
const arrangementHeading="分区陈列";
const requiredArrangementHeading="必须保留的陈列";
type StagingDraft=Pick<VisualSlot,"display"|"evidence"|"libraryAdaptations"|"referenceArrangement">;

function hasArrangementSource(draft:StagingDraft,sourceId:string,references:VisualSlot["references"]){
 return draft.evidence.includes(sourceId)&&(draft.libraryAdaptations?.some(source=>source.entryId===sourceId)||references?.some(source=>source.assetId===sourceId));
}

// 陈列及其位置一起写入可编辑的画面描述。原图观察和调整原因供核对，不作为出图指令。
export function applyReferenceArrangement(slot:VisualSlot):VisualSlot {
 function apply<T extends StagingDraft>(draft:T):T {
  if(!draft.referenceArrangement?.length)return draft;
  const groups=slot.slotType==="main"||slot.method==="manual_upload"?[]:draft.referenceArrangement.filter(group=>hasArrangementSource(draft,group.sourceId,slot.references));
  if(!groups.length)return {...draft,referenceArrangement:undefined};
  const lines=draft.display.split(/\r?\n/),start=lines.findIndex(line=>line===arrangementHeading||line===requiredArrangementHeading);
  const base=(start<0?draft.display:lines.slice(0,start).join("\n")).trim();
  const placements=(required:boolean)=>[...new Set(groups.filter(group=>Boolean(group.required)===required).map(group=>group.area+" · "+group.placement))];
  const required=placements(true),additional=placements(false);
  return {...draft,referenceArrangement:groups,display:[
   base,
   ...(required.length?[requiredArrangementHeading,...required]:[]),
   ...(additional.length?[arrangementHeading,...additional]:[]),
  ].filter(Boolean).join("\n")};
 }
 const applied=apply(slot);
 return slot.directions?.length?{...applied,directions:slot.directions.map(apply)}:applied;
}
export function requiresDirections(s:VisualSlot,index:number){void index;return (s.directions?.length??0)>0;}
export function selectVisualDirection(slot:VisualSlot,id:string):VisualSlot{const d=slot.directions?.find(d=>d.id===id);if(!d)throw new Error("请选择已有方向");const {id:_,label:__,reason:___,...visual}=d;void _;void __;void ___;return {...slot,...visual,libraryAdaptations:d.libraryAdaptations,referenceArrangement:d.referenceArrangement,qualityChecks:d.qualityChecks,selectedDirectionId:id};}
export function visualPlanDiff(original:VisualPlan,confirmed:VisualPlan){
 const changed=confirmed.slots.flatMap(s=>{const prior=original.slots.find(p=>p.key===s.key);return Object.entries(s).filter(([k,v])=>k!=="combinationKey"&&JSON.stringify(prior?.[k as keyof VisualSlot])!==JSON.stringify(v)).map(([field,after])=>({slotKey:s.key,field,before:prior?.[field as keyof VisualSlot]??null,after}));});
 const removed=original.slots.filter(s=>!confirmed.slots.some(c=>c.key===s.key)).map(s=>({slotKey:s.key,field:"slot",before:s,after:null}));
 return [...changed,...removed];
}
export type IdentityLock=z.infer<typeof identityLockSchema>;
export function composeIdentityLock(identity:IdentityLock){return [identity.traits,"结构与部件："+identity.structure,"材质："+identity.materials,"颜色："+identity.colors,"资料支持的功能："+identity.functions.join("；")].join("\n");}
const normalized=(s:string)=>s.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu,"");
export function visualCombinationKey(slot:VisualSlot){return [slot.scene,[...slot.props].sort().join("|"),slot.display,slot.camera].map(normalized).join("::");}
export function validateVisualPlan(raw:unknown,previousKeys:string[]=[]){
 const plan=visualPlanSchema.parse(raw),slotKeys=new Set<string>();
 // 历史组合保留用于提示和追溯，不把审美建议变成生成门槛。
 void previousKeys;
 for(const s of plan.slots){
  if(slotKeys.has(s.key))throw new Error("图位标识重复");slotKeys.add(s.key);
  if(referenceAdaptationChanged(s))throw new Error("参考图或用途已更换，请点“按意见重写”更新画面描述，再确认方案");
  if(new Set(s.references?.map(r=>r.assetId)).size!==(s.references?.length??0))throw new Error("同一图位不能重复绑定参考图");
  for(const ref of s.references??[])if(!plan.conversationImages?.some(i=>i.assetId===ref.assetId&&i.role==="reference")||plan.identityLock.referenceAssetIds.includes(ref.assetId))throw new Error("参考图必须来自当前对话的参考图，不能作为产品身份实拍");
  s.combinationKey=visualCombinationKey(s);
  if(!s.evidence.every(id=>plan.libraryIds.includes(id)||id==="identityLock"||s.references?.some(r=>r.assetId===id)||plan.research.references.some(r=>r.ref===id)||plan.research.sources.some(r=>r.url===id)||plan.research.supplement?.sources.some(r=>r.url===id)))throw new Error("方案引用了未检索的依据");
  for(const version of [s,...(s.directions??[])]){
   const borrowedIds=(version.libraryAdaptations??[]).map(a=>a.entryId);
   if(new Set(borrowedIds).size!==borrowedIds.length||borrowedIds.some(id=>!version.evidence.includes(id)||!plan.librarySources?.some(source=>source.entryId===id)))throw new Error("图位引用的素材及适配记录不一致");
   if(version.referenceArrangement?.some(group=>!hasArrangementSource(version,group.sourceId,s.references)))throw new Error("图位的陈列记录缺少对应参考来源");
  }
 }
 return plan;
}
export function retrievePatterns(rows:unknown[],category:string,sellingPoints:string[]){
 if(!category.trim()||category==="待确认")return {entries:[] as VisualPattern[],note:"产品品类尚未确认，暂不检索品类经验"};
 const eligible=rows.flatMap(r=>{const p=patternSchema.safeParse(r);return p.success&&!p.data.is_sample&&p.data.status==="ready"?[p.data]:[];});
 const matches=(p:VisualPattern)=>p.categories.some(c=>c===category||c.includes(category)||category.includes(c));
 const exact=eligible.filter(matches);
 // 相近品类是显式映射，不能把任意不相关示例当作经验。
 const families=[["鞋架","shoe_rack_vertical","置物架","收纳架","书架"],["浴室柜","马桶架","浴室收纳"],["边桌","茶几","床头柜"]];
 const family=families.find(f=>f.some(c=>category.includes(c)));
 const related=family?eligible.filter(p=>p.categories.some(c=>family.some(f=>c.includes(f)))):[];
 const pool=exact.length?exact:related;
 return {entries:pool.map((p,i)=>({p,i,score:p.sellingPoints.reduce((n,s)=>n+(sellingPoints.some(t=>t.includes(s)||s.includes(t))?2:0),0)})).sort((a,b)=>b.score-a.score||a.i-b.i).slice(0,40).map(x=>x.p),note:exact.length?"使用同品类经验":related.length?"没有同品类经验，使用相近品类经验；具体功能以本产品实拍为准":"没有可用的同品类或相近品类经验，本方案仅依据本产品和可用竞品资料"};
}
export function composeVisualSlot(slot:VisualSlot){
 const display=slot.display.split(/\r?\n/).map(line=>line===arrangementHeading?"分区陈列（沿用各区域的用途、层次和疏密）":line).join("\n");
 if(slot.slotType==="scene"){
  // 以最终画面描述为准。参考观察、适配理由和旧建议留在方案记录。
  return [
   `场景与必须出现的空间标志：${slot.scene}`,
   `主体露出与构图：${slot.composition}`,
   `机位：${slot.camera}`,
   `陈列：${display}`,
   `画面目标：${slot.sellingPoint}`,
   slot.props.length?`环境配饰建议（按上述分区搭配）：${slot.props.join("、")}`:"",
   `光线：${slot.light}`,`环境色调：${slot.palette}`,
   "产品结构、部件数量和尺寸比例保持不变。没有明确局部要求时商品完整入画。确保本图位指定的部位不被周边物件遮挡。",
   slot.needs_post?"只生成干净摄影底图，为后期设计留白。":"",
  ].filter(Boolean).join("\n");
 }
 return [`画面目标：${slot.sellingPoint}`,`空间：${slot.scene}`,`环境配饰：${slot.props.join("、")||"无"}`,`陈列：${display}`,`机位：${slot.camera}`,`光线：${slot.light}`,`环境色调：${slot.palette}`,`构图：${slot.composition}`,slot.slotType==="main"?"亚马逊主图：纯白背景RGB(255,255,255)，产品完整入画且长边占画面至少85%，输出长边不少于2000像素。":"",slot.slotType==="detail"?"允许局部取景；所有可见结构必须真实，未验证的拆卸状态不得展示。":"产品结构、部件数量和尺寸比例保持不变，产品完整入画。",slot.needs_post?"只生成干净摄影底图，为后期设计留白。":"",slot.notes].filter(Boolean).join("\n");
}

// 限制集中在最终包装层，内部引用只留在元数据里。
export const IMAGE_CONTENT_RULE="画面中不得出现任何文字、字母、数字、图标、标注线、尺寸线、水印、logo。";
const IMAGE_SURFACE_RULE="配饰采用无字无品牌的素面设计：标签、书脊、时钟显示屏和装饰画署名处保持空白。";
export function sanitizePrompt(text:string,identifiers:string[]=[]){
 let clean=text;
 for(const id of [...identifiers].filter(Boolean).sort((a,b)=>b.length-a.length))clean=clean.split(id).join("");
 clean=clean.replace(/\b[a-z][a-z0-9]{23,31}\b/gi,"").replace(/\b(?:SKU|productId|assetId|templateId|slotId|combinationKey)\s*[:：=]?\s*[A-Za-z0-9_-]+/gi,"");
 // 明确物理尺寸转换为相对表达，不把 cm 数字带给生图模型。
 clean=clean.replace(/\d+(?:\.\d+)?\s*(?:[x×*]\s*\d+(?:\.\d+)?\s*){1,3}(?:cm|mm|厘米|毫米|m|米|inch(?:es)?|英寸)/gi,"与实拍一致的长宽高比例");
 clean=clean.replace(/\d+(?:\.\d+)?\s*(?:cm|mm|厘米|毫米|米|inch(?:es)?|英寸)/gi,"与实拍一致的比例");
 clean=clean.replace(/(?:\d+(?:\.\d+)?\s*(?:-|–|~|至)\s*)?\d+(?:\.\d+)?\s*(?:kg|千克|公斤|lb|磅)/gi,"经资料确认的承载范围");
 // 方案里的后期需求不可混入摄影提示词。
 clean=clean.split(/\r?\n/).filter(line=>![IMAGE_CONTENT_RULE,IMAGE_SURFACE_RULE].includes(line.trim())).join("\n");
 return clean.replace(/\n{3,}/g,"\n\n").trim();
}
export function wrapImagePrompt(text:string,identifiers:string[]=[]){return sanitizePrompt(text,identifiers)+"\n"+IMAGE_SURFACE_RULE+"\n"+IMAGE_CONTENT_RULE;}
