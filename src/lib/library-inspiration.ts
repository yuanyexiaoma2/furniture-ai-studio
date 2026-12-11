import {patternSchema,retrievePatterns,type VisualPattern} from "./visual-plan-rules";

const visualTypes = new Set(["scene_pattern", "selling_point_pattern", "case"]);
const words = (text:string) => text.toLowerCase().match(/[\p{Script=Han}]+|[a-z0-9]+/gu) ?? [];
// 指代、上传和交付要求没有描述使用场景。保留具体空间、动作和取景词。
const genericPhrases = /(?:当前|这款|本次|本)?(?:商品|产品)|家具|项目素材库|素材库|参考图|电商场景图|场景图|每张图|每张|(?:做|出|生成)[一二两三四五六七八九十\d]+张|画面|策划|原有结构|比例|参考|借鉴/gu;
const cues = (text:string) => words(text).flatMap(word => {
 const letters = [...word];
 if (!/^\p{Script=Han}/u.test(word)) return word.length >= 4 ? [word] : [];
 return letters.flatMap((_,i) => i+2 < letters.length ? [letters.slice(i,i+3).join("")] : []);
});

function visualText(value:unknown):string[] {
 if (typeof value === "string") return [value];
 if (!value || typeof value !== "object") return [];
 return Object.entries(value).flatMap(([key,item]) =>
  /^(originalImageRefs?|sku|imageUrl|filename|path|source\w*|referenceUsage)$/i.test(key) ? [] : visualText(item));
}

export function libraryPhotoId(entry:VisualPattern) {
 const id = entry.content.originalImageRef;
 return visualTypes.has(entry.type) && typeof id === "string" && id.trim() ? id : undefined;
}

export function retrieveInspiration(rows:unknown[],category:string,topics:string[],intent:string[]) {
 const eligible = rows.flatMap(row => {
  const parsed = patternSchema.safeParse(row);
  return parsed.success && !parsed.data.is_sample && parsed.data.status === "ready" ? [parsed.data] : [];
 });
 const categoryPool = retrievePatterns(eligible,category,topics).entries;
 const categoryIds = new Set(categoryPool.map(entry => entry.id));
 const direct = new Set(intent.flatMap(text => cues(text.replace(genericPhrases," "))));
 const inferred = new Set(topics.flatMap(text => cues(text.replace(genericPhrases," "))));

 const candidates = eligible.filter(entry => visualTypes.has(entry.type)).map(entry => {
  const nearby = categoryIds.has(entry.id);
  const terms = new Set(cues([entry.name,...entry.sellingPoints,...visualText(entry.content)].join(" ")));
  const directHits = [...direct].filter(cue => terms.has(cue)).length;
  const inferredHits = [...inferred].filter(cue => terms.has(cue) && !direct.has(cue)).length;
  const score = 3 * Math.min(directHits,10) + 2 * Math.min(inferredHits,10) + (nearby ? 8 : 0);
  return {entry,nearby,score,relevant:directHits>=2 || inferredHits>=2};
 }).filter(item => item.nearby || item.relevant).sort((a,b) => b.score-a.score || a.entry.id.localeCompare(b.entry.id));
 const visual = candidates.slice(0,8);
 for (const item of candidates) {
  if (visual.length >= 12) break;
  if (item.nearby && !visual.includes(item)) visual.push(item);
 }
 const entries = [...visual.map(item => item.entry),...categoryPool.filter(entry => !visualTypes.has(entry.type)).slice(0,4)];
 return {
  entries,
  note: entries.length
   ? "检索到可选的画面灵感，按本商品实际用途决定是否采用"
   : "可根据商品实拍、已知用途和本次目标独立策划",
 };
}

// 图片编号严格对应送给策划模型的顺序，素材图从不进入图位的出图引用列表。
export function planningImageManifest(
 productIds:string[],
 userReferences:{assetId:string;purpose?:string}[],
 librarySources:{entryId:string;assetId?:string}[],
 libraryPhotoLimit=4,
) {
 const product = productIds.map(assetId => ({assetId,role:"product" as const}));
 const user = userReferences.map(ref => ({...ref,role:"user_reference" as const}));
 const seen = new Set([...product,...user].map(image => image.assetId));
 const library = librarySources.flatMap(({entryId,assetId}) => {
  if (!assetId || seen.has(assetId) || seen.size >= 10) return [];
  seen.add(assetId);
  return [{assetId,entryId,role:"library" as const}];
 }).slice(0,libraryPhotoLimit);
 return [...product,...user,...library].map((image,index) => ({...image,imageIndex:index+1}));
}
