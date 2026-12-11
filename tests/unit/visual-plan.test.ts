import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import sharp from "sharp";
import {adaptCategoryPatterns} from "../../src/lib/category-pattern-seed";
import {retrievePatterns,validateVisualPlan,applyReferenceArrangement,bindPlanningReferences,referenceAdaptationChanged,composeVisualSlot,selectVisualDirection,sanitizePrompt,wrapImagePrompt,IMAGE_CONTENT_RULE,type VisualSlot} from "../../src/lib/visual-plan-rules";
import {libraryPhotoId,planningImageManifest,retrieveInspiration} from "../../src/lib/library-inspiration";
import {buildScenePrompt} from "../../src/prompts/scene";
import {compositeMaskedEdit} from "../../src/lib/masked-edit";
import {fixture} from "../fixtures/visual-plan";

const raw=JSON.parse(readFileSync("docs/seeds/shoe-rack-vertical.json","utf8")),entries=adaptCategoryPatterns(raw);
test("种子转换：五种类型齐全，产品身份和具体尺寸不进入经验库",()=>{
 assert.equal(entries.length,24);assert.equal(new Set(entries.map(e=>e.type)).size,5);
 const text=JSON.stringify(entries);for(const value of ["132","32.5","19cm","13.5cm","2根白色立柱","7块原木色层板","sku_identity"])assert.equal(text.includes(value),false,value);
 assert.ok(entries.every(e=>e.is_sample===false&&e.source==="用户提供"));
});
test("检索：排除示例和待上传案例",()=>{const result=retrievePatterns([...entries,{...entries[0],id:"sample",is_sample:true}],"鞋架",["窄空间"]);assert.equal(result.entries.length,15);assert.ok(result.entries.every(e=>e.id!=="sample"&&e.status==="ready"));});
test("检索：缺同品类时明确相近品类；无关联不乱用",()=>{assert.match(retrievePatterns(entries,"书架",[]).note,/相近品类/);assert.equal(retrievePatterns(entries,"餐桌",[]).entries.length,0);});
test("参考库按具体画面目标匹配跨品类，同品类的不同商品和图位可以用不同原图",()=>{
 const make=(id:string,category:string,name:string,description:string)=>({
  id,type:"scene_pattern",name,categories:[category],is_sample:false,source:"用户提供",status:"ready",
  content:{display:description,originalImageRef:"asset-"+id},
 });
 const pass=make("pass","边柜","通行留白","狭窄通道的留白，软凳避开门口动线");
 const access=make("access","换鞋凳","桌下留空","正面留出膝部空间，椅子轻推入内");
 const lighting=make("lighting","餐边柜","逆光下的轮廓","柔和侧逆光、靠窗侧光、浅墙突出线条");
 const surface=make("surface","矮柜","摆放关系","开门侧留空、双门前可以蹲下拿取");
 const rows=[pass,access,lighting,surface,
  {...access,id:"sample",is_sample:true},{...surface,id:"draft",status:"draft"},
  {...lighting,id:"deleted",type:"saved_reference"},
 ];
 const best=(category:string,topics:string[],intent:string[]=[])=>retrieveInspiration(rows,category,topics,intent).entries[0]?.id;
 assert.equal(best("升降桌",["桌下留空","膝部空间"]),"access");
 assert.equal(best("升降桌",["桌下留空"],["希望用柔和侧逆光突出线条"]),"lighting");
 assert.equal(best("三门鞋柜",["开门侧留空"]),"surface");
 assert.equal(best("圆餐桌",[],["入口旁，留出门口动线"]),"pass");
 assert.equal(best("藤椅",["靠背编织细节"]),undefined);
 assert.equal(libraryPhotoId({...lighting,type:"scene_pattern",source:"用户提供",status:"ready",sellingPoints:[]}),"asset-lighting");
 assert.equal(libraryPhotoId({...lighting,type:"case",source:"人工确认",status:"ready",sellingPoints:[],content:{originalImageRefs:["one","two"]}}),undefined);
});
test("策划图的图片顺序明确，用户参考优先，库图不重复或占用必要照片",()=>{
 const photos=["product"];
 const user=[{assetId:"ref",purpose:"机位"}];
 const library=[{entryId:"same",assetId:"product"},{entryId:"already",assetId:"ref"},{entryId:"text-only"},
  ...["a","b","c","d"].map(id=>({entryId:"entry-"+id,assetId:id})),{entryId:"duplicate",assetId:"a"}];
 const manifest=planningImageManifest(photos,user,library);
 assert.deepEqual(manifest.map(({assetId,role,imageIndex})=>[assetId,role,imageIndex]),[
  ["product","product",1],["ref","user_reference",2],["a","library",3],["b","library",4],["c","library",5],["d","library",6],
 ]);
 assert.equal(planningImageManifest(photos,user,library,3).filter(image=>image.role==="library").length,3);
 const explicit=Array.from({length:10},(_,i)=>({assetId:"user-"+i}));
 assert.equal(planningImageManifest(photos,explicit.slice(0,8),library).filter(image=>image.role==="library").length,1);
 assert.equal(planningImageManifest(photos,explicit,library).length,11);
});
test("泛化交付词不把楼梯花架变成折叠边桌的候选场景",()=>{
 const make=(id:string,name:string,category:string,display:string)=>({
  id,type:"scene_pattern",name,categories:[category],status:"ready",is_sample:false,source:"用户提供",content:{display},
 });
 const flower=make("flower","楼梯脚下展示植物组合","花架","根据当前商品和周围的家具安排楼梯转角，落地灯与多盆绿植分组。");
 flower.content=Object.assign(flower.content,{sourceFile:"沙发旁平板观影.jpg",referenceUsage:"坐姿随手取放饮品"});
 const use=make("chair","单椅旁布置休闲角","休闲椅","沙发旁平板观影，坐姿随手取放饮品。");
 const topics=["沙发旁平板观影","坐姿随手取放饮品"];
 const intent=["用这款竹制折叠边桌做四张电商场景图。根据当前商品参考项目素材库，保持比例。画面里的家具不要遮挡产品。"];
 assert.deepEqual(retrieveInspiration([flower,use],"边桌",topics,intent).entries.map(entry=>entry.id),["chair"]);
 assert.equal(retrieveInspiration([flower,use],"边桌",topics,["楼梯转角，与周边摆设协调"]).entries.some(entry=>entry.id==="flower"),true);
});
test("方案：允许复用满意的场景、道具和历史组合",()=>{
 const p=validateVisualPlan(fixture);assert.ok(p.slots[0].combinationKey);
 assert.doesNotThrow(()=>validateVisualPlan(p,[p.slots[0].combinationKey]));
 assert.doesNotThrow(()=>validateVisualPlan({...p,slots:[p.slots[0],{...p.slots[0],key:"other",props:["花瓶"]}]}));
 assert.doesNotThrow(()=>validateVisualPlan({...p,slots:[p.slots[0],{...p.slots[0],key:"other",scene:"衣帽间"}]}));
});
test("方案：拒绝伪造依据、重复图位",()=>{assert.throws(()=>validateVisualPlan({...fixture,slots:[{...fixture.slots[0],evidence:["fake"]}]}),/依据/);assert.throws(()=>validateVisualPlan({...fixture,slots:[fixture.slots[0],fixture.slots[0]]}),/图位标识/);});
test("图位可引用已返回的联网来源，也可仅依据实拍和档案自主策划",()=>{
 const url="https://example.org/use";
 const plan={...fixture,libraryIds:[],research:{...fixture.research,supplement:{status:"success",note:"用途依据",text:"品类常见用法",sources:[{title:"来源",url,content:"说明"}]}}};
 assert.doesNotThrow(()=>validateVisualPlan({...plan,slots:[{...fixture.slots[0],evidence:["identityLock",url]}]}));
 assert.doesNotThrow(()=>validateVisualPlan({...plan,slots:[{...fixture.slots[0],evidence:["identityLock"]}]}));
 assert.throws(()=>validateVisualPlan({...plan,slots:[{...fixture.slots[0],evidence:["https://example.org/unverified"]}]}),/依据/);
});
test("图位冻结来源及检查项，未检索的条目不能伪造，换方向清掉旧借鉴记录",()=>{
 const adaptation={entryId:"scene-a",borrowed:"侧光照亮玄关前景",adapted:"沿产品实拍角度从画左用侧光"};
 const source={entryId:"scene-a",name:"玄关侧光",assetId:"library-asset"};
 const slot={...fixture.slots[0],libraryAdaptations:[adaptation],qualityChecks:["主体轮廓清楚"]};
 const plan=validateVisualPlan({...fixture,librarySources:[source],slots:[slot]});
 assert.deepEqual(plan.slots[0].libraryAdaptations,[adaptation]);
 assert.throws(()=>validateVisualPlan({...plan,librarySources:[]}),/适配记录不一致/);
 assert.throws(()=>validateVisualPlan({...plan,slots:[{...slot,evidence:["identityLock"]}]}),/适配记录不一致/);
 const alternate={...slot,id:"alt",label:"另一方向",reason:"新的机位",libraryAdaptations:undefined,qualityChecks:["露出产品左侧"]};
 const selected=selectVisualDirection({...slot,directions:[alternate]},"alt");
 assert.equal(selected.libraryAdaptations,undefined);
 assert.deepEqual(selected.qualityChecks,["露出产品左侧"]);
});
test("玄关桌按参考分区保留整组组合，旧商品部件只存在于观察记录",()=>{
 const base:VisualSlot={
  ...fixture.slots[0],display:"玄关桌靠墙，桌前保留进门动线。",
  scene:"左侧斜向楼梯和踏步可见，桌子在楼梯下低墙旁。",
  composition:"下层板和两组脚架完整可见。",
  notes:"参考曾经用过圆镜，最终采用另外的背景。",
  libraryAdaptations:[{entryId:"scene-a",borrowed:"桌面两端及下方各有安排",adapted:"道具换到新品已有的支撑面"}],
  referenceArrangement:[
   {sourceId:"scene-a",area:"桌面左侧",observed:"台灯旁叠两本书，矮陶盒放在书上。",placement:"左端一盏台灯，靠内叠两本书，最上面放浅陶托盘。",required:true},
   {sourceId:"scene-a",area:"下层板",observed:"原桌缝有黑色布兜，放了两册画册和一个盒子。",placement:"下层右侧平放两册画册，深色收纳盒靠另一端。",changeReason:"本品只有下层板，所以让道具依现有部件分放。"},
   {sourceId:"scene-a",area:"桌侧地面",observed:"地毯边缘旁有一盆落地绿植。",placement:"右脚外侧半步放一盆落地绿植，窄地毯沿过道边缘铺开。"},
  ],
 };
 const slot=applyReferenceArrangement(base);
 const compiled=composeVisualSlot(slot);
 const prompt=buildScenePrompt("木色桌，黑色脚架",compiled);
 assert.deepEqual(applyReferenceArrangement(slot),slot);
 assert.match(prompt,/指定的空间标志、商品露出范围和机位必须实际入画/);
 assert.match(prompt,/普通配饰可换成用途、体量和风格相近的物件/);
 assert.match(prompt,/左侧斜向楼梯[\s\S]*\n必须保留的陈列\n桌面左侧/);
 assert.ok(prompt.indexOf("下层板和两组脚架完整可见")<prompt.indexOf("环境配饰建议"));
 assert.match(compiled,/必须保留的陈列\n桌面左侧/);
 assert.doesNotMatch(prompt,/自由选择|圆镜/);
 assert.match(compiled,/桌面左侧 · 左端一盏台灯，靠内叠两本书/);
 assert.match(compiled,/下层板 · 下层右侧平放两册画册，深色收纳盒靠另一端/);
 assert.match(compiled,/桌侧地面 · 右脚外侧半步放一盆落地绿植/);
 assert.doesNotMatch(compiled,/黑色布兜|本品只有下层板|scene-a/);
 assert.doesNotMatch(composeVisualSlot({...slot,display:"只在右后侧放一只花瓶。"}),/陶托盘|收纳盒|落地绿植/);
 const bogus={...base,referenceArrangement:[...base.referenceArrangement!,{sourceId:"fake",area:"墙面",observed:"来路不明",placement:"放置未核实物件"}]};
 assert.doesNotMatch(composeVisualSlot(applyReferenceArrangement(bogus)),/未核实物件/);
 assert.doesNotMatch(composeVisualSlot(applyReferenceArrangement({...base,slotType:"main"})),/分区陈列/);
});
test("有直传参考图的开放衣架按图适配时冻结分区，切换方向以对应分区和机位为准",()=>{
 const reference={assetId:"closet-ref",purpose:"复用衣帽间挂放和地面陈列",mode:"image" as const};
 const slot:VisualSlot={
  ...fixture.slots[0],key:"coat-rack",name:"开放衣架",display:"",evidence:["closet-ref"],references:[reference],
  referenceArrangement:[
   {sourceId:"closet-ref",area:"上部挂钩",observed:"上方有不同长度的衣物和两个包。",placement:"靠后挂长外套，外侧挂短夹克，两个小包挂在同侧，给长衣留出落距。"},
   {sourceId:"closet-ref",area:"靠墙地面",observed:"柜上搁一个鞋盒，地面有一对可穿鞋。",placement:"浅编织筐收纳鞋盒，放在靠墙地面，筐旁一双鞋齐放。",changeReason:"当前商品没有搁板，盒子移到墙边且保持试鞋区畅通。"},
  ],
 };
 const [bound]=bindPlanningReferences([slot],[{...reference,role:"reference"}]);
 const applied=applyReferenceArrangement(bound);
 assert.equal(referenceAdaptationChanged(applied),false);
 assert.equal(referenceAdaptationChanged({...applied,references:[]}),true);
 assert.deepEqual(applyReferenceArrangement(applied),applied);
 assert.match(composeVisualSlot(applied),/两个小包挂在同侧/);
 assert.match(composeVisualSlot(applied),/浅编织筐收纳鞋盒/);
 const alternate={...applied,id:"door-side",label:"门边",reason:"挂衣与门垫",display:"朝门边留宽。",
  referenceArrangement:[{sourceId:"closet-ref",area:"玄关地面",observed:"门口有横放地毯。",placement:"门内横铺浅色素面地毯，衣架支脚旁留空。"}]};
 const selected=selectVisualDirection(applyReferenceArrangement({...slot,directions:[alternate]}),alternate.id);
 assert.match(composeVisualSlot(selected),/门内横铺浅色素面地毯/);
 assert.doesNotMatch(composeVisualSlot(selected),/两个小包|浅编织筐/);
});
test("最终摄影意图：后期说明、内部依据不进入提示词",()=>{const text=composeVisualSlot(fixture.slots[0]);assert.ok(text.includes("干净摄影底图"));assert.equal(text.includes("scene-a"),false);assert.equal(text.includes("尺寸后期添加"),false);});
test("sanitizePrompt：去掉 SKU、内部 ID 和物理尺寸，保留结构事实",()=>{
 const text=sanitizePrompt("SKU: WN81XJ01G2，productId=cmv9b8fmb0000o4v8eym7cy21。高132cm，28x28cm，间距13.5厘米，8层架，原木纹理",["WN81XJ01G2"]);
 assert.doesNotMatch(text,/WN81|cmv9|132|13\.5|28x28/);assert.match(text,/8层/);assert.match(text,/原木纹理/);
});
test("最终限制只追加一次",()=>{const once=wrapImagePrompt("摄影输入"),twice=wrapImagePrompt(once);assert.equal(twice,once);assert.equal(twice.split(IMAGE_CONTENT_RULE).length,2);});
test("蒙版合成：黑色区域逐像素保留，白色区域替换",async()=>{
 const original=await sharp({create:{width:4,height:4,channels:3,background:"#ff0000"}}).png().toBuffer(),generated=await sharp({create:{width:4,height:4,channels:3,background:"#0000ff"}}).png().toBuffer();
 const mask=await sharp(Buffer.from([255,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]),{raw:{width:4,height:4,channels:1}}).png().toBuffer();
 const result=await sharp(await compositeMaskedEdit(original,generated,mask)).raw().toBuffer();assert.deepEqual([...result.slice(0,3)],[0,0,255]);for(let i=3;i<result.length;i+=3)assert.deepEqual([...result.slice(i,i+3)],[255,0,0]);
});
test("蒙版尺寸不符拒绝合成",async()=>{const image=await sharp({create:{width:4,height:4,channels:3,background:"white"}}).png().toBuffer(),mask=await sharp({create:{width:2,height:2,channels:3,background:"black"}}).png().toBuffer();await assert.rejects(compositeMaskedEdit(image,image,mask),/尺寸/);});
