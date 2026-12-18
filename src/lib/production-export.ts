import "server-only";
import sharp from "sharp";
import {z} from "zod";
import {packSnapshot} from "./image-packs";
import {orderedShots,chooseImages,filePart,versionName} from "./delivery";
import {buildZip} from "./zip";
import {readObject} from "./storage";
import {db} from "./db";
import {StudioError} from "./studio-error";

const options=z.object({
 mode:z.enum(["latest","all","selected","final","original","pair"]),
 format:z.enum(["png","jpg"]),size:z.enum(["original","2K","4K"]),
 order:z.array(z.string().max(100)),ids:z.array(z.string().max(100)),preview:z.boolean()
});
export async function productionExport(productId:string,raw:unknown){
 const opt=options.parse(raw),pack=await packSnapshot(productId);
 const slots=orderedShots(pack.slots,opt.order);
 const list=chooseImages(slots,opt.mode,opt.ids);
 if(!list.length)throw new StudioError("当前范围没有可下载的图片");
 if(opt.mode!=="selected"&&list.map(r=>r.id).join(",")!==opt.ids.join(","))throw new StudioError("版本已变化，请刷新后核对再导出",409);
 if(opt.mode==="selected"&&list.length!==new Set(opt.ids).size)throw new StudioError("所选图片已变化，请重新选择",409);
 const assets=await db.asset.findMany({where:{productId,type:"generated",deletedAt:null,id:{in:list.map(i=>i.id)}}});
 const files:{name:string;bytes:Buffer}[]=[],images=[],tiles:sharp.OverlayOptions[]=[];
 const columns=Math.min(4,Math.ceil(Math.sqrt(list.length))),tile=Math.min(640,Math.floor(8000/Math.ceil(list.length/columns)));
 const sku=filePart(pack.sku);
 let total=0;
 for(const [i,{job,id,slot,version}] of list.entries()){
  const asset=assets.find(a=>a.id===id);
  if(!asset||job.status!=="success")throw new StudioError("图片已失效，请刷新后重试",409);
  const {bytes}=await readObject(asset.storageKey);
  const img=sharp(bytes).rotate();
  if(opt.preview)tiles.push({input:await img.clone().resize(tile-12,tile-12,{fit:"contain",background:"#faf8f4"}).png().toBuffer(),left:6+i%columns*tile,top:6+Math.floor(i/columns)*tile});
  if(opt.size!=="original"){const n=opt.size==="4K"?4096:2048;img.resize(n,n,{fit:"inside"});}
  const out=await (opt.format==="jpg"?img.flatten({background:"#fff"}).jpeg({quality:95}):img.png()).toBuffer({resolveWithObject:true});
  total+=out.data.length;
  if(total>450*1024*1024)throw new StudioError("压缩包过大，请分批勾选导出");
  const filename=[sku,String(slots.indexOf(slot)+1).padStart(2,"0"),filePart(slot.name),"V"+version,versionName(job)].join("_")+"."+opt.format;
  files.push({name:filename,bytes:out.data});
  images.push({filename,slotId:slot.id,slotName:slot.name,assetId:id,jobId:job.id,sourceAssetId:job.input.sourceAssetId,provider:job.provider,model:job.model,fallback:job.fallback,width:out.info.width,height:out.info.height,goal:job.input.sceneIntent??slot.goal,costUsd:job.costUsd,costEstimated:job.costEstimated,credits:job.credits,generatedAt:job.createdAt});
 }
 if(opt.preview)files.push({name:"整套预览.jpg",bytes:await sharp({create:{width:columns*tile,height:Math.ceil(list.length/columns)*tile,channels:3,background:"#faf8f4"}}).composite(tiles).jpeg({quality:92}).toBuffer()});
 files.push({name:"manifest.json",bytes:Buffer.from(JSON.stringify({sku:pack.sku,packId:pack.packId,exportedAt:new Date(),mode:opt.mode,images},null,2))});
 return new Response(new Uint8Array(buildZip(files)),{headers:{"Content-Type":"application/zip","Cache-Control":"private, no-store","Content-Disposition":"attachment; filename*=UTF-8''"+encodeURIComponent(sku+".zip")}});
}