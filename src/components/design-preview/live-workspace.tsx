/* eslint-disable @next/next/no-img-element -- 通过鉴权接口读取私有图片。 */
"use client";
import {SavedReferences} from "./saved-references";
import {SkuDeleteButton} from "./sku-delete-button";
import {DirectImageDialog} from "./direct-image-dialog";
import {conversationImages,type SlotReference} from "@/lib/generation-references";
import {submitEditImmediately} from "@/lib/direct-submission";
import {QuestionsCard,ProfileForm} from "./interaction-cards";
import {currentGenerationSlot,type UserQuestion} from "@/lib/interaction-rules";
import {VersionHistory} from "./version-history";
import {VisualPlanCard} from "./visual-plan-card";
import type {VisualPlan} from "@/lib/visual-plan-rules";
import {SHOW_UNCONNECTED_FEATURES} from "@/lib/ui-features";
import {Suspense,useCallback,useEffect,useRef,useState} from "react";
import Link from "next/link";
import {useSearchParams,useRouter} from "next/navigation";
import {useDropzone} from "react-dropzone";
import {toast} from "sonner";
import {PanelLeftClose,MessageCircle,WandSparkles,LoaderCircle,SlidersHorizontal} from "@/components/icons/concept-icons";
import {TipButton} from "./app";
import {Workspace} from "./canvas";
import {imageActionIntents} from "@/prompts/image-actions";
import {useCanvasPersistence,useCanvasSession} from "./canvas-session";
import {usePreviewStore} from "./store";
import {WorkspaceProgress} from "./workspace-progress";
import {consumeAgentStream} from "@/lib/agent-stream";
import type {AgentEvent} from "@/lib/planning-agent";
import {defaultPackPrompt,useLiveStore,studioFetch,activateLiveProduct,isLiveProduct,liveProjectEpoch} from "./live-store";
import {useModelStore,resolveSelection,demoSession,availableModels} from "./model-store";
import {startWorkspaceSettings,flushWorkspaceSettings} from "./workspace-settings";
import {useStudioAccess} from "./studio-access";
import {workspaceMessageText} from "@/lib/workspace-messages";

import {ComposerToolbar} from "./model-picker";
import {clipboardImageFiles} from "./clipboard-images";
import {Button} from "./ui/button";
import {Textarea} from "./ui/textarea";
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from "./ui/sheet";
import {Popover,PopoverTrigger,PopoverContent} from "./ui/popover";
import {Command,CommandInput,CommandList,CommandEmpty,CommandGroup,CommandItem} from "./ui/command";
export {RealExport} from "./production-room";
import {Upload,Shapes,Check,ChevronDown} from "@/components/icons/concept-icons";
import {IconBadge} from "@/components/icons/icon-badge";
import {taskCatalog} from "@/design-preview/mock/tasks";
import {type Profile} from "@/lib/profile-rules";
import {shotLabels,type ShotAngle} from "@/design-preview/library/types";
import type {ActionRequest} from "./contracts";
const editRequestKeys=new Map<string,string>();
const notify=(e:unknown)=>toast.error(e instanceof Error?e.message:"操作失败，请稍后重试");
const hasPackPhoto=(files:File[])=>files.some(file=>/\.(jpe?g|png|webp)$/i.test(file.name));
export function RealWorkspace(){return <Suspense fallback={<div>正在打开工作台…</div>}><RealWorkspaceInner/></Suspense>;}
function RealWorkspaceInner(){
 const live=useLiveStore(),router=useRouter(),params=useSearchParams(),id=params.get("sku")??"",initialized=useRef(false);
 const tool=params.get("tool"),imageId=params.get("image")??"";
 const packEntry=tool==="pack"&&!id;
 const [uploading,setUploading]=useState(false);
 const pendingUploads=useRef(0),uploadQueue=useRef(Promise.resolve());
 const [directOpen,setDirectOpen]=useState(tool==="direct"),[settingsIssue,setSettingsIssue]=useState({productId:"",message:""});
 const consumeTool=()=>{const url=new URL(window.location.href);url.searchParams.delete("tool");url.searchParams.delete("image");window.history.replaceState(window.history.state,"",url.pathname+url.search+url.hash);};
 useEffect(()=>{if(tool==="direct")consumeTool();},[tool]);
 const access=useStudioAccess();
 useCanvasPersistence(id);
 useEffect(()=>{
  if(!access.ready)return;
  const release=activateLiveProduct(id);useModelStore.getState().startSession(demoSession,true);usePreviewStore.setState({liveMode:true});
  if(!id){usePreviewStore.setState({nodes:[]});return release;}
  let active=true,needsInitial=new URLSearchParams(window.location.search).get("init")==="1",sync:ReturnType<typeof startWorkspaceSettings>|undefined;
  async function load(){try{
   const snapshot=await useLiveStore.getState().load(id,initialized.current);if(!active||!snapshot)return;
   if(!initialized.current){
    initialized.current=true;
    sync=startWorkspaceSettings(id,snapshot.settings,access.canWrite,message=>{if(active)setSettingsIssue({productId:id,message});},access.userId);
    const url=new URL(window.location.href);if(url.searchParams.has("init")){url.searchParams.delete("init");window.history.replaceState(window.history.state,"",url.pathname+url.search+url.hash);}
   }
   const models=useModelStore.getState();
   if(needsInitial&&access.canWrite&&availableModels(models,"agent").length&&availableModels(models,"image").length){
    needsInitial=false;if(!snapshot.agent.cards.length&&!snapshot.settings.initialInspectionAttempted)await useLiveStore.getState().act("inspect",{initial:true});
   }
  }catch(error){if(active)useLiveStore.setState({error:error instanceof Error?error.message:"加载失败"});}}
  // 上次请求完成后再计时，慢请求也有机会把结果写入画布。
  let timer:ReturnType<typeof setTimeout>|undefined;
  async function poll(){
   if(!pendingUploads.current)await load();
   if(active)timer=setTimeout(()=>void poll(),4000);
  }
  void poll();
  return()=>{active=false;sync?.stop();release();clearTimeout(timer);initialized.current=false;};
 },[id,access.ready,access.canWrite,access.userId]);
 async function startPack(){
  const draft=useLiveStore.getState();
  if(!access.canWrite||draft.busy||!hasPackPhoto(draft.files))return;
  const epoch=liveProjectEpoch();
  try{
   const productId=await draft.create(draft.packPrompt?.trim()||defaultPackPrompt,demoSession,draft.packOptions);
   if(!isLiveProduct("",epoch))return;
   useLiveStore.setState({packPrompt:null,packOptions:undefined});
   router.replace("/workspace?sku="+productId+(useLiveStore.getState().initializationReady?"&init=1":""));
  }catch{
   // 创建失败由共享状态显示，保留用户的素材和要求以便重试。
  }
 }
 // 同一项目内按添加顺序刷新画布和引用，轮询不能覆盖这次刷新。
 const upload=async(files:File[],pasted=false)=>{
  if(!access.canWrite||!files.length||useLiveStore.getState().busy)return;
  const epoch=liveProjectEpoch();
  const success=()=>{if(pasted)toast.success("已粘贴 "+files.length+" 张图片");};
  if(!id){
   try{
    useLiveStore.getState().addFiles(files);
    if(packEntry){useLiveStore.setState({error:""});success();return;}
    const productId=await useLiveStore.getState().create("为这个产品做一套图包");
    if(isLiveProduct(id,epoch))router.push("/workspace?sku="+productId+(useLiveStore.getState().initializationReady?"&init=1":""));
   }catch(e){if(isLiveProduct(id,epoch)){if(packEntry)useLiveStore.setState({error:e instanceof Error?e.message:"资料添加失败"});else notify(e);}}
   return;
  }
  pendingUploads.current++;
  setUploading(true);
  uploadQueue.current=uploadQueue.current.then(async()=>{
   if(!isLiveProduct(id,epoch))return;
   const form=new FormData();
   files.forEach(f=>form.append("files",f));
   form.append("conversation","true");
   const {results}=await studioFetch<{results:{assetId?:string;error?:string}[]}>("/api/products/"+id+"/documents",{method:"POST",body:form});
   if(!isLiveProduct(id,epoch))return;
   await useLiveStore.getState().load(id);
   if(!isLiveProduct(id,epoch))return;
   const ids=results.flatMap(r=>r.assetId?[r.assetId]:[]);
   const store=usePreviewStore.getState();
   for(const assetId of ids)store.addReference(assetId);
   if(results.some(r=>r.error)||results.length!==files.length||pasted&&ids.length!==files.length)throw Error("部分文件上传或解析失败，请检查资料列表后重试");
   if(ids.some(assetId=>!usePreviewStore.getState().nodes.some(n=>n.id===assetId)))throw Error("图片已上传，请在画布加载后核对本次引用");
   success();
  }).catch(e=>{if(isLiveProduct(id,epoch))notify(e);}).finally(()=>{
   pendingUploads.current--;
   if(!pendingUploads.current)setUploading(false);
  });
  await uploadQueue.current;
 };
 async function action(request:ActionRequest){
 const s=useLiveStore.getState().snapshot,epoch=liveProjectEpoch();if(!s||s.product.id!==id||!isLiveProduct(id,epoch))return false;
 if(!access.canWrite)throw Error("当前账号为只读，不能修改或生成图片");
 try{
 const slot=s.pack.slots.find(slot=>slot.jobs.some(j=>j.assets.some(a=>a.id===request.imageId)));
 if(request.action==="final"){if(!slot)throw Error("请选择已生成的候选图");await studioFetch("/api/products/"+id+"/pack",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"final",slotId:slot.id,assetId:request.imageId})});await live.load(id);toast.success("已设为终稿");return;}
 if(request.action==="excellent"){await live.act("excellent",{assetId:request.imageId});toast.success("请核对优秀案例卡，确认后入库");return;}
 if(request.action==="download")return;
 if(request.action==="reference"){usePreviewStore.getState().addReference(request.imageId);toast.success("已加入本次对话引用");return;}
 if(request.action==="prop"){toast.info("即将开放");return;}
 if(request.imageId.startsWith("job-")){await live.act("retry",{jobId:request.imageId.slice(4),requestKey:crypto.randomUUID()});return;}
 const intent=request.instruction??imageActionIntents[request.action];
 const selection=resolveSelection(useModelStore.getState(),demoSession);await flushWorkspaceSettings(id);if(!isLiveProduct(id,epoch))return false;
 await studioFetch("/api/studio/"+id,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"settings",data:selection})});if(!isLiveProduct(id,epoch))return false;
 let maskAssetId:string|undefined;if(request.mask){const form=new FormData();form.append("mask",request.mask,"mask.png");maskAssetId=(await studioFetch<{assetId:string}>("/api/studio/"+id,{method:"POST",body:form})).assetId;}
 const instruction=intent+(request.expansion?" 扩图尺寸及原图位置："+JSON.stringify(request.expansion):"");
 const maskHash=request.mask?Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await request.mask.arrayBuffer()))).map(n=>n.toString(16).padStart(2,"0")).join(""):"";
 const signature=JSON.stringify([id,request.imageId,request.action,instruction,maskHash,request.references,request.appearanceChange]);if(!editRequestKeys.has(signature))editRequestKeys.set(signature,crypto.randomUUID());
 if(!isLiveProduct(id,epoch))return false;
 const {quote,result}=await submitEditImmediately({assetId:request.imageId,instruction,...(request.appearanceChange?{appearanceChange:request.appearanceChange}:{}),...(request.references?{references:request.references}:{}),...(maskAssetId?{maskAssetId}:{}),...(request.expansion?{expansion:request.expansion}:{})},editRequestKeys.get(signature)!,{
  quote:selection=>studioFetch("/api/studio/"+id,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"edit_quote",data:selection})}),
  submit:body=>{if(!isLiveProduct(id,epoch))throw Error("工作台已切换，本次修改未提交");return live.act("edit",body);}
 });
 if(!isLiveProduct(id,epoch))return false;
 if(result.jobId)usePreviewStore.setState({revealJob:{productId:id,jobId:result.jobId}});
 editRequestKeys.delete(signature);if(quote.warning)toast.info(quote.warning);usePreviewStore.getState().setEditor(null);toast.success("修改已提交，新候选会加入当前图位");
 }catch(e){notify(e);throw e;}
 }
 const packDraft=packEntry?{
  files:live.files,busy:live.busy,canStart:hasPackPhoto(live.files),disabled:!access.canWrite,
  error:live.error,onStart:()=>void startPack(),
  onRemove:(index:number)=>useLiveStore.setState(draft=>({files:draft.files.filter((_,i)=>i!==index),error:""})),
 }:undefined;
 return <><Workspace key={"canvas:"+id} live packDraft={packDraft} initialTool={tool&&["edit","recolor","expand","cutout"].includes(tool)?{tool,imageId}:undefined} onToolConsumed={consumeTool} onDirectGenerate={()=>setDirectOpen(true)} chat={(onCollapse,onFocusImage)=><RealChat key={id} productId={id} uploading={uploading} packEntry={packEntry} settingsError={settingsIssue.productId===id?settingsIssue.message:""} onUpload={upload} onCollapse={onCollapse} onFocusImage={onFocusImage}/>} onUpload={upload} onAction={action}/><DirectImageDialog key={"direct:"+id} open={directOpen} productId={id||undefined} onClose={()=>setDirectOpen(false)}/></>;
}
function CategorySelect({label="换一个",disabled=false}:{label?:string;disabled?:boolean}){
 const s=useLiveStore(),[open,setOpen]=useState(false),access=useStudioAccess();return <Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild><Button disabled={disabled||!access.canWrite} variant="outline"><Shapes size="sm"/>{label}<ChevronDown size="sm"/></Button></PopoverTrigger><PopoverContent className="p-portal r4-category-picker"><Command><CommandInput placeholder="搜索品类…" aria-label="搜索产品品类"/><CommandList><CommandEmpty>没有找到品类</CommandEmpty><CommandGroup>{s.snapshot?.categories.map(c=><CommandItem key={c.id} value={c.name} onSelect={()=>{setOpen(false);void s.act("category",{categoryId:c.id}).catch(notify);}}>{c.name}</CommandItem>)}</CommandGroup></CommandList></Command></PopoverContent></Popover>;
}
const setupCards:Record<string,string>={category:"确认产品品类",shooting:"选择拍摄要求",profile:"核对产品档案",pack:"确认套图方案",questions:"回答搭档的问题",mask_request:"选择要修改的区域"};
type NextStep={title:string;button?:string;action?:()=>void;status?:boolean;view?:"card"|"canvas"};
function RealChat({productId,uploading,settingsError,onUpload,onCollapse,onFocusImage,packEntry}:{productId:string;uploading:boolean;settingsError:string;onUpload:(files:File[],pasted?:boolean)=>Promise<void>;onCollapse:()=>void;onFocusImage:(id:string)=>void;packEntry:boolean}){
 const router=useRouter(),live=useLiveStore(),snapshot=live.snapshot?.product.id===productId?live.snapshot:null,[chatText,setChatText]=useState(""),[stream,setStream]=useState(""),[sending,setSending]=useState(false),body=useRef<HTMLDivElement>(null);
 const text=packEntry?live.packPrompt??defaultPackPrompt:chatText;
 const setText=useCallback((value:string|((previous:string)=>string))=>{
  if(!packEntry){setChatText(value);return;}
  useLiveStore.setState(draft=>({packPrompt:typeof value==="string"?value:value(draft.packPrompt??defaultPackPrompt)}));
 },[packEntry]);
 useEffect(()=>{const receive=(e:Event)=>{const brief=(e as CustomEvent<string>).detail;setText(old=>[old,brief].filter(Boolean).join("\n"));};window.addEventListener("studio-suite",receive);return ()=>window.removeEventListener("studio-suite",receive);},[setText]);
 const nodes=usePreviewStore(s=>s.nodes),selected=usePreviewStore(s=>s.selected),pinned=usePreviewStore(s=>s.references),[events,setEvents]=useState<AgentEvent[]>([]),requestRef=useRef<{signature:string;id:string}|null>(null);
 const [templateId,setTemplateId]=useState(()=>typeof window!=="undefined"?new URLSearchParams(window.location.search).get("template")??undefined:undefined);
 const [savedOpen,setSavedOpen]=useState(!!templateId),access=useStudioAccess(),readOnly=!access.canWrite;
 const composer=useRef<HTMLTextAreaElement>(null),chatRequest=usePreviewStore(s=>s.chatRequest);
 useEffect(()=>{if(chatRequest)composer.current?.focus();},[chatRequest]);
 const references=[...new Set([...selected,...pinned])].map(id=>nodes.find(n=>n.id===id)).filter((n):n is NonNullable<typeof n>=>!!n&&n.type==="picture"&&n.data.image.startsWith("/api/assets/"));
 const planId=snapshot?.pack.confirmedPlanId;
 const slotsForPlan=snapshot?.pack.slots.filter(slot=>!planId||slot.confirmationCardId===planId)??[];
 const currentCount=currentGenerationSlot(slotsForPlan)?.candidateCount??0;
 const batchCount=slotsForPlan.filter(s=>s.method==="ai_scene"&&s.goal.trim()).reduce((n,s)=>n+s.candidateCount,0);
 const tooManyReferences=references.length>6,canvasReady=useCanvasSession(s=>s.hydrated&&s.dataReady);
 const selection=resolveSelection(useModelStore(),demoSession);
 const planOptions=packEntry?{
  count:live.packOptions?.count??0,ratio:live.packOptions?.ratio??"auto",
  onCount:(count:number)=>useLiveStore.setState({packOptions:{...live.packOptions,count:count||undefined}}),
  onRatio:(ratio:string)=>useLiveStore.setState({packOptions:{...live.packOptions,ratio:ratio==="auto"?undefined:ratio}}),
 }:{};

 const sendDisabled=readOnly||!selection.agentId||!selection.imageId||!!productId&&!snapshot||(!packEntry&&!text.trim())||live.busy||sending||uploading||tooManyReferences||!!snapshot?.agent.session.running||!!snapshot&&!canvasReady;
 const drop=useDropzone({noClick:true,noKeyboard:true,disabled:readOnly||live.busy||sending,onDropAccepted:files=>void onUpload(files)});
 const conversationLength=snapshot?.agent.messages.filter(message=>message.role!=="tool").length;
 useEffect(()=>{body.current?.scrollTo({top:body.current.scrollHeight,behavior:"smooth"});},[conversationLength,snapshot?.agent.cards.length,stream]);
 async function act(action:string,data?:Record<string,unknown>){if(readOnly)return;try{await live.act(action,data);}catch(e){notify(e);}}
 async function send(){
 if(sendDisabled)return;
 if(packEntry){onCollapse();return;}
 const creationEpoch=liveProjectEpoch();if(!snapshot){try{const id=await live.create(text);if(isLiveProduct(productId,creationEpoch))router.push("/workspace?sku="+id+(useLiveStore.getState().initializationReady?"&init=1":""));}catch(e){notify(e);}return;}
 const epoch=liveProjectEpoch();setSending(true);setEvents([]);let done=false,failed=false;
 try{
  await useCanvasSession.getState().flush();
  await flushWorkspaceSettings(snapshot.product.id);if(!isLiveProduct(snapshot.product.id,epoch))return;
  const signature=JSON.stringify([text,selected,references.map(n=>n.id)]);
  if(requestRef.current?.signature!==signature)requestRef.current={signature,id:crypto.randomUUID()};
  const response=await fetch("/api/products/"+snapshot.product.id+"/agent",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text,requestKey:requestRef.current.id,canvas:{selectedIds:selected.slice(0,20),referenceAssetIds:references.map(n=>n.id)}})});
  if(!response.ok)throw Error((await response.json()).error);
  await consumeAgentStream(response.body!,event=>{if(event.type==="delta")setStream(s=>s+(event.text??""));if(event.type==="tool")setEvents(old=>[...old.filter(e=>e.callId!==event.callId),event]);if(event.type==="error"){failed=true;notify(Error(event.text));}if(event.type==="done"){done=true;requestRef.current=null;if(!failed)setText(current=>current===text?"":current);}});
  if(!done&&!failed)notify(Error("连接已中断，已执行记录保留，请先刷新进度；重复消息不会重新收费提交"));
 }catch(e){notify(e);}finally{await live.load(snapshot.product.id).catch(notify);setSending(false);setStream("");}
 }

 const pending=snapshot?.agent.cards.filter(c=>c.status==="pending"&&c.kind!=="cost")??[],total=snapshot?(snapshot.agent.costs.llmUsd+snapshot.agent.costs.imagesUsd+snapshot.agent.costs.searchUsd):0;
 const setup=pending.find(c=>setupCards[c.kind]);
 const jobs=snapshot?.pack.slots.flatMap(slot=>slot.jobs).filter(job=>!job.retriedById)??[];
 const workingJobs=jobs.filter(job=>job.status==="pending"||job.status==="running");
 const latestOutput=jobs.filter(job=>job.status==="success"&&job.assets.length).sort((a,b)=>String(b.createdAt??"").localeCompare(String(a.createdAt??"")))[0];
 const failed=jobs.find(job=>job.status==="failed");
 const confirmed=snapshot?.agent.session.confirmedPack??false;
 const initialPackReady=confirmed&&!slotsForPlan.some(slot=>slot.method==="ai_scene"&&slot.jobs.some(job=>
  job.status==="success"&&job.assets.length&&(!planId||(job.input.visualPlan as {confirmationCardId?:string}|undefined)?.confirmationCardId===planId)));
 const generatingPack=workingJobs.some(job=>job.input.generationMode!=="direct");
 const hasProductImages=!!snapshot?.product.assets.length||!!snapshot?.agent.documents.some(doc=>doc.type==="image"&&doc.assetId);
 const busy=live.busy||sending||!!snapshot?.agent.session.running;
 const jump=(id:string)=>{
  const target=document.getElementById(id);
  setPanel(null);
  const review=target?.querySelector<HTMLDetailsElement>(".ws-review");
  if(review)review.open=true;
  target?.scrollIntoView({block:"start"});
  target?.focus({preventScroll:true});
 };
 let next:NextStep|undefined;
 if(snapshot){
  if(busy)next={title:sending||snapshot.agent.session.running?"搭档正在处理…":"正在处理…",status:true};
  else if(setup)next={title:setupCards[setup.kind],button:"查看并继续",view:"card",action:()=>jump("workspace-card-"+setup.id)};
  else if(live.generationChoiceRequired)next={title:"选择本次生成范围",button:"查看选项",view:"card",action:()=>jump("workspace-generation-choice")};
  else if(workingJobs.length)next={title:workingJobs.length+" 张图片正在处理",status:true};
  else if(initialPackReady&&batchCount>0&&!generatingPack&&!failed)next={title:snapshot.agent.session.mode==="manual"?"选择整套或单个图位":batchCount+" 张候选图待生成",button:"生成候选",action:()=>void act("generate")};
  else if(snapshot.agent.session.confirmedProfileId&&!confirmed)next={title:"按实拍和卖点安排画面",button:"规划图包",action:()=>void act("plan")};
  else if(snapshot.settings.categoryConfirmed&&!snapshot.agent.session.confirmedProfileId)next={title:"核对产品结构、材质和颜色",button:"核对产品档案",action:()=>void act("profile")};
  else if(latestOutput)next={title:failed?"已部分完成":"图片已就绪",button:"去画布选图",view:"canvas",action:()=>onFocusImage(latestOutput.assets[0].id)};
  else if(failed)next={title:"生成未完成",button:"查看失败任务",view:"canvas",action:()=>onFocusImage("job-"+failed.id)};
  else if(!snapshot.agent.cards.length)next=hasProductImages
   ?{title:"从产品实拍开始",button:"识别实拍与产品资料",action:()=>void act("inspect")}
   :{title:"先放入产品实拍",button:"添加产品实拍",action:drop.open};
 }
 const [panel,setPanel]=useState<"progress"|"advanced"|null>(null);
 const progressOpen=panel==="progress",advanced=panel==="advanced";
 const submittedJobs=jobs.filter(j=>j.provider!=="local");
 const doneCount=submittedJobs.filter(j=>j.status==="success").length;
 const failedCount=submittedJobs.filter(j=>j.status==="failed").length;
 const hasProgress=!!snapshot&&(!!next||!!submittedJobs.length||!!snapshot.agent.tools.length||!!snapshot.searches.length||!!total);
 const stepTitle=next?.title??"创作记录";
 const showCounts=workingJobs.length>0&&!busy&&submittedJobs.length>0;
 return <aside className="p-chat l-chat">
 {savedOpen&&<SavedReferences initialId={templateId} onClose={()=>{setSavedOpen(false);setTemplateId(undefined);}}/>}
 <div className="p-chat-header">
  <div className="p-chat-heading"><span className="p-agent-avatar"><MessageCircle size="md"/></span><h2>{packEntry?"套图要求":"创作搭档"}</h2></div>
  <TipButton label="收起对话" onClick={onCollapse}><PanelLeftClose size="md"/></TipButton>
 </div>
 {snapshot&&hasProgress&&<>
  <section className="ws-next-step" aria-label="当前步骤">
   <button type="button" className="ws-disclosure ws-progress-toggle" title={progressOpen?"收起创作进度":"展开创作进度"} aria-expanded={progressOpen} aria-controls="ws-progress-panel" onClick={()=>setPanel(progressOpen?null:"progress")}>
    {next?.status&&<LoaderCircle size="sm" className="animate-spin"/>}
    <span role="status">{stepTitle}{showCounts&&<small> · 已完成 {doneCount}/{submittedJobs.length}</small>}{failedCount>0&&<small className="ws-failures"> · {failedCount} 张失败</small>}</span>
    <ChevronDown size="sm"/><span className="sr-only">创作进度</span>
   </button>
   {next?.button&&<Button variant="ghost" size="sm" disabled={(!next.view&&readOnly)||(next.view==="canvas"&&!canvasReady)} onClick={next.action}>{next.button}</Button>}
  </section>
  <div className="ws-progress-panel" id="ws-progress-panel" hidden={!progressOpen}>
   {progressOpen&&<WorkspaceProgress snapshot={snapshot} events={events}/>}
   {snapshot.settings.categoryConfirmed&&<ShootingNotice/>}
   {snapshot.searches.map(s=><details key={s.id} className="p-subtle"><summary>查了 {s.resultCount} 个网页</summary>{(s.sources as {url:string;title:string}[]).map(r=><a key={r.url} href={r.url} target="_blank" rel="noopener noreferrer">{r.title}</a>)}</details>)}
   <div className="p-chat-session-cost">本次创作 <span>$ {total.toFixed(2)}{snapshot.agent.costs.estimated?" · 估":""}</span></div>
  </div>
 </>}
 <div className="p-chat-body" ref={body}>
 {packEntry&&<div className="l-shooting-card ws-pack-guide"><h3>如何开始做套图</h3>{(live.packOptions?.count||live.packOptions?.ratio)&&<p>本次要求 · {[live.packOptions.count&&live.packOptions.count+" 张",live.packOptions.ratio].filter(Boolean).join(" · ")}（可在精细操作中调整）</p>}<p>1. 在下方补充风格、目标平台或重点卖点（已预填默认要求，可直接修改）。</p><p>2. 在右侧画布添加 1–3 张产品实拍（支持拖拽或 Ctrl+V 粘贴），点击「开始做套图」。</p><p>3. 搭档会先识别产品并出套图方案，确认后再生成整套图片。</p></div>}
 {!snapshot&&!packEntry&&<div className="w-task-entries">{taskCatalog.filter(t=>SHOW_UNCONNECTED_FEATURES||["pack","edit"].includes(t.id)).map(t=><button key={t.id} className="w-task-entry" disabled={readOnly||!!productId||live.busy} onClick={()=>{if(["variants","translate","check"].includes(t.id)){toast.info("即将开放");return;}setText(t.id==="pack"?"为产品做一套图包":"帮我修改一张图片");drop.open();}}><IconBadge concept={t.concept}/><span><strong>{t.title}</strong><small>{["variants","translate","check"].includes(t.id)?"即将开放":t.description}</small></span></button>)}</div>}
 {snapshot?.agent.messages.filter(m=>m.role!=="tool"&&typeof (m.content as {text?:string}).text==="string").map(m=>{const text=workspaceMessageText(m.role,String((m.content as {text?:string}).text??""));if(!text||m.role==="system"&&/[{}]|美工确认|美工在看板/.test(text))return null;return <div key={m.id} className={m.role==="user"?"p-chat-bubble":"p-agent-message"}><p>{text.replace(/KIE|ZenMux/gi,"模型服务")}</p>{Array.isArray((m.content as {referenceAssetIds?:string[]}).referenceAssetIds)&&<div className="t11-message-references" aria-label="这条消息引用的图片">{((m.content as {referenceAssetIds:string[]}).referenceAssetIds).map(id=><img key={id} src={"/api/assets/"+id} alt="历史引用图片"/>)}</div>}</div>;})}
 {pending.map(card=><div key={card.id} id={"workspace-card-"+card.id} tabIndex={-1}><ReviewCard card={card}><RealCard card={card} act={act} readOnly={readOnly}/></ReviewCard></div>)}
 {live.generationChoiceRequired&&<div id="workspace-generation-choice" tabIndex={-1} className="l-shooting-card ws-generation-choices"><p>当前是逐张模式</p><div className="ws-generation-action"><Button className="ws-generate-button" disabled={live.busy||readOnly} onClick={()=>void act("generate",{scope:"batch"})}><WandSparkles size="sm"/>切回整套</Button><div className="ws-generation-meta"><span>{batchCount} 张候选</span></div></div><div className="ws-generation-action"><Button className="ws-generate-button" variant="outline" disabled={live.busy||readOnly||currentCount===0} onClick={()=>void act("generate",{scope:"current"})}>只生成当前图位</Button><div className="ws-generation-meta"><span>{currentCount} 张候选</span></div></div></div>}
 {stream&&<div className="p-agent-message"><p>{stream}</p></div>}{!snapshot&&(live.busy||sending)&&<div className="p-subtle" role="status">正在处理，请稍候…</div>}{live.error&&<div role="alert" className="l-shooting-card ws-chat-error"><strong>处理遇到中断</strong><p>{live.error.replace(/KIE|ZenMux/gi,"模型服务")}</p><div className="ws-chat-error-actions"><Button size="sm" variant="outline" onClick={()=>{if(snapshot)void live.load(snapshot.product.id).catch(notify);}}>刷新进度</Button></div></div>}
 </div><div {...drop.getRootProps()} aria-disabled={undefined} className="p-chat-input" data-advanced={advanced} onPaste={e=>{const files=clipboardImageFiles(e.clipboardData);if(files.length){e.preventDefault();if(!readOnly&&!live.busy&&!sending)void onUpload(files,true);}}}>{uploading&&<p className="p-subtle" role="status">正在上传资料，完成后即可发送</p>}{readOnly&&<p className="p-subtle">只读浏览 · 可以查看图片与历史记录</p>}{settingsError&&<div role="alert"><p>{settingsError}</p><Button size="sm" variant="ghost" onClick={()=>void flushWorkspaceSettings(productId).catch(notify)}>重试保存设置</Button></div>}<button type="button" className="ws-disclosure ws-advanced-toggle" aria-controls="ws-advanced-panel" aria-expanded={advanced} onClick={()=>setPanel(advanced?null:"advanced")}><SlidersHorizontal size="sm"/>精细操作<ChevronDown size="sm"/></button>
 <div id="ws-advanced-panel" hidden={!advanced}>
 <div className="ws-task-shortcuts"><Button size="sm" variant="ghost" disabled={live.busy||sending||readOnly} onClick={()=>{setText(t=>[t,"请把我提供的参考分别适配成本产品场景，借鉴场景、道具、摆放和氛围；产品以实拍为准。"].filter(Boolean).join("\n"));setPanel(null);composer.current?.focus();}}>按参考图想场景</Button><Button size="sm" variant="ghost" disabled={live.busy||sending||readOnly} onClick={()=>{setText(t=>[t,"请根据本产品实拍与卖点想几个可落地的场景。分别说清空间、道具放在哪里、机位和光线。先给建议，等我选定后再生成图片。"].filter(Boolean).join("\n"));setPanel(null);composer.current?.focus();}}>请搭档想场景</Button><Button size="sm" variant="ghost" disabled={!snapshot||!canvasReady} onClick={()=>{setPanel(null);setSavedOpen(true);}}>模板库</Button></div>
 {confirmed&&!live.generationChoiceRequired&&!generatingPack&&batchCount>0&&next?.button!=="生成候选"&&<Button size="sm" variant="outline" disabled={busy||readOnly} onClick={()=>{setPanel(null);void act("generate");}}><WandSparkles size="sm"/>再生成候选 · {batchCount} 张</Button>}
 <VersionHistory/>
 </div>{references.length>0&&<div className="t11-references" aria-label="本次引用图片"><span>本次引用 {references.length} 张</span>{references.map(n=><button key={n.id} type="button" className="t11-reference" aria-label={"取消引用 "+n.data.label} title={(selected.includes(n.id)?"当前选中，随本次消息发送":"已固定引用，取消后不再发送")+" · "+n.data.slot+" · "+n.data.label} onClick={()=>{const store=usePreviewStore.getState();usePreviewStore.setState({references:store.references.filter(id=>id!==n.id)});store.select(store.selected.filter(id=>id!==n.id));}}><img src={n.data.image} alt={n.data.label}/><span>{selected.includes(n.id)?"选中 · ":"引用 · "}{n.data.label}</span><span aria-hidden="true">×</span></button>)}</div>}{tooManyReferences&&<p role="alert">一次最多引用6张图片，请减少选择。</p>}<input {...drop.getInputProps()} disabled={readOnly||live.busy||sending} aria-label="工作台上传实拍"/><Textarea disabled={readOnly} ref={composer} className="shadow-none focus-visible:ring-0 focus-visible:outline-none border-0" rows={3} aria-label="工作台创作要求" placeholder={references.length?"告诉搭档想改哪里、保留什么…（Enter 发送，Ctrl+V 可粘贴图片）":"直接说想要的效果，细节交给搭档…（Enter 发送，Ctrl+V 可粘贴图片）"} value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send();}}}/><ComposerToolbar scope={demoSession} count={1} {...planOptions} onAdd={drop.open} onSend={()=>void send()} sendLabel={packEntry?"去画布":undefined} disabled={sendDisabled} showPrices={false} readOnly={readOnly} settingsDisabled={live.busy||sending}/></div></aside>;
}
type Card=NonNullable<ReturnType<typeof useLiveStore.getState>["snapshot"]>["agent"]["cards"][number];
function ReviewCard({card,children}:{card:Card;children:React.ReactNode}){
 const data=card.data as {profile?:Profile;visualPlan?:VisualPlan};
 const profile=data.profile,plan=data.visualPlan;
 if(!profile&&!plan&&card.kind!=="library_case")return children;
 const conflicts=profile&&Object.values(profile).some(f=>f.conflicts.length);
 const title=profile?"核对产品档案":plan?"查看套图方案 · "+plan.slots.length+" 个图位":"查看入库内容";
 const summary=profile?[profile.category.value,profile.colorsAndTextures.value,profile.dimensions.value].filter(Boolean).join(" · "):plan?.slots.map(slot=>slot.name).join("、");
 return <details className="ws-review">
  <summary><strong>{title}</strong><ChevronDown size="sm"/>{summary&&<span>{summary}</span>}
   {conflicts&&<span className="ws-failures">产品资料有冲突，请展开核实</span>}
  </summary>
  {children}
 </details>;
}

function RealCard({card,act,readOnly}:{card:Card;readOnly:boolean;act:(action:string,data?:Record<string,unknown>)=>Promise<void>}){
 const live=useLiveStore(),s=live.snapshot!,d=card.data as Record<string,unknown>,busy=live.busy||readOnly;
 if(card.kind==="category")return <div className="r4-category-confirm l-shooting-card"><span className="l-card-eyebrow"><IconBadge concept="product"/>确认产品</span><h3>{d.name?"看起来是"+String(d.name)+"，对吗？":"还没看出产品品类，可以确认一下吗？"}</h3><div>{!!d.categoryId&&<Button disabled={busy} onClick={()=>void act("category",{categoryId:d.categoryId})}>是</Button>}<CategorySelect disabled={busy}/></div></div>;
 if(card.kind==="shooting")return <div className="r4-shooting-choice l-shooting-card"><h3>这个品类默认采用严格拍摄标准。</h3><p>按清单核对资料，还是这次先快速开始？</p><Button disabled={busy} onClick={()=>void act("shooting",{mode:"strict"})}>按严格来</Button><Button variant="outline" disabled={busy} onClick={()=>void act("shooting",{mode:"quick"})}>这次先快速</Button></div>;
 if(card.kind==="profile")return <ProfileForm busy={busy} profile={d.profile as Profile} onSave={profile=>act("approve",{cardId:card.id,changes:{profile}})}/>;
 if(card.kind==="pack"&&d.visualPlan)return <VisualPlanCard cardId={card.id} initial={d.visualPlan as VisualPlan} availableImages={conversationImages(s.settings)} busy={busy} act={act}/>;
 if(card.kind==="pack")return <div className="l-shooting-card"><h3>图包方案</h3><p>{String(d.reason??"")}</p>{(d.slots as {name:string;candidateCount:number}[]).map((slot,i)=><p key={i}>{i+1}. {slot.name} · {slot.candidateCount} 张候选</p>)}<Button disabled={busy} onClick={()=>void act("approve",{cardId:card.id})}>确认图包方案</Button></div>;
 if(card.kind==="cost")return null;
 if(card.kind==="questions")return <QuestionsCard questions={d.questions as UserQuestion[]} busy={busy} onSubmit={answers=>void act("approve",{cardId:card.id,changes:{answers}})}/>;
 if(card.kind==="library_case")return <div className="l-shooting-card"><h3>确认沉淀优秀案例</h3><p>{String(d.note)}</p><pre className="whitespace-pre-wrap text-xs">{JSON.stringify(d.entries,null,2)}</pre><Button disabled={busy} onClick={()=>void act("approve",{cardId:card.id})}>确认入库</Button></div>;
 if(card.kind==="mask_request")return <div className="l-shooting-card"><h3>请在画布选择修改区域</h3><p>{String(d.instruction)}</p><Button disabled={busy} onClick={()=>{usePreviewStore.getState().select([String(d.assetId)]);usePreviewStore.getState().setEditor({id:String(d.assetId),action:"paint",instruction:String(d.instruction),references:d.references as SlotReference[]|undefined});}}>框选或涂抹</Button></div>;
 if(card.kind==="final")return <div className="l-shooting-card"><h3>设为这个图位的终稿？</h3><Button disabled={busy} onClick={()=>void act("approve",{cardId:card.id})}><Check size="sm"/>确认终稿</Button></div>;
 return <div className="p-subtle">待确认：{s.product.name}</div>;
}
function ShootingNotice(){
 const access=useStudioAccess(),live=useLiveStore(),s=live.snapshot!,category=s.categories.find(c=>c.id===s.settings.categoryId),angles=Object.values(s.settings.photoAngles??{}),missing=category?.strictChecklist.filter(r=>r.required&&!angles.includes(r.angle))??[];
 if(s.product.assets.length===1)return <p className="p-subtle">只有1张实拍，产品还原度可能不稳定</p>;
 if(s.settings.shootingMode!=="strict")return <p className="p-subtle">{category?.quickHint}</p>;
 return <div className="l-shooting-card"><h3>拍摄资料 {category?category.strictChecklist.filter(r=>r.required).length-missing.length:0}/{category?.strictChecklist.filter(r=>r.required).length??0}</h3><p>{missing.length?"缺："+missing.map(r=>shotLabels[r.angle]).join("、"):"所需角度已齐全"}</p>{missing.length>0&&!s.settings.strictSkipped&&<Button variant="outline" disabled={!access.canWrite||live.busy} onClick={()=>void live.act("shooting",{mode:"strict",skip:true}).catch(notify)}>先跳过</Button>}</div>;
}
export function RealProductCard({open,onOpenChange}:{open:boolean;onOpenChange:(v:boolean)=>void}){
 const access=useStudioAccess(),live=useLiveStore(),s=live.snapshot;
 return <Sheet open={open} onOpenChange={onOpenChange}><SheetContent className="p-portal p-product-sheet"><SheetHeader className="p-product-header"><SheetTitle>{s?.product.name??"产品卡 · 未建档"}</SheetTitle><SheetDescription>{s?"实拍和已确认特征会用于每次生成与修改":"上传产品实拍后开始建档"}</SheetDescription>{s&&<div className="t10-product-heading"><Button variant="outline" asChild><Link href={"/products/"+s.product.id}>产品资料</Link></Button><CategorySelect label={s.product.category}/><span>{s.settings.shootingMode==="strict"?"严格":"快速"}</span>{s.settings.shootingMode!=="strict"&&<Button variant="ghost" disabled={!access.canWrite||live.busy} onClick={()=>void live.act("shooting",{mode:"strict"}).catch(notify)}>升级为严格</Button>}</div>}</SheetHeader><div className="p-product-content">{s&&<><p>理解度 {s.agent.understanding.percent}% · {s.product.assets.length} 张实拍</p><div className="p-assets-grid">{s.product.assets.map(p=><img key={p.id} src={"/api/assets/"+p.id} alt={"产品实拍 · "+(shotLabels[s.settings.photoAngles?.[p.id] as ShotAngle]??"角度待确认")}/>)}</div><ShootingNotice/><ProfileForm busy={live.busy||!access.canWrite} key={s.agent.session.draftRevision} profile={s.agent.profile} onSave={async profile=>{await live.act("profile");const card=useLiveStore.getState().snapshot?.agent.cards.find(c=>c.kind==="profile"&&c.status==="pending");if(card)await live.act("approve",{cardId:card.id,changes:{profile}});}}/></>}</div></SheetContent></Sheet>;
}
export function RealSkuGallery(){
 const [rows,setRows]=useState<GalleryProduct[]>([]),[error,setError]=useState(""),[query,setQuery]=useState(""),[filter,setFilter]=useState<"all"|"active"|"final">("all"),[sort,setSort]=useState<"recent"|"name">("recent"),[now]=useState(()=>Date.now());
 useEffect(()=>{studioFetch<typeof rows>("/api/studio").then(setRows).catch(e=>setError(e.message));},[]);
 const formatTime=(iso?:string)=>{if(!iso)return "";const d=new Date(iso);if(Number.isNaN(d.getTime()))return "";const diff=now-d.getTime();if(diff<60*60*1000)return Math.max(1,Math.floor(diff/60000))+" 分钟前";if(diff<24*60*60*1000)return Math.floor(diff/3600000)+" 小时前";return (d.getMonth()+1)+"/"+d.getDate();};
 const normalized=query.trim().toLowerCase();
 const visible=rows.filter(s=>{
  const slots=s.imagePacks?.[0]?.slots??[],finals=slots.filter(v=>v.finalAssetId).length;
  if(filter==="final"&&!(slots.length>0&&finals===slots.length))return false;
  if(filter==="active"&&slots.length>0&&finals===slots.length)return false;
  if(!normalized)return true;
  return `${s.name} ${s.sku} ${s.category}`.toLowerCase().includes(normalized);
 }).sort((a,b)=>sort==="name"?a.name.localeCompare(b.name,"zh-CN"):String(b.updatedAt??"").localeCompare(String(a.updatedAt??"")));
 return <main className="p-gallery"><div className="p-gallery-header"><h1>全部 SKU</h1><Button asChild><Link href="/">新建创作</Link></Button></div>
 <div className="p-gallery-toolbar"><div className="p-filter-group" role="group" aria-label="项目状态筛选">{([["all","全部"],["active","进行中"],["final","已定稿"]] as const).map(([key,label])=><Button key={key} variant="ghost" className={filter===key?"active":""} onClick={()=>setFilter(key)}>{label}</Button>)}</div><div className="p-gallery-tools"><input className="p-sku-search" aria-label="搜索 SKU" placeholder="搜索名称、SKU 或品类…" value={query} onChange={e=>setQuery(e.target.value)}/><select className="p-sku-sort" aria-label="SKU 排序" value={sort} onChange={e=>setSort(e.target.value as "recent"|"name")}><option value="recent">最近更新</option><option value="name">名称排序</option></select></div></div>
 {error&&<p role="alert">{error}</p>}<div className="p-sku-grid">{visible.map(s=>{const slots=s.imagePacks?.[0]?.slots??[],finals=slots.filter(v=>v.finalAssetId).length,isDirect=s.sku.startsWith("DIRECT-"),statusText=slots.length?finals===slots.length?`已定稿 ${finals}/${slots.length}`:`定稿 ${finals}/${slots.length}`:isDirect?"独立工具":"待策划",time=formatTime(s.updatedAt);return <article className="p-sku-card" key={s.id}><GalleryCover product={s} status={statusText} done={slots.length>0&&finals===slots.length}/><div className="p-sku-card-heading"><strong title={s.name}>{s.name}</strong>{s.canDelete&&<SkuDeleteButton product={s} onDeleted={()=>setRows(current=>current.filter(row=>row.id!==s.id))} onRestored={async()=>{setRows(await studioFetch<GalleryProduct[]>("/api/studio"));}}/>}</div><p>{isDirect?"独立工具创作":s.sku} · {s.category}{time?" · "+time:""}</p></article>;})}</div>{!visible.length&&!error&&<p className="p-muted">{rows.length?"没有匹配的项目，试试切换筛选或搜索词。":"还没有项目，点击右上角「新建创作」开始。"}</p>}</main>;
}
type GalleryProduct={id:string;coverId?:string;name:string;sku:string;category:string;updatedAt?:string;canDelete?:boolean;assets:{id:string}[];imagePacks?:{slots:{slotType?:string;finalAssetId:string|null}[]}[]};
function GalleryCover({product,status,done}:{product:GalleryProduct;status?:string;done?:boolean}){
 const [white,setWhite]=useState(false),slots=product.imagePacks?.[0]?.slots??[];
 // 优先使用美工已选的主图，不从细节拼贴猜测或裁剪产品；没有已选主图时使用已定稿图或首张实拍。
 const main=slots.find(s=>s.slotType==="main"),id=product.coverId??main?.finalAssetId??slots.find(s=>s.finalAssetId)?.finalAssetId??product.assets?.[0]?.id;
 return <Link className={"p-sku-cover"+(white?" is-white":"")} href={"/workspace?sku="+product.id}>{id?<img src={"/api/assets/"+id} alt={product.name} onLoad={e=>{try{const canvas=document.createElement("canvas");canvas.width=canvas.height=16;const ctx=canvas.getContext("2d")!;ctx.drawImage(e.currentTarget,0,0,16,16);const p=ctx.getImageData(0,0,16,16).data;let light=0,total=0;for(let y=0;y<16;y++)for(let x=0;x<16;x++){if(!((x<2||x>=14)&&(y<2||y>=14)))continue;const i=(y*16+x)*4;total++;if(p[i+3]<20||p[i]>240&&p[i+1]>240&&p[i+2]>240)light++;}setWhite(light/total>.9);}catch{setWhite(false);}}}/>:<Upload size="md"/>}{status&&<span className="p-corner-label"><i className={`p-dot ${done?"p-dot-success":"p-dot-warning"}`}/>{status}</span>}</Link>;
}
