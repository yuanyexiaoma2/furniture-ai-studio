import test from "node:test";
import assert from "node:assert/strict";
import {chooseImages,filePart,orderedShots,shotName,jobStage,type Shot} from "../../src/lib/delivery";
import {planOptionsSchema,planRequestText} from "../../src/lib/studio-rules";
import {frameGrid} from "../../src/lib/canvas-arrangement";
function row(id:string):Shot{
 return {id,finalAssetId:id+"2",jobs:[3,2,1].map(index=>({assets:[{id:id+index}],input:index===3?{baseAssetId:id+1,postKind:"typeset"}:{}}))} as unknown as Shot;
}
test("原图、终稿、排版版和选中导出分别取正确版本，顺序独立于原方案",()=>{
 const original=[row("a"),row("b")],slots=orderedShots(original,["b","a"]);
 assert.deepEqual(original.map(r=>r.id),["a","b"]);
 for(const [mode,ids] of Object.entries({latest:["b3","a3"],final:["b2","a2"],pair:["b3","b1","a3","a1"],original:["b1","a1"],selected:["b2","a1"],all:["b3","b2","b1","a3","a2","a1"]})){
  assert.deepEqual(chooseImages(slots,mode as Parameters<typeof chooseImages>[1],["a1","b2","foreign"]).map(v=>v.id),ids);
 }
});
test("从直接生图意图提取名称，自定义名称不变，导出名不含路径",()=>{
 assert.equal(shotName("单张生图 1","请生成一张窗边午睡，柔光"),"窗边午睡");
 assert.equal(shotName("自选","其他"),"自选");
 assert.equal(filePart("卧室/场景:1"),"卧室_场景_1");
});
test("三列按本行最高图位换行",()=>{
 const place=frameGrid(),size={width:288,height:300};
 assert.deepEqual([place(size),place({...size,height:570}),place(size),place(size)],[{x:0,y:0},{x:340,y:0},{x:680,y:0},{x:0,y:646}]);
});
test("进度以服务商轮询为准，不伪造已生成",()=>{
 const j={accepted:true,status:"running" as const,input:{},provider:"kie",fallback:false};
 assert.match(jobStage(j),/等待结果/);
 assert.match(jobStage({...j,input:{pollStage:"waiting"}}),/排队/);
 assert.match(jobStage({...j,input:{pollStage:"generating"}}),/生成/);
 assert.match(jobStage({...j,input:{kieResultReady:true}}),/保存/);
});
test("套图要求只在主动指定时写入，张数和比例使用现有策划范围",()=>{
 assert.equal(planRequestText("请策划"),"请策划");
 assert.equal(planRequestText("请策划",{count:6,ratio:"3:4"}),"请策划\n套图要求：共 6 张，图片比例 3:4。");
 assert.equal(planRequestText("",{ratio:"16:9"}),"套图要求：图片比例 16:9。");
 for(const input of [{count:0},{count:13},{count:1.5},{ratio:"12:5"}])assert(!planOptionsSchema.safeParse(input).success);
});
