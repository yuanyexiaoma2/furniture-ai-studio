import test from "node:test";
import assert from "node:assert/strict";
import type {Prisma} from "../../src/generated/prisma/client";
import {fixture} from "../fixtures/visual-plan";
import {assertBatchConfirmation} from "../../src/lib/interaction-rules";
import {kieImageModels} from "../../src/lib/image-models";

const ready=Promise.withResolvers<void>(),resume=Promise.withResolvers<void>();
const product={id:"p",visualResearch:{inputs:{assetIds:[] as string[],links:[]},cache:null}};
const source={sourceJobId:"source",sourceAssetId:"asset"};
const fake={
 $transaction:<T>(fn:(tx:Prisma.TransactionClient)=>Promise<T>)=>fn(fake as unknown as Prisma.TransactionClient),
 $executeRaw:async()=>0,
 studioLibraryEntry:{findUnique:async()=>null},
 product:{findUnique:async()=>structuredClone(product),findUniqueOrThrow:async()=>structuredClone(product),update:async({data}:{data:Partial<typeof product>})=>Object.assign(product,data)},
 agentSession:{upsert:async()=>({settings:{},id:"s"})},
 agentCard:{updateMany:async()=>({count:0})},
 asset:{count:async()=>1,findMany:async()=>{ready.resolve();await resume.promise;return [];}},
 generationJob:{findFirst:async({where}:{where:unknown})=>{
  assert.deepEqual(where,{productId:"p",createdById:"u",input:{path:["productEditKey"],equals:"key"}});
  return {id:"original",input:{...source,editIntent:"调亮",aspect_ratio:"1:1",resolution:"2K"}};
 }},
};
Object.assign(globalThis,{prisma:fake});

test("旧分析在新竞品参考保存后完成，不得覆盖输入或写回过期缓存",async()=>{
 const {researchCompetitors}=await import("../../src/lib/visual-planning");
 const {saveCompetitorInput}=await import("../../src/lib/visual-reference");
 const pending=researchCompetitors("p","u",fixture.identityLock);
 await ready.promise;
 try{await saveCompetitorInput("p",{assetIds:["new-reference"],links:[]});}finally{resume.resolve();}
 await assert.rejects(pending,/竞品参考已更新/);
 assert.deepEqual(product.visualResearch.inputs.assetIds,["new-reference"]);
 assert.equal(product.visualResearch.cache,null);
});

test("旧商品页重放同一修改直接返回任务，变更内容不能复用同一编号",async()=>{
 const {createEditJob}=await import("../../src/lib/scene-generation");
 assert.equal(await createEditJob("u","p","调亮","1:1","2K",source,"key"),"original");
 await assert.rejects(createEditJob("u","p","调暗","1:1","2K",source,"key"),/编号不一致/);
});

test("方案纠错刷新产品识别，单纯修改场景和自动附加方案继续复用身份",async()=>{
 const {correctsProductIdentity}=await import("../../src/lib/visual-identity");
 for(const text of ["重新识别一下产品","商品的材质不是木头","柜子是三层不是两层","颜色认错了","尺寸有误"])assert(correctsProductIdentity(text),text);
 for(const text of ["不需要重新识别产品，换个场景","背景颜色不对","产品不要换色，调整光线","改成客厅\n已编辑方案：产品颜色不对"])assert(!correctsProductIdentity(text),text);
});

test("多选上限与目录一致，切回手动允许保留原来的全部选择",async()=>{
 const {selectionSchema}=await import("../../src/lib/studio-main");
 const imageIds=kieImageModels.map(m=>m.id);
 for(const auto of [true,false])assert(selectionSchema.safeParse({agentId:"agent",imageId:imageIds[0],auto,imageIds}).success);
});

test("手动模式限定当前图位，失效的档案或图包需重新确认",()=>{
 const session={confirmedProfileId:"profile",confirmedPack:true,mode:"manual"};
 const slots=["old","first","second"].map(id=>({id,method:"ai_scene",goal:"生成",finalAssetId:null,visualPlan:{confirmationCardId:id==="old"?"old":"current"}}));
 assert.throws(()=>assertBatchConfirmation({...session,confirmedPack:false},slots,"current","first"),/确认/);
 assert.throws(()=>assertBatchConfirmation({...session,confirmedProfileId:null},slots,"current","first"),/确认/);
 assert.throws(()=>assertBatchConfirmation(session,slots,"current"),/手动模式/);
 assert.throws(()=>assertBatchConfirmation(session,slots,"current","second"),/终稿/);
 assertBatchConfirmation(session,slots,"current","first");
 assertBatchConfirmation({...session,mode:"quick"},slots,"current");
});

test("对话只保留最近的简短用户要求，当前请求完整且历史去重",async()=>{
 const {requestHistory}=await import("../../src/lib/product-memory");
 const latest="保留原柜门和木纹。".repeat(500);
 const history=requestHistory([latest,latest,"旧要求".repeat(600)+"保持白底","暖色","暖色",...Array.from({length:40},(_,i)=>"第"+i+"轮")]);
 assert.equal(history[0],latest);
 assert.ok(history.length<=20&&history.slice(1).every(s=>s.length<=81));
 assert.ok(history[1].endsWith("保持白底"));
 assert.equal(history.filter(s=>s==="暖色").length,1);
});

test("缺图、复核和混合请求只分析对应图片，生成版本不套用实拍分析",async()=>{
 const {splitImageRequest}=await import("../../src/lib/product-memory");
 const known=new Map([["A","实拍摘要"],["B","实拍摘要"]]);
 const mixed=splitImageRequest(["A","B","C","C","成图"],known,false,new Set());
 assert.deepEqual(mixed,{fresh:["C","成图"],reused:["A","B"],summaries:["实拍摘要"]});
 assert.deepEqual(splitImageRequest(["A","B"],known,true,new Set(["A"])).fresh,["B"]);
 const {correctsProductIdentity}=await import("../../src/lib/visual-identity");
 assert.ok(correctsProductIdentity("帮我重新读图"));
 assert.ok(!correctsProductIdentity("不用重新读图，换个背景"));
});

test("实拍与文档按内容校验，新增不影响旧图，更换、删除、改用途不复用旧结论",async()=>{
 const {evidenceFor,validEvidence,directProductIds}=await import("../../src/lib/product-memory");
 const original={photos:[{id:"A",storageKey:"a",createdAt:new Date(0)}],allDocuments:[{id:"D",assetId:null,text:"80cm"}],facts:{confirmedIdentity:"四门"}} as import("../../src/lib/visual-identity").VisualIdentityInputs;
 const settings={productEvidence:[evidenceFor(original,["A"],[],"外观"),evidenceFor(original,[],["D"],"尺寸")]};
 const expanded={...original,photos:[...original.photos,{id:"B",storageKey:"b",createdAt:new Date(1)}]};
 assert.equal(validEvidence(expanded,settings).length,2);
 assert.deepEqual(validEvidence({...original,photos:[]},settings).map(x=>x.summary),["尺寸"]);
 assert.deepEqual(validEvidence({...original,photos:[{...original.photos[0],storageKey:"new"}]},settings).map(x=>x.summary),["尺寸"]);
 assert.deepEqual(validEvidence({...original,allDocuments:[{...original.allDocuments[0],text:"90cm"}]},settings).map(x=>x.summary),["外观"]);
 const jobs=[{input:{generationMode:"direct",referenceUsage:[{role:"product",assetId:"A"},{role:"source",assetId:"B"},{role:"product",assetId:"已删除"}]}}];
 assert.deepEqual(directProductIds(expanded,jobs),["A"]);
 assert.deepEqual(directProductIds({...expanded,facts:{...expanded.facts,confirmedIdentity:null}},jobs),[]);
});
