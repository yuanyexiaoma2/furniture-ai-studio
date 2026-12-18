// 前后端共用默认几何，保证 Agent 看到的位置与未保存的画布一致。
export function canvasGridPosition(index:number,columns=3){return {x:24+index%columns*260,y:30+Math.floor(index/columns)*270};}
export function canvasGridSize(count:number,columns=3){return {width:Math.max(columns===2?540:288,Math.min(count,columns)*260+28),height:Math.max(280,Math.ceil(count/columns)*270+30)};}

export function frameGrid(){
 let x=0,y=0,row=0,index=0;
 return (size:{width:number;height:number})=>{
  if(index++===3){index=1;x=0;y+=row+76;row=0;}
  const position={x,y};x+=size.width+52;row=Math.max(row,size.height);
  return position;
 };
}
