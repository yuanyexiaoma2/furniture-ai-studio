/* eslint-disable @next/next/no-img-element -- 使用预生成缩略图及本地 Blob，避免图片接口请求。 */
"use client";
import {QuickImageEdit,emptyEditDraft,type EditDraft} from "./quick-image-edit";
import {SaveReferenceDialog} from "./saved-references";
import {ImageReferenceInfo} from "./image-reference-info";
import {imageCostLabel} from "@/lib/interaction-rules";
import {SHOW_UNCONNECTED_FEATURES} from "@/lib/ui-features";
import {createContext,useContext,memo,useCallback,useEffect,useRef,useState,useSyncExternalStore} from "react";
import dynamic from "next/dynamic";
import {useTheme} from "next-themes";
import {ReactFlow,ReactFlowProvider,Background,BackgroundVariant,MiniMap,Panel,NodeToolbar,Position,SelectionMode,useReactFlow,useViewport,useStore,useNodesInitialized,type NodeProps} from "@xyflow/react";
import {useStudioAccess} from "./studio-access";
import {useDropzone} from "react-dropzone";
import {AnimatePresence,motion} from "motion/react";
import {Bookmark,Brush,Check,WandSparkles,Columns2,Download,Eraser,Expand,Hand,History,ImagePlus,Layers,MoreHorizontal,MousePointer2,PanelLeftOpen,ScanLine,StickyNote,Trash2,Undo2,Redo2,ChevronDown} from "@/components/icons/concept-icons";
import {Images,MessageCircle,LayoutGrid,Focus,EyeOff,CanvasMap} from "@/components/icons/concept-icons";
import {toast} from "sonner";
import {Button} from "./ui/button";
import {Textarea} from "./ui/textarea";
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from "./ui/dialog";
import {TipButton,source,downloadImages} from "./app";
import {usePreviewStore,type StudioNode} from "./store";
import {WorkflowChat,launchWorkflow} from "./batch/workflow";
import {useWorkflowStore} from "./batch/workflow-store";
import {CanvasEmpty,type PackCanvasDraft} from "./canvas-empty";
import {CircleHelp,ZoomIn,ZoomOut,Maximize} from "@/components/icons/concept-icons";
import {readMockFiles} from "./library/library-store";
import {syncFrames} from "./batch/actions";
import {LibraryChat} from "./library/workflow";
import {PropCapture} from "./library/capture";
import {originalPhotoReferences,useLibraryStore} from "./library/library-store";
import {Popover,PopoverContent,PopoverTrigger} from "./ui/popover";
import type {ActionRequest,ImageAction,OnImageAction,MaskExportHandle} from "./contracts";
const MaskEditor=dynamic(()=>import('./mask-editor'),{ssr:false});
const ExpandEditor=dynamic(()=>import('./expand-editor'),{ssr:false});
import {useCanvasSession} from "./canvas-session";
import {CanvasSaveStatus} from "./canvas-save-status";
import {useCanvasHistory} from "./use-canvas-history";
import {imageToolbarPlacement,resolutionIsPending} from "./canvas-layout-history";
import {CanvasHistory} from "./workspace-progress";
import {ImagePreview,type PreviewImage} from "./image-preview";
import {clipboardImageFiles} from "./clipboard-images";
const PreviewContext=createContext<(image:PreviewImage)=>void>(()=>{});
const ActionContext=createContext<OnImageAction|undefined>(undefined);
// 保持初始适应参数稳定，避免编辑时覆盖 React Flow 正在执行的局部放大。
const compactQuery="(max-width: 760px)";
const subscribeCompact=(listener:()=>void)=>{const query=window.matchMedia(compactQuery);query.addEventListener("change",listener);return()=>query.removeEventListener("change",listener);};
const initialFitOptions={padding:"80px" as const};
const canvasBoundsSnapshot=()=>{const r=document.getElementById("workspace-canvas")?.getBoundingClientRect();return JSON.stringify({left:r?.left??640,top:r?.top??62,width:r?.width??800});};
const subscribeCanvasBounds=(listener:()=>void)=>{const element=document.getElementById("workspace-canvas"),observer=new ResizeObserver(listener);if(element)observer.observe(element);window.addEventListener("resize",listener);return()=>{observer.disconnect();window.removeEventListener("resize",listener);};};
const serverCanvasBounds=()=>'{"left":640,"top":62,"width":800}';

const FrameNode=memo(function FrameNode({id,data,width=540}:NodeProps<StudioNode>){const {zoom}=useViewport();const finalCount=usePreviewStore(state=>state.nodes.filter(n=>n.parentId===id&&n.type==="picture"&&n.data.final).length);return <div data-overview={width*zoom<220} className={`p-frame ${data.effect==='empty'?'p-frame-empty':''}`}><div className="p-frame-title" style={{transform:`scale(${1/zoom})`,transformOrigin:"left bottom",width:`${zoom*100}%`}}><span style={width*zoom<220?{maxWidth:Math.max(40,width*zoom-24),overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}:undefined}>{data.label}</span><i className={`p-dot ${data.loading?'p-dot-busy':data.effect==='empty'?'':data.final?'p-dot-success':'p-dot-warning'}`}/><span>{data.effect==='empty'?'':(id==="reference-frame"?(data.candidateCount??0)+" 张资料":finalCount?finalCount+" 张终稿":(data.candidateCount??0)+" 张候选")}</span></div>{data.effect==='empty'&&<p style={{fontSize:14/zoom}}>{data.loading?'正在准备候选…':'确认方案后生成'}</p>}</div>;});
const PictureNode=memo(function PictureNode({id,data,selected,width=240,height=220}:NodeProps<StudioNode>){
 const selectionCount=usePreviewStore(s=>s.selected.length);const editor=usePreviewStore(s=>s.editor),simulate=usePreviewStore(s=>s.simulate),setEditor=usePreviewStore(s=>s.setEditor);const mask=useRef<MaskExportHandle>(null);
 const [dimensions,setDimensions]=useState<{width:number;height:number}|null>(null),[retrying,setRetrying]=useState(false);
 const [previewMask,setPreviewMask]=useState<string|null>(null);const {zoom}=useViewport();const labelStyle={transform:`scale(${1/zoom})`,transformOrigin:"left bottom"};
 const onAction=useContext(ActionContext),openPreview=useContext(PreviewContext);
 const preview=()=>openPreview({id,src:source(data.image),label:`${data.slot} · ${data.label}`});
 return <motion.div whileHover={{y:-2}} transition={{duration:.2,ease:"easeOut"}} className={`p-image-node ${data.final?'is-final':''} ${data.highlight?'p-highlight':''}`} data-picture={id} data-asset-role={data.assetRole} data-overview={width*zoom<80} data-external-label={!!data.copy||data.externalLabel} onDoubleClick={event=>{if(data.image&&!editor&&!(event.target as HTMLElement).closest("button")){event.stopPropagation();preview();}}}>
  {data.image&&<img loading="lazy" decoding="async" onLoad={event=>setDimensions({width:event.currentTarget.naturalWidth,height:event.currentTarget.naturalHeight})} src={source(data.image)} alt={`${data.slot} · ${data.label}`} className={`p-effect-${data.effect??''}`}/>}
  {data.variantColor&&<span className="w-variant-overlay" style={{background:data.variantColor}}/>}{data.copy&&<span className="w-copy-overlay" style={{fontSize:data.copy.fontSize}}>{data.copy.text}</span>}
  {data.effect==="dimensions"&&<span className="p-dimension-overlay" style={{fontSize:12/zoom}} aria-label="尺寸标注示意"/>}
  <span className={"p-image-tag "+(data.copy||data.externalLabel?"r1-external-label":"")} style={labelStyle}>{data.copy?data.slot+(data.label!==data.slot?" · "+data.label:""):data.label}</span>
  {data.image&&<div className="p-image-actions nodrag nopan" style={{right:8/zoom,top:8/zoom,transform:`scale(${1/zoom})`,transformOrigin:"right top"}}>
   <button aria-label="图片更多操作" onClick={event=>{event.stopPropagation();usePreviewStore.getState().select([id]);}}><MoreHorizontal size="md"/></button>
   {data.image&&!editor&&<button className="p-image-zoom" aria-label="放大查看图片" title="放大查看（也可双击图片）" onClick={event=>{event.stopPropagation();preview();}} onDoubleClick={event=>event.stopPropagation()}><Maximize size="md"/></button>}
  </div>}{data.loading&&<div className="p-loading" role="status" aria-label="正在生成候选"><span className="p-generation-stage">{data.generationStage||(data.loading?"生成中":"")}</span><motion.div className="p-shimmer" animate={{x:["-120%","120%"]}} transition={{duration:1.2,repeat:Infinity,ease:"linear"}}/></div>}
  {data.error&&<div className="p-generation-error nodrag nopan" role="status"><p title={data.error}>{data.error}</p><Button disabled={retrying||!onAction} onClick={async()=>{setRetrying(true);try{await onAction?.({action:"regenerate",imageId:id,originalImage:"",originalPhotoReferences:[],productReferences:[],editCount:0});}catch{/* 错误由原动作处理器显示，保留当前重试入口。 */}finally{setRetrying(false);}}}>{retrying?"重试中…":"重试"}</Button></div>}
  {selected&&selectionCount===1&&data.image&&!editor&&(dimensions||data.naturalWidth)&&<NodeToolbar position={Position.Bottom} offset={8} isVisible><div className="p-node-meta-bar"><span className="p-pixel-badge" data-pending={resolutionIsPending(dimensions?.width??data.naturalWidth??0,dimensions?.height??data.naturalHeight??0)}>{dimensions?.width??data.naturalWidth} × {dimensions?.height??data.naturalHeight}<span className="p-resolution-warning"> · 待处理</span>{liveCostInfo(data)}</span><ImageReferenceInfo usage={data.referenceUsage} omitted={data.omittedReferences} limit={data.referenceLimit} route={data}/></div></NodeToolbar>}
  {editor?.id===id&&['paint','erase'].includes(editor.action)&&selected&&<MaskEditor initialInstruction={editor.instruction} ref={mask} src={source(data.image)} width={width} height={height} action={editor.action} onCancel={()=>setEditor(null)} onConfirm={async(blob,instruction)=>{if(!onAction)setPreviewMask(URL.createObjectURL(blob));const submitted=await simulate(id,editor.action,onAction,blob,1,instruction);if(submitted&&!usePreviewStore.getState().liveMode)toast.success('新候选已加入画布，原图保留');return submitted;}}/>}
  <Dialog open={!!previewMask} onOpenChange={open=>{if(!open&&previewMask){URL.revokeObjectURL(previewMask);setPreviewMask(null);}}}><DialogContent className="p-portal"><DialogHeader><DialogTitle>蒙版已准备好</DialogTitle><DialogDescription>白色是需要调整的区域，黑色是保留区域。本次只在浏览器中演示。</DialogDescription></DialogHeader>{previewMask&&<img src={previewMask} alt="已导出的 PNG 蒙版" className="p-mask-preview"/>}<Button onClick={()=>{if(previewMask){const a=document.createElement('a');a.href=previewMask;a.download='局部调整蒙版.png';a.click();}}}><Download size="md"/>下载蒙版</Button></DialogContent></Dialog>
  {data.highlight&&<span className="sr-only">已定位这张图</span>}
 </motion.div>;
});
const NoteNode=memo(function NoteNode({id,data}:NodeProps<StudioNode>){const {zoom}=useViewport();const update=usePreviewStore(s=>s.update),live=usePreviewStore(s=>s.liveMode),canWrite=useCanvasSession(s=>s.canWrite&&s.hydrated&&s.dataReady);return <div className="p-note-node"><Textarea readOnly={live&&!canWrite} style={{fontSize:14/zoom}} className="nodrag" aria-label="画布便签" value={data.label} onChange={e=>update(id,{label:e.target.value})}/></div>;});
const liveCostInfo=(data:StudioNode["data"])=>data.costUsd!=null||data.reservedUsd!=null?<small className="p-subtle"> · {imageCostLabel(data)}</small>:null;
const nodeTypes={frame:FrameNode,picture:PictureNode,note:NoteNode};
const tools:{action:ImageAction;label:string;Icon:typeof Check}[]=[{action:'excellent',label:'标记优秀',Icon:Bookmark},{action:'final',label:'设为终稿',Icon:Check},{action:'paint',label:'局部重绘',Icon:Brush},{action:'erase',label:'消除',Icon:Eraser},{action:'expand',label:'扩图',Icon:Expand},{action:'cutout',label:'抠图',Icon:ScanLine},{action:'background',label:'换背景',Icon:WandSparkles},{action:'regenerate',label:'再来一张',Icon:WandSparkles},{action:'download',label:'下载',Icon:Download}];
export function ImageToolbar({onAction,referenceOnly=false,onDescribe,onCompare,onHide,onRecolor,onSave,disabled=false,isFinal=false}:{onAction:(action:ImageAction)=>void;referenceOnly?:boolean;onDescribe?:()=>void;onRecolor?:()=>void;onSave?:()=>void;onCompare?:()=>void;onHide?:()=>void;disabled?:boolean;isFinal?:boolean}){
 const actionButton=(action:ImageAction)=>{const item=tools.find(t=>t.action===action)!;return <Button key={action} className={action==="final"?"p-action-final":undefined} disabled={disabled&&action!=="download"||action==="final"&&isFinal} variant="ghost" onClick={()=>onAction(action)}><item.Icon size={18}/>{action==="final"&&isFinal?"当前终稿":item.label}</Button>;};
 return <div className="p-toolbar p-image-toolbar" role="toolbar" aria-label="图片操作">
  <div className="p-toolbar-group">
   {onDescribe&&<Button className="p-action-describe" disabled={disabled} variant="ghost" onClick={onDescribe}><MessageCircle size={18} strokeWidth={1.75}/>{referenceOnly?"围绕这张图聊":"修改这张图"}</Button>}
   {!referenceOnly&&actionButton("paint")}
  </div>
  {!referenceOnly&&<div className="p-toolbar-group">{actionButton("final")}{onCompare&&<Button variant="ghost" onClick={onCompare}><Columns2 size={18}/>修改前后</Button>}</div>}
  <div className="p-toolbar-group">
  <Button disabled={disabled} variant="ghost" aria-label="加入对话引用" title="加入对话引用" onClick={()=>onAction("reference")}><Images size={16} strokeWidth={1.75}/>引用</Button>
  {onSave&&!referenceOnly&&<Button disabled={disabled} variant="ghost" onClick={onSave}><Bookmark size={18}/>收藏</Button>}{actionButton("download")}
  <Popover><PopoverTrigger asChild><Button variant="ghost" aria-label="更多图片操作"><MoreHorizontal size="md"/>更多</Button></PopoverTrigger><PopoverContent className="p-portal p-canvas-more" align="start">
   {!referenceOnly&&<>{["erase","expand","cutout","background","regenerate","excellent"].map(action=>actionButton(action as ImageAction))}<small className="p-subtle">标记优秀会提炼案例</small></>}
   {onRecolor&&!referenceOnly&&<Button disabled={disabled} variant="ghost" onClick={onRecolor}>同款换色 / 材质</Button>}{SHOW_UNCONNECTED_FEATURES&&["prop",...(onRecolor?[]:["recolor"])].map(action=><Button key={action} disabled={disabled} variant="ghost" onClick={()=>onAction(action as ImageAction)}>{action==="prop"?"存为道具":"换色"}</Button>)}
   {onHide&&<Button disabled={disabled} variant="ghost" onClick={onHide}><EyeOff size={18} strokeWidth={1.5} style={{width:18,height:18}}/>从画布隐藏</Button>}
  </PopoverContent></Popover>
  </div>
 </div>;
}
export function Workspace({onAction,chat,live=false,onUpload,onDirectGenerate,initialTool,onToolConsumed,packDraft}:{packDraft?:PackCanvasDraft;initialTool?:{tool:string;imageId:string};onToolConsumed?:()=>void;onDirectGenerate?:()=>void;onAction?:OnImageAction;chat?:React.ReactNode|((onCollapse:()=>void,onFocusImage:(id:string)=>void)=>React.ReactNode);live?:boolean;onUpload?:(files:File[],pasted?:boolean)=>Promise<void>}) {
 const [preview,setPreview]=useState<PreviewImage|null>(null),[quick,setQuick]=useState<{id:string;mode:"edit"|"recolor"}|null>(null),[saving,setSaving]=useState<{id:string;label:string}|null>(null),[drafts,setDrafts]=useState<Record<string,EditDraft>>({});
 const nodes=usePreviewStore(s=>s.nodes),canWrite=useCanvasSession(s=>s.canWrite&&s.hydrated&&s.dataReady);
 const previewNode=nodes.find(n=>n.id===preview?.id),editable=live&&canWrite&&previewNode?.data.assetRole==="result"&&!previewNode.data.loading;
 const sequence=preview?nodes.filter(n=>n.type==="picture"&&n.data.image&&!n.data.loading&&((n.data.assetRole==="result")===(previewNode?.data.assetRole==="result"))):[];
 const step=(delta:number)=>{const index=sequence.findIndex(n=>n.id===preview?.id),n=sequence[(index+delta+sequence.length)%sequence.length];if(n)setPreview({id:n.id,src:source(n.data.image),label:n.data.slot+" · "+n.data.label});};
 const openEdit=(id:string,mode:"edit"|"recolor")=>{setPreview(null);usePreviewStore.getState().select([id]);setQuick({id,mode});};
 const draftKey=quick?quick.id+":"+quick.mode:"";
 const canvasReady=useCanvasSession(s=>s.hydrated&&s.dataReady),toolOpened=useRef(false);
 useEffect(()=>{
  if(!initialTool||!canvasReady||toolOpened.current)return;
  const frame=requestAnimationFrame(()=>{
  toolOpened.current=true;onToolConsumed?.();
  if(!canWrite){toast.error("当前账号无法修改图片");return;}
  const store=usePreviewStore.getState(),session=useCanvasSession.getState();
  const target=session.baseNodes.find(n=>n.id===initialTool.imageId&&n.data.assetRole==="result"&&!n.data.loading);
  if(!target){toast.error("这张图片已不可用，请在画布中重新选择");return;}
  if(!store.nodes.some(n=>n.id===target.id))store.restoreHidden(session.baseNodes,target.id);
  store.select([target.id]);
  if(initialTool.tool==="expand")store.setEditor({id:target.id,action:"expand"});
  else{
   const mode=initialTool.tool==="recolor"?"recolor":"edit";
   if(initialTool.tool==="cutout")setDrafts(old=>({...old,[target.id+":edit"]:{...emptyEditDraft(),changes:"移除背景，保持产品完整轮廓、原有颜色和材质，不增删产品部件。"}}));
   setQuick({id:target.id,mode});
  }
  });return()=>cancelAnimationFrame(frame);
 },[initialTool,canvasReady,canWrite,onToolConsumed]);
 return <ActionContext.Provider value={onAction}><PreviewContext.Provider value={setPreview}><ReactFlowProvider><CanvasWorkspace packDraft={packDraft} onDirectGenerate={packDraft?undefined:onDirectGenerate} onAction={onAction} chat={chat} live={live} onUpload={onUpload} previewOpen={!!preview||!!quick||!!saving} onQuickEdit={openEdit} onSave={(id,label)=>setSaving({id,label})}/></ReactFlowProvider>{preview&&<ImagePreview key={preview.id} image={preview} onStep={sequence.length>1?step:undefined} onClose={()=>setPreview(null)} onEdit={editable?()=>openEdit(preview.id,"edit"):undefined} onRecolor={editable?()=>openEdit(preview.id,"recolor"):undefined}/>}{quick&&onAction&&<QuickImageEdit key={draftKey} id={quick.id} mode={quick.mode} draft={drafts[draftKey]??emptyEditDraft()} onDraft={draft=>setDrafts(old=>({...old,[draftKey]:draft}))} onClose={()=>setQuick(null)} onAction={onAction}/>}{saving&&<SaveReferenceDialog assetId={saving.id} label={saving.label} onClose={()=>setSaving(null)}/>}</PreviewContext.Provider></ActionContext.Provider>;
}
function CanvasWorkspace({onAction,chat,live,onUpload,previewOpen,onQuickEdit,onSave,onDirectGenerate,packDraft}:{packDraft?:PackCanvasDraft;onDirectGenerate?:()=>void;onAction?:OnImageAction;chat?:React.ReactNode|((onCollapse:()=>void,onFocusImage:(id:string)=>void)=>React.ReactNode);live?:boolean;onUpload?:(files:File[],pasted?:boolean)=>Promise<void>;previewOpen:boolean;onQuickEdit:(id:string,mode:"edit"|"recolor")=>void;onSave:(id:string,label:string)=>void}) {
 const compact=useSyncExternalStore(subscribeCompact,()=>window.matchMedia(compactQuery).matches,()=>false);
 const bounds=JSON.parse(useSyncExternalStore(subscribeCanvasBounds,canvasBoundsSnapshot,serverCanvasBounds)) as {left:number;top:number;width:number};
 const flow=useReactFlow<StudioNode>();const canvasSession=useCanvasSession(),restoredProduct=useRef(""),nodesInitialized=useNodesInitialized();const {zoom}=useViewport();const {resolvedTheme}=useTheme();
 const nodes=usePreviewStore(s=>s.nodes),selected=usePreviewStore(s=>s.selected),tool=usePreviewStore(s=>s.tool),editor=usePreviewStore(s=>s.editor),referencePicking=usePreviewStore(s=>s.referencePicking),pending=usePreviewStore(s=>s.pending);
 const changeNodes=usePreviewStore(s=>s.changeNodes),select=usePreviewStore(s=>s.select),setTool=usePreviewStore(s=>s.setTool),setEditor=usePreviewStore(s=>s.setEditor),simulate=usePreviewStore(s=>s.simulate);
 const [folded,fold]=useState(false);
 const [guide,setGuide]=useState(false),[showMinimap,setShowMinimap]=useState(false);
 const history=useCanvasHistory(!!live,canvasSession.productId);
 useEffect(()=>{if(localStorage.getItem("furniture-preview-canvas-help-seen"))return;localStorage.setItem("furniture-preview-canvas-help-seen","1");const open=setTimeout(()=>setGuide(true),0),close=setTimeout(()=>setGuide(false),5000);return()=>{clearTimeout(open);clearTimeout(close);};},[]);
 const [capture,setCapture]=useState<{id:string;image:string}|null>(null);
 const task=useLibraryStore(s=>s.task),workflow=useWorkflowStore();
 useEffect(()=>{const s=useWorkflowStore.getState();if(!live&&s.pack&&s.pack.sku===useLibraryStore.getState().task?.product.sku&&useLibraryStore.getState().task?.messages.length===0&&!usePreviewStore.getState().nodes.some(n=>n.id===(s.outputs[0]?.id??"pack-"+s.pack!.id))){syncFrames(s.pack,s.outputs);setTimeout(()=>flow.fitView({padding:"80px",duration:0}),90);}},[flow,live]);
 const canvasWidth=useStore(state=>state.width),canvasHeight=useStore(state=>state.height);
 useEffect(()=>{
  const {productId,hydrated,dataReady,viewport}=canvasSession;
  if(!live||!productId||!hydrated||!dataReady||!nodesInitialized||editor||!canvasWidth||!canvasHeight||restoredProduct.current===productId)return;
  // 只在首次恢复时检查。沿用有效视口，避免轮询时打断拖动或放大查看。
  const timer=setTimeout(()=>{
   const content=flow.getNodes().filter(n=>!n.hidden&&(n.type==="picture"||n.type==="note"));
   if(!content.length)return;
   restoredProduct.current=productId;
   if(viewport){
    const {x,y,zoom}=viewport;
    const visible=content.some(node=>{
     // 图片的位置相对图位，必须用包含父节点偏移的画布绝对坐标。
     const rect=flow.getNodesBounds([node.id]);
     const left=x+rect.x*zoom,top=y+rect.y*zoom;
     return left<canvasWidth&&top<canvasHeight&&left+rect.width*zoom>0&&top+rect.height*zoom>0;
    });
    if(visible){void flow.setViewport(viewport,{duration:0});return;}
   }
   const pictures=content.filter(n=>n.type==="picture");
   void flow.fitView({...initialFitOptions,duration:0,...(viewport&&pictures.length?{nodes:pictures}:{})});
  },90);
  return()=>clearTimeout(timer);
 },[live,nodesInitialized,flow,editor,canvasWidth,canvasHeight,canvasSession]);
 const isEmpty=!nodes.some(n=>n.type==="picture"||n.type==="note");
 const [viewOverride,setCollapsed]=useState<boolean|null>(null),[panel,setPanel]=useState<'layers'|'history'|null>(null),[compareIds,setCompareIds]=useState<string[]>([]),[effect,setEffect]=useState<{id:string;action:ImageAction}|null>(null);
 useEffect(()=>{if(live||task?.stage!=="generated"||(useWorkflowStore.getState().outputs.length&&useWorkflowStore.getState().pack?.sku===task.product.sku))return;const recipes=useLibraryStore.getState().data.recipes.filter(r=>task.recipeIds.includes(r.id));if(!recipes.length||usePreviewStore.getState().nodes.some(n=>n.id===recipes[0].imageId))return;usePreviewStore.getState().restoreTask(recipes.map(r=>({id:r.imageId,image:r.image})));const timer=setTimeout(()=>flow.fitView({padding:"80px",duration:0}),60);return()=>clearTimeout(timer);},[task?.id,task?.stage,task?.recipeIds,task?.product.sku,flow,live]);
 useEffect(()=>{const show=()=>setCollapsed(false);window.addEventListener("studio-suite",show);return ()=>window.removeEventListener("studio-suite",show);},[]);
 const collapsed=viewOverride??(compact&&!!packDraft);
 const pictures=selected.filter(id=>nodes.some(n=>n.id===id&&n.type==='picture'&&!!n.data.image&&!n.data.loading));const current=nodes.find(n=>n.id===pictures[0]);
 const internal=current?flow.getInternalNode(current.id):undefined,screen=internal?flow.flowToScreenPosition(internal.internals.positionAbsolute):undefined;
 const screenWidth=typeof window==="undefined"?1600:window.innerWidth,canvasBounds=bounds;
 const canvasLeft=canvasBounds?.left??(collapsed||compact?0:640),centerX=(screen?.x??screenWidth/2)+(current?.measured?.width??240)*zoom/2;
 const toolbarWidth=Math.max(240,Math.min(800,screenWidth-canvasLeft-32)),toolbarOffset=Math.max(canvasLeft+16+toolbarWidth/2,Math.min(screenWidth-16-toolbarWidth/2,centerX))-centerX;
 const toolbarPosition=imageToolbarPlacement(screen?.y??200,canvasBounds?.top??62)==="bottom"?Position.Bottom:Position.Top;
 const access=useStudioAccess(),canWrite=!live||access.canWrite&&canvasSession.canWrite&&canvasSession.hydrated&&canvasSession.dataReady;
 const revealJob=usePreviewStore(s=>s.revealJob);
 useEffect(()=>{
  if(!live||!revealJob||revealJob.productId!==canvasSession.productId||!canvasSession.hydrated||editor||previewOpen)return;
  const node=nodes.find(n=>n.data.jobId===revealJob.jobId&&(n.data.image||n.data.error));if(!node)return;
  // 只定位本页主动提交的任务；普通轮询不移动用户视口。
  const parent=nodes.find(n=>n.id===node.parentId);
  const timer=setTimeout(()=>{
   void flow.setCenter(node.position.x+(parent?.position.x??0)+120,node.position.y+(parent?.position.y??0)+110,{zoom:.9,duration:180});
   select([node.id]);usePreviewStore.setState({revealJob:null});
  },90);
  return()=>clearTimeout(timer);
 },[live,revealJob,nodes,canvasSession.productId,canvasSession.hydrated,editor,previewOpen,flow,select]);
 const onSelection=useCallback(({nodes:selection}:{nodes:StudioNode[]})=>select(selection.map(n=>n.id)),[select]);
 const drop=useDropzone({noClick:true,noKeyboard:true,disabled:live&&(!access.canWrite||!!packDraft?.busy),accept:packDraft?{"image/jpeg":[".jpg",".jpeg"],"image/png":[".png"],"image/webp":[".webp"]}:{"image/*":[".jpg",".jpeg",".png",".webp"]},onDropRejected:packDraft?()=>toast.error("实拍支持 JPG、PNG 和 WEBP"):undefined,onDropAccepted:async(files,event)=>{if(live&&onUpload){await onUpload(files);return;}if(isEmpty){const incoming=await readMockFiles(files),library=useLibraryStore.getState();if(library.task)library.ingest(incoming.photos,incoming.documents,true);else{library.ingest(incoming.photos,incoming.documents);library.startTask();}usePreviewStore.getState().clearTask();incoming.photos.forEach((photo,i)=>usePreviewStore.getState().addImage(photo.image,{x:i*250,y:-260}));}else{const e=event as unknown as {clientX:number;clientY:number},point=flow.screenToFlowPosition({x:e.clientX??500,y:e.clientY??300});files.forEach((file,i)=>usePreviewStore.getState().addImage(URL.createObjectURL(file),{x:point.x+i*250,y:point.y}));}setTimeout(()=>flow.fitView({padding:"80px",duration:180}),60);toast.success("实拍已添加");}});
 const openFiles=drop.open;
 useEffect(()=>{function keys(e:KeyboardEvent){if(previewOpen||editor)return;if((e.target as HTMLElement).closest('input,textarea,[contenteditable=true],[role=dialog]'))return;if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='o'){e.preventDefault();openFiles();return;}if((e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){e.preventDefault();if(e.shiftKey||e.key.toLowerCase()==='y')history.redoLayout();else history.undoLayout();return;}if(e.key.toLowerCase()==='n'&&(!live||useCanvasSession.getState().canWrite&&useCanvasSession.getState().hydrated&&useCanvasSession.getState().dataReady))usePreviewStore.getState().addNote();if(e.key.toLowerCase()==='v')setTool('select');if(e.key.toLowerCase()==='h')setTool('pan');}window.addEventListener('keydown',keys);return()=>window.removeEventListener('keydown',keys);},[setTool,openFiles,live,history,previewOpen,editor]);
 useEffect(()=>{
  if(!live||!onUpload||previewOpen||editor||!access.canWrite||packDraft?.busy)return;
  const onPaste=(event:ClipboardEvent)=>{
   if(event.defaultPrevented)return;
   if((event.target as HTMLElement|null)?.closest('[role=dialog]'))return;
   const files=clipboardImageFiles(event.clipboardData);
   if(files.length){event.preventDefault();void onUpload(files,true);}
  };
  window.addEventListener('paste',onPaste);
  return()=>window.removeEventListener('paste',onPaste);
 },[live,onUpload,previewOpen,editor,access.canWrite,packDraft?.busy]);
 function focus(id:string){if(folded&&nodes.some(n=>n.id===id&&n.parentId==="reference-frame"))fold(false);if(editor){toast.info("请先完成或取消当前区域编辑");return;}if(!usePreviewStore.getState().nodes.some(n=>n.id===id)){if(!canWrite||!canvasSession.baseNodes.some(n=>n.id===id)){toast.info("这张图片已不在当前图包");return;}usePreviewStore.getState().restoreHidden(canvasSession.baseNodes,id);requestAnimationFrame(()=>focus(id));return;}flow.fitView({nodes:[{id}],padding:.6,minZoom:1.1,maxZoom:1.1,duration:180});usePreviewStore.getState().update(id,{highlight:true});setTimeout(()=>usePreviewStore.getState().update(id,{highlight:false}),1000);select([id]);}
 async function perform(action:ImageAction){if(!current)return;const request:ActionRequest={action,imageId:current.id,originalImage:source(current.data.image),originalPhotoReferences:originalPhotoReferences(),productReferences:[...originalPhotoReferences(),...usePreviewStore.getState().references.map(id=>source(nodes.find(n=>n.id===id)?.data.image??id))],editCount:current.data.editCount??0};
  if(live&&['final','reference','prop'].includes(action)){await onAction?.(request);return;}
  if(action==='final'){usePreviewStore.getState().setFinal(current.id);useLibraryStore.getState().suggestScene(current.id,source(current.data.image));await onAction?.(request);toast.success('这张图已设为终稿');}
  else if(action==='reference'){useLibraryStore.getState().suggestCapture('reference',current.id,source(current.data.image));toast.success('参考图收藏建议已放入对话');}
  else if(action==='prop'){setCapture({id:current.id,image:source(current.data.image)});}
  else if(action==='download'){downloadImages([{src:source(current.data.image),name:`${current.data.slot}-${current.data.label}`}]);await onAction?.(request);}
  else if(['paint','erase'].includes(action)){const editZoom=Math.max(.2,Math.min(1.8,(screenWidth-canvasLeft-48)/(current.measured?.width??240),((typeof window==="undefined"?900:window.innerHeight)-260)/(current.measured?.height??220)));setEditor({id:current.id,action});flow.fitView({nodes:[{id:current.id}],padding:.5,minZoom:editZoom,maxZoom:editZoom,duration:180});}
  else if(action==='expand')setEditor({id:current.id,action});
  else if(['cutout','background','recolor'].includes(action)){if(live){await onAction?.(request);return;}setEffect({id:current.id,action});}
  else {const submitted=await simulate(current.id,action,onAction);if(submitted&&!live)toast.success('新的候选已加入画布，原图保留');}
 }
 const comparisonNodes=compareIds.map(id=>nodes.find(n=>n.id===id)??canvasSession.baseNodes.find(n=>n.id===id)).filter((n):n is StudioNode=>!!n&&!!n.data.image);
 const editorNode=nodes.find(n=>n.id===editor?.id),effectNode=nodes.find(n=>n.id===effect?.id);
 return <div className="p-workspace">{capture&&<PropCapture imageId={capture.id} image={capture.image} onClose={()=>setCapture(null)}/>}<div className="p-workspace-view-switch" role="tablist" aria-label="工作区视图"><button role="tab" aria-selected={!collapsed} aria-controls="workspace-chat" onClick={()=>setCollapsed(false)}>对话</button><button role="tab" aria-selected={collapsed} aria-controls="workspace-canvas" onClick={()=>setCollapsed(true)}>画布</button></div><div id="workspace-chat" className={"p-workspace-chat "+(collapsed?"is-collapsed":"")} aria-hidden={collapsed}>{(typeof chat==="function"?chat(()=>setCollapsed(true),id=>{if(compact)setCollapsed(true);requestAnimationFrame(()=>focus(id));}):chat)??(task&&!workflow.active&&task.messages.length?<LibraryChat onCollapse={()=>setCollapsed(true)} onFocus={focus}/>:<WorkflowChat onCollapse={()=>setCollapsed(true)}/>)}</div><div {...drop.getRootProps()} id="workspace-canvas" inert={compact&&!collapsed} data-guide={(guide||referencePicking||pending>0)||undefined} className={`p-canvas-wrap ${packDraft?"ws-pack-canvas ":""}${drop.isDragActive?'p-drop-active':''}`}><input {...drop.getInputProps()} aria-label={packDraft?"画布上传产品实拍":"画布上传参考图"}/>
 <ReactFlow<StudioNode> onMoveEnd={(_,viewport)=>{if(live&&!editor&&restoredProduct.current===canvasSession.productId)useCanvasSession.setState({viewport});}} nodes={isEmpty?[]:folded?nodes.map(n=>n.id==="reference-frame"||n.parentId==="reference-frame"?{...n,hidden:true}:n):nodes} edges={[]} nodeTypes={nodeTypes} onNodesChange={changeNodes} onSelectionChange={onSelection} fitView={!live} fitViewOptions={initialFitOptions} defaultViewport={{x:45,y:80,zoom:.72}} minZoom={.15} maxZoom={2.5} selectionOnDrag={tool==='select'&&!editor} selectionMode={SelectionMode.Partial} panOnDrag={tool==='pan'?[0,1,2]:[1,2]} panActivationKeyCode="Space" zoomActivationKeyCode={['Meta','Control']} zoomOnScroll={false} panOnScroll zoomOnPinch multiSelectionKeyCode={['Meta','Control','Shift']} deleteKeyCode={previewOpen||!!editor||!canWrite?[]:['Backspace','Delete']} nodesDraggable={!editor&&tool==='select'&&canWrite} elementsSelectable={!editor&&tool==='select'} nodesConnectable={false} onlyRenderVisibleElements proOptions={{hideAttribution:true}} colorMode={resolvedTheme==='dark'?'dark':'light'} onNodeClick={(_,node)=>{if(referencePicking&&node.type==='picture'&&node.data.image){usePreviewStore.getState().addReference(node.id);toast.success('已添加这张参考图');}}} ariaLabelConfig={{'node.a11yDescription.default':'按方向键移动图片，删除键移除选中项','controls.zoomIn.ariaLabel':'放大画布','controls.zoomOut.ariaLabel':'缩小画布','controls.fitView.ariaLabel':'适应屏幕','minimap.ariaLabel':'画布导航'}}>
  <Panel position="top-left" className="p-canvas-context">{collapsed&&!compact&&<Button size="sm" variant="outline" className="p-chat-reopen" aria-controls="workspace-chat" aria-expanded={false} onClick={()=>setCollapsed(false)}><PanelLeftOpen size="md"/>展开对话</Button>}{onDirectGenerate&&<Button size="sm" variant="ghost" disabled={!!editor||live&&!access.canWrite||!!canvasSession.productId&&!canWrite} onClick={onDirectGenerate}><ImagePlus size="sm"/>单张生图</Button>}<span className="p-canvas-context-label"><Images size={16} strokeWidth={1.75}/>{selected.length?current&&selected.length===1?current.data.slot+" · "+current.data.label:"已选 "+selected.length+" 项":"选择图片继续修改；按住 Shift 多选对比"}</span>{selected.length>0&&<><Button size="sm" variant="ghost" onClick={()=>void flow.fitView({nodes:selected.map(id=>({id})),padding:.4,maxZoom:1.2,duration:180})}><Focus size={16} strokeWidth={1.75}/>定位所选</Button><Button size="sm" variant="ghost" disabled={!!editor} onClick={()=>select([])}>取消选择</Button></>}<Button size="sm" variant="ghost" disabled={!canWrite||!!editor||isEmpty} onClick={()=>{usePreviewStore.getState().arrange();requestAnimationFrame(()=>void flow.fitView({padding:"80px",duration:180}));toast.success("已按图位整理，可撤销布局");}}><LayoutGrid size={16} strokeWidth={1.75}/>整理画布</Button>{live&&nodes.some(n=>n.id==="reference-frame")&&<Button size="sm" variant="ghost" disabled={!!editor} onClick={()=>{fold(!folded);requestAnimationFrame(()=>void flow.fitView({padding:"80px",duration:180}));}}>{folded?"展开资料":"收起资料"}</Button>}{referencePicking&&<Button size="sm" variant="ghost" onClick={()=>usePreviewStore.getState().setPicking(false)}>结束选引用</Button>}</Panel>
  <Background variant={BackgroundVariant.Dots} gap={24} size={1} color="var(--p-dot)"/>
  <Panel position="bottom-center" className="p-dock-panel"><div className="p-canvas-dock" role="toolbar" aria-label="画布工具"><TipButton label="选择（V）" pressed={tool==='select'} className={tool==='select'?'active':''} onClick={()=>setTool('select')}><MousePointer2 size="md"/></TipButton><TipButton label="平移（H）" pressed={tool==='pan'} className={tool==='pan'?'active':''} onClick={()=>setTool('pan')}><Hand size="md"/></TipButton><TipButton label="添加便签（N）" disabled={!canWrite} onClick={()=>{usePreviewStore.getState().addNote();const note=usePreviewStore.getState().nodes.at(-1);if(note)void flow.fitView({nodes:[{id:note.id}],maxZoom:1,duration:180});toast.success('已在画布上方添加便签');}}><StickyNote size="md"/></TipButton><TipButton label="添加参考图（Ctrl + O）" disabled={live&&!access.canWrite} onClick={drop.open}><ImagePlus size="md"/></TipButton><span className="p-dock-divider"/><TipButton label="撤销布局（Ctrl + Z）" disabled={!canWrite||!history.undo} onClick={history.undoLayout}><Undo2 size="md"/></TipButton><TipButton label="重做布局（Ctrl + Shift + Z）" disabled={!canWrite||!history.redo} onClick={history.redoLayout}><Redo2 size="md"/></TipButton><span className="p-dock-divider"/><TipButton label="图位与资料" pressed={panel==='layers'} onClick={()=>setPanel(v=>v==='layers'?null:'layers')}><Layers size="md"/></TipButton><TipButton label="图片版本" pressed={panel==='history'} onClick={()=>setPanel(v=>v==='history'?null:'history')}><History size="md"/></TipButton></div></Panel>
  <NodeToolbar nodeId={pictures} isVisible={pictures.length===1&&!editor&&!!current?.data.image} align="center" position={toolbarPosition} offset={toolbarPosition===Position.Bottom?48:10}><div className="p-live-image-toolbar" data-placement={toolbarPosition} style={{transform:"translateX("+toolbarOffset+"px)",width:toolbarWidth}}><ImageToolbar onSave={live&&current?()=>onSave(current.id,current.data.slot+" · "+current.data.label):undefined} onRecolor={live&&current?()=>onQuickEdit(current.id,"recolor"):undefined} disabled={!canWrite} isFinal={current?.data.final} onDescribe={live?()=>{if(current){if(current.data.assetRole==="result")onQuickEdit(current.id,"edit");else{setCollapsed(false);usePreviewStore.getState().requestChatEdit(current.id);}}}:undefined} onHide={()=>{usePreviewStore.getState().removeSelected();toast.success("已隐藏，可在图位与资料或图片版本中找回");}} onCompare={current?.data.sourceAssetId?()=>setCompareIds([current.data.sourceAssetId!,current.id]):undefined} onAction={action=>{void perform(action).catch(()=>{});}} referenceOnly={live&&current?.data.assetRole!=="result"}/></div></NodeToolbar>
  <NodeToolbar nodeId={selected} isVisible={SHOW_UNCONNECTED_FEATURES&&selected.some(id=>nodes.find(n=>n.id===id)?.type==="frame")} position={Position.Top} offset={24}><div className="p-toolbar"><Button variant="ghost" onClick={()=>live?toast.info('即将开放'):launchWorkflow("variants")}>批量换色 · 即将开放</Button><Button variant="ghost" onClick={()=>live?toast.info('即将开放'):launchWorkflow("translate")}>多语言版本 · 即将开放</Button><Button variant="ghost" onClick={()=>live?toast.info('即将开放'):launchWorkflow("check")}>导出前检查 · 即将开放</Button></div></NodeToolbar>
  <NodeToolbar nodeId={pictures} isVisible={pictures.length>1&&!editor} position={toolbarPosition} offset={18}><motion.div className="p-toolbar p-multi-toolbar" initial={{opacity:0}} animate={{opacity:1}} transition={{duration:.18}}><span className="p-selection-count">已选 {pictures.length} 张</span><Button variant="ghost" onClick={()=>setCompareIds(pictures)}><Columns2 size="md"/>对比</Button><Button variant="ghost" onClick={()=>{downloadImages(nodes.filter(n=>pictures.includes(n.id)).map(n=>({src:source(n.data.image),name:n.data.label})));toast.success('已下载选中的样图');}}><Download size="md"/>批量下载</Button><Button disabled={!canWrite} variant="ghost" onClick={()=>{usePreviewStore.getState().removeSelected();toast.success(live?'已从当前布局移除，原图与终稿保留':'已从本地画布移除选中图片');}}><Trash2 size="md"/>隐藏</Button></motion.div></NodeToolbar>
  <Panel position="bottom-left" className="p-save-panel">{live&&<CanvasSaveStatus/>}</Panel>
  {!isEmpty&&showMinimap&&<MiniMap className="p-canvas-minimap" nodeColor={n=>n.type==='frame'?'var(--border)':'var(--p-subtle)'} maskColor="var(--p-overlay)" pannable zoomable/>}
  <Panel position="bottom-right" className="p-viewport-panel">{(guide||referencePicking||pending>0)&&<div className="p-canvas-guide">{referencePicking?"请点击一张图片作为参考":pending?"正在生成候选…":"空格拖动画布 · Ctrl / ⌘ 滚轮缩放"}</div>}<div className="r1-canvas-controls"><Popover><PopoverTrigger asChild><Button variant="ghost" className="p-zoom-menu" aria-label="缩放百分比菜单">{Math.round(zoom*100)}%<ChevronDown size="sm"/></Button></PopoverTrigger><PopoverContent className="p-portal p-zoom-options" align="end"><div><TipButton label="缩小画布" onClick={()=>void flow.zoomOut()}><ZoomOut size="md"/></TipButton><TipButton label="放大画布" onClick={()=>void flow.zoomIn()}><ZoomIn size="md"/></TipButton></div>{[.25,.5,.75,1,1.5,2].map(value=><Button key={value} variant="ghost" onClick={()=>void flow.zoomTo(value,{duration:180})}>{value*100}%</Button>)}<Button variant="ghost" onClick={()=>void flow.fitView({padding:"80px",duration:180})}>适应窗口</Button></PopoverContent></Popover><TipButton label="适应屏幕" onClick={()=>void flow.fitView({padding:"80px",duration:180})}><Maximize size="md"/></TipButton><TipButton label="画布操作说明" pressed={guide} onClick={()=>setGuide(v=>!v)}><CircleHelp size="md"/></TipButton><TipButton label="切换小地图" pressed={showMinimap} className={showMinimap?'active':''} onClick={()=>setShowMinimap(v=>!v)}><CanvasMap size={20} strokeWidth={1.5} style={{width:20,height:20}}/></TipButton></div></Panel>
 </ReactFlow>{(isEmpty||packDraft)&&<CanvasEmpty onUpload={drop.open} packDraft={packDraft}/>}
 <AnimatePresence>{panel&&<motion.div className="p-layer-panel" initial={{opacity:0,y:6}} animate={{opacity:1,y:0}} exit={{opacity:0}} transition={{duration:.18}}><div className="p-layer-panel-head"><h3>{panel==='layers'?'图位与资料':'图片版本'}</h3><Button size="sm" variant="ghost" onClick={()=>setPanel(null)}>收起</Button></div><div className="p-layer-panel-body">{panel==='layers'?<>{nodes.filter(n=>n.type==='frame'||!n.parentId&&n.type==='picture').map(n=><section key={n.id}><Button variant="ghost" title={n.data.label} onClick={()=>focus(n.id)}><Layers size="md"/><span>{n.data.label}</span></Button>{nodes.filter(child=>child.parentId===n.id).map(child=><Button className="p-canvas-child" key={child.id} title={child.data.label} variant="ghost" onClick={()=>focus(child.id)}><span>{child.data.final?"✓ ":""}{child.data.label}</span></Button>)}</section>)}{live&&canvasSession.baseNodes.some(n=>!nodes.some(v=>v.id===n.id))&&<details><summary>已隐藏（原图保留）</summary>{canvasSession.baseNodes.filter(n=>!nodes.some(v=>v.id===n.id)).map(n=><Button key={n.id} disabled={!canWrite} variant="ghost" title={n.data.slot+" · "+n.data.label} onClick={()=>focus(n.id)}><span>恢复 · {n.data.slot} · {n.data.label}</span></Button>)}</details>}</>:live?<CanvasHistory onFocus={focus}/>:usePreviewStore.getState().history.map((h,i)=><p key={i}>{h}</p>)}</div></motion.div>}</AnimatePresence>
 {editor?.action==='expand'&&editorNode&&<ExpandEditor src={source(editorNode.data.image)} onCancel={()=>setEditor(null)} onConfirm={async extent=>{const accepted=await onAction?.({action:'expand',imageId:editorNode.id,originalImage:source(editorNode.data.image),originalPhotoReferences:originalPhotoReferences(),productReferences:[...originalPhotoReferences(),...usePreviewStore.getState().references.map(id=>source(nodes.find(n=>n.id===id)?.data.image??id))],editCount:editorNode.data.editCount??0,expansion:extent});if(accepted===false)return false;if(!live)await simulate(editorNode.id,'expand');else setEditor(null);if(!live)toast.success('扩图效果已模拟完成，新候选已加入画布');return true;}}/>}
 </div><Dialog open={compareIds.length>0||!!effect} onOpenChange={v=>{if(!v){setCompareIds([]);setEffect(null);}}}><DialogContent className="p-portal p-template-dialog"><DialogHeader><DialogTitle>{effect?effect.action==='cutout'?'抠图前后对比':effect.action==='recolor'?'换色前后对比':'换背景前后对比':'对比选中的图片'}</DialogTitle><DialogDescription>{effect?'演示视觉效果，原图保留。点击确认后 1.5 秒生成一个假候选。':'放在一起，选择更适合产品的画面。'}</DialogDescription></DialogHeader><div className="p-compare-grid">{effectNode?<><div><img src={source(effectNode.data.image)} alt="调整前"/><p className="p-subtle">调整前</p></div><div className={`p-fake-effect p-fake-${effect?.action}`}><img src={source(effectNode.data.image)} alt="调整后示例"/><p className="p-subtle">调整后 · 假效果</p></div></>:comparisonNodes.map(n=><div key={n.id}><img src={source(n.data.image)} alt={n.data.label}/><p className="p-subtle">{n.data.slot} · {n.data.label}{n.data.final?" · 当前终稿":""}</p><Button variant="outline" onClick={()=>{setCompareIds([]);focus(n.id);if(live&&canWrite&&n.data.assetRole==="result")onQuickEdit?.(n.id,"edit");}}>继续调整这张</Button></div>)}</div>{effect&&effectNode&&<Button onClick={async()=>{const copy=effect;setEffect(null);await simulate(copy.id,copy.action,onAction);toast.success(live?'修改已提交':'效果已模拟完成，新图已加入画布');}}>确认</Button>}</DialogContent></Dialog></div>;
}
