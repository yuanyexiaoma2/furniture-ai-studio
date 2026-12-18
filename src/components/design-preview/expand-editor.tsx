/* eslint-disable @next/next/no-img-element -- 使用鉴权原图测量像素和预览 */
"use client";
import {useEffect,useRef,useState} from "react";
import type {Expansion} from "@/lib/expansion-rules";
import {presets,presetExtent,dragExtent,positioned,margins,withMargins,extentIssue,clampPixel,type PixelSize,type Preset,type Margins} from "@/lib/expansion-layout";
import {Button} from "./ui/button";
import {Dialog,DialogContent,DialogTitle,DialogDescription} from "./ui/dialog";
import {X} from "@/components/icons/concept-icons";

export type Layout={extent?:Expansion;ratio:Preset;factor:number;anchor:number};
export const startingLayout:Layout={ratio:"原比例",factor:1.5,anchor:4};
type Props={size:PixelSize;layout:Layout;change:(next:Layout)=>void;disabled:boolean};
const labels=["左上","顶部","右上","左侧","居中","右侧","左下","底部","右下"];
const sides={left:"左",right:"右",top:"上",bottom:"下"};
const handles={nw:"左上",n:"上",ne:"右上",w:"左",e:"右",sw:"左下",s:"下",se:"右下"};

export function ExtentCanvas({src,size:s,layout,change,disabled}:Props&{src:string}){
 const e=layout.extent!,m=margins(s,e);
 const stage=useRef<HTMLDivElement>(null);
 const [bounds,measure]=useState({width:540,height:460});
 const drag=useRef<{side:string;extent:Expansion;x:number;y:number;scale:number}|null>(null);
 useEffect(()=>{
  if(!stage.current)return;
  const observer=new ResizeObserver(([entry])=>measure({width:entry.contentRect.width,height:entry.contentRect.height}));
  observer.observe(stage.current);return ()=>observer.disconnect();
 },[]);
 const scale=Math.max(.0001,Math.min((bounds.width-56)/e.width,(bounds.height-64)/e.height));
 function start(event:React.PointerEvent<HTMLElement>,side:string){
  if(disabled||event.button!==0)return;
  event.currentTarget.setPointerCapture(event.pointerId);
  drag.current={side,extent:e,x:event.clientX,y:event.clientY,scale};
 }
 function move(side:string,source:Expansion,dx:number,dy:number){
  if(disabled)return;
  const extent=dragExtent(s,source,layout.ratio,side,dx,dy);
  change({...layout,extent,anchor:-1,factor:side==="move"?layout.factor:0});
 }
 return <>
 <div className="it-line"><span>原图 {s.width} × {s.height}</span><span>输出 <b>{e.width} × {e.height}</b> px</span></div>
 <div className="it-stage" ref={stage} onPointerMove={event=>{const d=drag.current;if(d&&(event.buttons&1))move(d.side,d.extent,(event.clientX-d.x)/d.scale,(event.clientY-d.y)/d.scale);}} onPointerUp={()=>drag.current=null} onPointerCancel={()=>drag.current=null} onLostPointerCapture={()=>drag.current=null}>
 <div className="it-sheet" style={{width:e.width*scale,height:e.height*scale}}>
 <img className="it-movable" src={src} alt="新产品原图" draggable={false} style={{position:"absolute",width:s.width*scale,height:s.height*scale,left:e.offsetX*scale,top:e.offsetY*scale}} onPointerDown={ev=>start(ev,"move")}/>
 {Object.entries(handles).map(([side,label])=><button type="button" key={side} className="it-edge" disabled={disabled} aria-label={"拖动"+label+"边框"} style={{left:side.includes("w")?0:side.includes("e")?"100%":"50%",top:side.includes("n")?0:side.includes("s")?"100%":"50%",cursor:side+"-resize"}} onPointerDown={ev=>start(ev,side)} onKeyDown={ev=>{
 const step=ev.shiftKey?10:1;
 if(ev.key.startsWith("Arrow")){ev.preventDefault();move(side,e,ev.key==="ArrowLeft"?-step:ev.key==="ArrowRight"?step:0,ev.key==="ArrowUp"?-step:ev.key==="ArrowDown"?step:0);}
 }}/>)}
 </div></div>
 <div className="it-line"><span>拖动原图定位，拖动边框扩展</span><span>左 {m.left}　右 {m.right}　上 {m.top}　下 {m.bottom} px</span></div>
 </>;
}
function PixelInput({label,value,min=0,update}:{label:string;value:number;min?:number;update:(n:number)=>void}){
 return <label>{label}<input type="number" aria-label={label+"像素"} min={min} max={16000} step={1} key={value} defaultValue={value} onKeyDown={ev=>{if(ev.key==="Enter")ev.currentTarget.blur();}} onBlur={ev=>{
 const field=ev.currentTarget,n=Number.isFinite(field.valueAsNumber)?Math.max(min,clampPixel(field.valueAsNumber,16000)):value;
 field.value=String(n);if(n!==value)update(n);
 }}/></label>;
}
export function ExtentControls({size:s,layout,change,disabled}:Props){
 const {extent:e,ratio,factor,anchor}=layout;
 function apply(r:Preset,f:number,a=anchor<0?4:anchor){
  change({ratio:r,factor:f,anchor:a,extent:e?presetExtent(s,r,f,a):undefined});
 }
 function manual(m:Margins){change({...layout,extent:withMargins(s,m),ratio:"自定义",factor:0,anchor:-1});}
 const m=e?margins(s,e):undefined;
 const selected=e?labels.findIndex((_,i)=>{const p=positioned(s,e,i);return p.offsetX===e.offsetX&&p.offsetY===e.offsetY;}):-1;
 return <fieldset className="it-options" disabled={disabled}>
 <div className="it-line"><b>画布比例</b><button type="button" onClick={()=>apply("原比例",1.5,4)}>重置</button></div>
 <div className="it-ratios">{presets.map(r=><button type="button" key={r} aria-pressed={r===ratio} onClick={()=>r==="自定义"?change({...layout,ratio:r}):apply(r,factor||1.5)}>{r}</button>)}</div>
 {e&&m&&ratio==="自定义"&&<div className="it-fields"><PixelInput label="输出宽度" value={e.width} min={s.width} update={width=>change({...layout,extent:anchor<0?{...e,width,offsetX:Math.min(width-s.width,e.offsetX)}:positioned(s,{...e,width},anchor),factor:0})}/><PixelInput label="输出高度" value={e.height} min={s.height} update={height=>change({...layout,extent:anchor<0?{...e,height,offsetY:Math.min(height-s.height,e.offsetY)}:positioned(s,{...e,height},anchor),factor:0})}/></div>}
 <div className="it-line"><b>扩图倍数</b><span>{factor?factor+"×":"手动调整"}</span></div>
 <div className="it-scale"><input aria-label="扩图倍数" type="range" min={1} max={3} step={.05} value={factor||Math.min(3,e?Math.min(e.width/s.width,e.height/s.height):1)} onChange={ev=>apply(ratio,+ev.target.value)}/>{[1.2,1.5,2].map(n=><button type="button" key={n} aria-pressed={factor===n} onClick={()=>apply(ratio,n)}>{n}×</button>)}</div>
 <div className="it-position"><div className="it-anchors">{labels.map((t,i)=><button type="button" key={t} title={t} aria-label={"原图"+t} aria-pressed={(anchor<0?selected:anchor)===i} onClick={()=>change({...layout,anchor:i,extent:e?positioned(s,e,i):undefined})}>{"↖↑↗←●→↙↓↘"[i]}</button>)}</div>
 <div><b>原图位置</b><p>棋盘格区域由 AI 补全，原图像素保留。{e?"":"可先选比例，再上传图片。"}</p></div></div>
 {e&&m&&<details><summary>四边精调（px）</summary><p>输入后按回车或离开输入框，自动切换至自定义比例。</p><div className="it-fields">{(Object.keys(sides) as (keyof Margins)[]).map(k=><PixelInput key={k} label={sides[k]} value={m[k]} update={value=>manual({...m,[k]:value})}/>)}</div></details>}
 </fieldset>;
}

export default function ExpandEditor({src,onCancel,onConfirm}:{src:string;onCancel:()=>void;onConfirm:(extent:Expansion)=>void|boolean|Promise<void|boolean>}){
 const [size,setSize]=useState<PixelSize>(),[layout,change]=useState<Layout>(startingLayout),[busy,setBusy]=useState(false),[error,fail]=useState("");
 useEffect(()=>{const img=new Image();img.onload=()=>{const s={width:img.naturalWidth,height:img.naturalHeight};setSize(s);change({...startingLayout,extent:presetExtent(s,"原比例",1.5)});};img.onerror=()=>fail("图片无法读取，请重新选择");img.src=src;return ()=>{img.onload=img.onerror=null;};},[src]);
 const issue=size&&layout.extent?extentIssue(size,layout.extent):error;
 const props={layout,size:size!,disabled:busy,change};
 return <Dialog open onOpenChange={value=>{if(!value&&!busy)onCancel();}}><DialogContent className="p-portal it-expand-dialog">
 <div className="it-line"><DialogTitle>扩展画面</DialogTitle><Button size="icon" variant="ghost" aria-label="取消扩图" disabled={busy} onClick={onCancel}><X size="md"/></Button></div>
 <DialogDescription>调整原图位置与画布大小，扩图结果将保存为新版本。</DialogDescription>
 {size&&layout.extent?<div className="it-dialog-layout"><div><ExtentCanvas src={src} {...props}/></div><div><ExtentControls {...props}/></div></div>:!error&&<p>正在读取图片…</p>}
 {issue&&<p role="alert">{issue}</p>}
 <div className="it-line"><Button variant="outline" disabled={busy} onClick={onCancel}>取消</Button><Button disabled={!layout.extent||busy||!!issue} onClick={async()=>{if(!layout.extent)return;setBusy(true);try{await onConfirm(layout.extent);}catch{/* 工作台保留范围并提示提交错误 */}finally{setBusy(false);}}}>{busy?"正在提交…":"开始扩图"}</Button></div>
 </DialogContent></Dialog>;
}
