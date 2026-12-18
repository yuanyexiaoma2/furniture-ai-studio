const allowedTypes:Record<string,string>={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"};

/** 从剪贴板事件提取支持的实拍/参考图片文件（JPG / PNG / WEBP）。 */
export function clipboardImageFiles(data:DataTransfer|null|undefined):File[]{
 if(!data)return [];
 const files:File[]=[];
 const items=Array.from(data.items??[]);
 for(const item of items){
  if(item.kind!=="file"||!allowedTypes[item.type])continue;
  const raw=item.getAsFile();
  if(!raw||!raw.size)continue;
  const ext=allowedTypes[item.type];
  const name=raw.name&&raw.name!=="image.png"?raw.name:`粘贴图片-${files.length+1}.${ext}`;
  files.push(raw.name===name?raw:new File([raw],name,{type:raw.type,lastModified:raw.lastModified||Date.now()}));
 }
 if(!files.length&&data.files?.length){
  for(const raw of Array.from(data.files)){
   if(!allowedTypes[raw.type]||!raw.size)continue;
   files.push(raw);
  }
 }
 return files;
}
