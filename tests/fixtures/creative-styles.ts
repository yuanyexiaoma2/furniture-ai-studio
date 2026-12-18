import {readFileSync} from "node:fs";
import {resolve} from "node:path";

// 按 Next 页面清单的顺序加载样式，避免文件名排序让 React Flow 覆盖工作台布局。
export function creativeStyles(){
 const dist=process.env.AGENT_TEST_DIST==="1"?".next-agent-test":".next";
 const manifest=readFileSync(resolve(dist,"server/app/(creative)/workspace/page_client-reference-manifest.js"),"utf8");
 const entries=manifest.match(/"entryCSSFiles":(\{.*?\}),"entryJSFiles":/);
 if(!entries)throw Error("请先构建工作台并检查样式清单");
 const paths=JSON.parse(entries[1])["[project]/src/app/(creative)/workspace/page"] as {path:string}[];
 return paths.map(({path})=>readFileSync(resolve(dist,path),"utf8")).join("\n");
}
