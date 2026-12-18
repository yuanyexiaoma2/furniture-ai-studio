"use client";
import {useEffect,useRef,useState} from "react";
import type {Layer} from "@/lib/delivery";
import {Button} from "./ui/button";
import {toast} from "sonner";

function render(canvas:HTMLCanvasElement,img:HTMLImageElement,layers:Layer[]){
 const ctx=canvas.getContext("2d")!;
 const w=canvas.width=img.naturalWidth,h=canvas.height=img.naturalHeight;
 const unit=Math.min(w,h)/100;
 ctx.drawImage(img,0,0);
 for(const a of layers){
  ctx.save();ctx.translate(a.x*w/100,a.y*h/100);ctx.rotate(a.angle*Math.PI/180);
  ctx.fillStyle=ctx.strokeStyle=a.color;
  const scale=a.size*unit,half=a.length*unit/2;
  ctx.font=(a.bold?"bold ":"")+scale+'px "'+a.font+'"';
  ctx.textBaseline="middle";ctx.textAlign="center";ctx.letterSpacing=(a.spacing*unit)+"px";
  if(a.kind!=="text"){
   ctx.lineWidth=Math.max(unit*.22,scale*.045);ctx.lineJoin="round";ctx.beginPath();
   ctx.moveTo(-half,0);ctx.lineTo(half,0);
   for(const sign of a.kind==="dimension"?[-1,1]:[1]){
    const tip=Math.min(half*.45,scale*.38);
    ctx.moveTo(sign*(half-tip),-tip*.55);ctx.lineTo(sign*half,0);ctx.lineTo(sign*(half-tip),tip*.55);
   }
   ctx.stroke();
  }
  const lines=a.text.split("\n");
  lines.forEach((t,i)=>ctx.fillText(t,0,(i-(lines.length-1)/2)*scale*1.16-(a.kind==="text"?0:scale*.88)));
  ctx.restore();
 }
}
export function ArtworkEditor({base,initial,busy,save,onDraft}:{base:string;initial:Layer[];onDraft:(layers:Layer[])=>void;busy:boolean;save:(f:File,layers:Layer[])=>Promise<void>}){
 const [items,setItems]=useState<Layer[]>(initial),[which,pick]=useState(0),[visible,show]=useState(true);
 const [img,load]=useState<HTMLImageElement>(),canvas=useRef<HTMLCanvasElement>(null),drag=useRef<{i:number;dx:number;dy:number}|null>(null);
 const selected=items[which];
 function set(next:Layer[]){setItems(next);onDraft(next);}
 useEffect(()=>{const el=new Image();el.onload=()=>load(el);el.onerror=()=>toast.error("读取底图失败，请重新打开");el.src="/api/assets/"+base;return ()=>{el.onload=el.onerror=null;};},[base]);
 useEffect(()=>{if(img&&canvas.current)render(canvas.current,img,visible?items:[]);},[img,items,visible]);
 function update(patch:Partial<Layer>,index=which){set(items.map((l,i)=>i===index?{...l,...patch}:l));}
 function add(kind:Layer["kind"]){
  pick(items.length);show(true);
  set([...items,{kind,text:kind==="text"?"点击修改标题":kind==="dimension"?"尺寸":"",font:"Georgia",size:kind==="text"?6:4,x:50,y:12+items.length*10%75,color:"#352a20",length:42,angle:0,bold:false,spacing:0}]);
 }
 function point(e:React.PointerEvent<HTMLCanvasElement>){
  const r=e.currentTarget.getBoundingClientRect();return {x:(e.clientX-r.left)/r.width*100,y:(e.clientY-r.top)/r.height*100};
 }
 function slider(label:string,field:"size"|"length"|"angle"|"spacing"|"x"|"y",min:number,max:number,step=1){
  return <label>{label} <output>{selected[field]}</output><input type="range" min={min} max={max} step={step} value={selected[field]} onChange={e=>update({[field]:Number(e.target.value)})}/></label>;
 }
 return <div className="prod-editor">
 <div className="prod-stage"><canvas ref={canvas} aria-label="排版预览，拖动文字和标注调整位置" onPointerDown={e=>{
  if(!visible||!items.length)return;
  const p=point(e),near=items.map((l,i)=>({i,d:Math.hypot(l.x-p.x,l.y-p.y)})).sort((a,b)=>a.d-b.d)[0];
  const i=near.d<7?near.i:which;pick(i);
  drag.current={i,dx:items[i].x-p.x,dy:items[i].y-p.y};e.currentTarget.setPointerCapture(e.pointerId);
 }} onPointerMove={e=>{if(!drag.current)return;const p=point(e),{i,dx,dy}=drag.current,clamp=(v:number)=>Math.min(100,Math.max(0,Math.round(v)));update({x:clamp(p.x+dx),y:clamp(p.y+dy)},i);}} onLostPointerCapture={()=>drag.current=null}/></div>
 <aside><div className="prod-row">{(["text","arrow","dimension"] as const).map((kind,i)=><Button size="sm" variant="outline" key={kind} disabled={items.length>=40} onClick={()=>add(kind)}>{["＋ 文字","箭头","尺寸线"][i]}</Button>)}</div>
 <p>选中图层后在图片上拖动，可随时查看底图。</p>
 {selected&&<>
 <select aria-label="当前图层" value={which} onChange={e=>pick(+e.target.value)}>{items.map((v,i)=><option key={i} value={i}>{i+1} · {v.text.slice(0,22)||"标注线"}</option>)}</select>
 <textarea aria-label="文案" placeholder="输入文字，支持换行" value={selected.text} maxLength={500} onChange={e=>update({text:e.target.value})}/>
 <div className="prod-row"><select aria-label="字体" value={selected.font} onChange={e=>update({font:e.target.value})}>{["Georgia","Arial","Microsoft YaHei","Times New Roman","Verdana"].map(f=><option key={f} value={f}>{f==="Microsoft YaHei"?"微软雅黑":f}</option>)}</select>
 <input aria-label="字色" type="color" value={selected.color} onChange={e=>update({color:e.target.value})}/>
 <label><input type="checkbox" checked={selected.bold} onChange={e=>update({bold:e.target.checked})}/> 加粗</label></div>
 <div className="prod-sliders">{slider("字号","size",1,18,.1)}{slider("字距","spacing",-1,3,.05)}{slider("水平","x",0,100)}{slider("垂直","y",0,100)}{slider("旋转","angle",-180,180)}{selected.kind!=="text"&&slider("长度","length",5,100)}</div>
 <div className="prod-row"><Button size="sm" variant="outline" onClick={()=>show(!visible)}>{visible?"隐藏图层":"显示图层"}</Button><Button variant="ghost" size="sm" onClick={()=>{set(items.filter((_,i)=>which!==i));pick(0);}}>删除图层</Button></div></>}
 <Button disabled={!visible||!img||!items.length||busy} onClick={()=>canvas.current?.toBlob(blob=>{if(!blob||blob.size>30*1024*1024)return toast.error("排版文件过大或无法导出");void save(new File([blob],"排版.png",{type:"image/png"}),items);},"image/png")}>{busy?"保存中…":"保存排版新版本"}</Button>
 </aside></div>;
}