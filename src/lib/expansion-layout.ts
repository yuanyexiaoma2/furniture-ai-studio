import {validateExpansion,type Expansion} from "./expansion-rules";

export type PixelSize={width:number;height:number};
export const presets=["原比例","1:1","4:3","3:4","4:5","5:4","16:9","9:16","自定义"] as const;
export type Preset=typeof presets[number];
export type Margins={left:number;right:number;top:number;bottom:number};
export const clampPixel=(x:number,max:number)=>Math.max(0,Math.min(max,Math.round(x)));
export function margins(s:PixelSize,e:Expansion):Margins{
 return {left:e.offsetX,top:e.offsetY,right:e.width-e.offsetX-s.width,bottom:e.height-e.offsetY-s.height};
}
export function withMargins(s:PixelSize,m:Margins):Expansion{
 return {width:s.width+m.left+m.right,height:s.height+m.top+m.bottom,offsetX:m.left,offsetY:m.top};
}
export function positioned(s:PixelSize,size:PixelSize,index=4):Expansion{
 return {...size,offsetX:Math.round((size.width-s.width)*(index%3)/2),offsetY:Math.round((size.height-s.height)*Math.floor(index/3)/2)};
}
export function lockedSize(s:PixelSize,ratio:Preset,w:number,h:number):PixelSize{
 w=Math.max(s.width,Math.round(w));h=Math.max(s.height,Math.round(h));
 if(ratio==="自定义")return {width:w,height:h};
 if(ratio==="原比例"){
  const scale=Math.max(w/s.width,h/s.height);
  return {width:Math.round(s.width*scale),height:Math.round(s.height*scale)};
 }
 const [a,b]=ratio.split(":").map(Number),k=Math.ceil(Math.max(w/a,h/b));
 return {width:a*k,height:b*k};
}
export function presetExtent(s:PixelSize,ratio:Preset,factor:number,anchor=4){
 return positioned(s,lockedSize(s,ratio,s.width*factor,s.height*factor),anchor);
}
export function extentIssue(s:PixelSize,e:Expansion){
 if(e.width>16000||e.height>16000)return "画布单边不能超过 16000 px，请缩小范围";
 try{validateExpansion(e,s);return "";}catch(err){return err instanceof Error?err.message:"请调整扩图范围";}
}
// 鼠标位移只按按下时的比例换算，限制原图始终完整可见。
export function dragExtent(s:PixelSize,e:Expansion,ratio:Preset,side:string,dx:number,dy:number):Expansion{
 if(side==="move")return {...e,offsetX:clampPixel(e.offsetX+dx,e.width-s.width),offsetY:clampPixel(e.offsetY+dy,e.height-s.height)};
 const m=margins(s,e);
 if(side.includes("w"))m.left=clampPixel(m.left-dx,16000-s.width-m.right);
 if(side.includes("e"))m.right=clampPixel(m.right+dx,16000-s.width-m.left);
 if(side.includes("n"))m.top=clampPixel(m.top-dy,16000-s.height-m.bottom);
 if(side.includes("s"))m.bottom=clampPixel(m.bottom+dy,16000-s.height-m.top);
 const free=withMargins(s,m);
 if(ratio==="自定义")return free;
 const size=lockedSize(s,ratio,side==="n"||side==="s"?s.width:free.width,side==="w"||side==="e"?s.height:free.height);
 const x=side.includes("w")?size.width-s.width-m.right:side.includes("e")?m.left:e.offsetX+(size.width-e.width)/2;
 const y=side.includes("n")?size.height-s.height-m.bottom:side.includes("s")?m.top:e.offsetY+(size.height-e.height)/2;
 return {...size,offsetX:clampPixel(x,size.width-s.width),offsetY:clampPixel(y,size.height-s.height)};
}