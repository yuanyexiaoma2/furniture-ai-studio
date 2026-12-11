import "dotenv/config";
import {db} from "../src/lib/db";
import {configureStudioModels} from "../src/lib/configure-studio-models";
import {configureTask14Models} from "../src/lib/configure-task14-models";
try{
 const ids=process.argv.slice(2);
 const rows=ids.length&&ids.every(id=>id.startsWith("agent-"))?await configureTask14Models(ids):await configureStudioModels(ids);
 console.log(JSON.stringify(rows,null,2));console.log("模型目录已更新，未调用付费接口。");
}finally{await db.$disconnect();}
