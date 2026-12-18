import {studioError,studioUser,StudioError} from "@/lib/studio-api";
import {db} from "@/lib/db";
import {productionExport} from "@/lib/production-export";
import {saveLocalVersion,saveProductionChange} from "@/lib/post-production";
type Context={params:Promise<{id:string}>};
export async function GET(req:Request){
 try{
  const user=await studioUser(req);
  const rows=await db.studioLibraryEntry.findMany({where:{kind:"suite_template",data:{path:["ownerId"],equals:user.id}},orderBy:{updatedAt:"desc"}});
  return Response.json(rows.map(r=>({id:r.id,name:r.name,...r.data as object})),{headers:{"Cache-Control":"private, no-store"}});
 }catch(e){return studioError(e,"读取整套模板失败");}
}
export async function POST(req:Request,ctx:Context){
 try{
  const {id}=await ctx.params;
  const exporting=new URL(req.url).searchParams.get("export")==="1";
  const user=await studioUser(req,!exporting);
  if(exporting)return await productionExport(id,await req.json());
  if(Number(req.headers.get("content-length"))>31*1024*1024)throw new StudioError("成品图片请控制在 30MB 内");
  return Response.json(req.headers.get("content-type")?.startsWith("multipart/form-data")?await saveLocalVersion(id,user.id,await req.formData()):await saveProductionChange(id,user.id,await req.json()));
 }catch(e){return studioError(e,"图包处理失败，请检查图片和存储服务后重试");}
}