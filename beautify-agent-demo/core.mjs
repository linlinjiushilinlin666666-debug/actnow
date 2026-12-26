// 作品美化 Agent 试稿 demo 核心（纯函数，可测）
export const THEMES={
  dark:{bg:'#10131a',card:'#1b2030',text:'#eef1f8',muted:'#9aa3b8',accent:'#37e08b'},
  light:{bg:'#f6f3ec',card:'#ffffff',text:'#22252d',muted:'#6b7280',accent:'#c96f2e'},
  neon:{bg:'#0b0620',card:'#1a0f3a',text:'#f2ecff',muted:'#b3a6e8',accent:'#ff4fd8'},
  ink:{bg:'#f2efe6',card:'#fdfbf5',text:'#1c1a16',muted:'#7a7466',accent:'#8c2f2f'},
};
export function parseWork(json){
  let o; try{o=typeof json==='string'?JSON.parse(json):json;}catch(e){return{ok:false,error:'JSON 解析失败: '+e.message};}
  if(!o||typeof o!=='object')return{ok:false,error:'设定须为 JSON 对象'};
  if(!o.title)return{ok:false,error:'缺少 title'};
  return{ok:true,work:{
    title:String(o.title),subtitle:String(o.subtitle||''),genre:String(o.genre||'未分类'),
    mood:String(o.mood||''),theme:THEMES[o.theme]?o.theme:'dark',
    accent:o.accent||null,
    characters:Array.isArray(o.characters)?o.characters.map(c=>({name:String(c.name||'角色'),role:String(c.role||''),desc:String(c.desc||'')})):[],
    chapters:Array.isArray(o.chapters)?o.chapters.map(c=>({title:String(c.title||'章节'),summary:String(c.summary||'')})):[],
    tags:Array.isArray(o.tags)?o.tags.map(String):[],
  }};
}
export function renderModel(work){
  const t={...THEMES[work.theme]}; if(work.accent)t.accent=work.accent;
  return{theme:t,title:work.title,subtitle:work.subtitle,genre:work.genre,mood:work.mood,
    tags:work.tags,characters:work.characters,chapters:work.chapters,
    heroSize:work.heroSize||34,cardRadius:work.cardRadius||16,spacing:work.spacing||14};
}
// 围绕问题重生成：只改相关维度，其余保留
export function regenerate(work,issue){
  const w=JSON.parse(JSON.stringify(work));
  switch(issue){
    case 'too-dark': w.theme='light'; break;
    case 'too-plain': w.theme='neon'; w.cardRadius=22; break;
    case 'title-weak': w.heroSize=44; w.subtitle=w.subtitle||w.genre+' · 精选'; break;
    case 'too-crowded': w.spacing=22; w.cardRadius=20; break;
    case 'accent': {const pool=['#37e08b','#ffb020','#4fa3ff','#ff4fd8','#ff6b4a'];
      const cur=pool.indexOf(w.accent); w.accent=pool[(cur+1)%pool.length]; break;}
    default: return{ok:false,error:'未知问题: '+issue};
  }
  return{ok:true,work:w};
}
// 局部修改：path 如 title / subtitle / characters.0.desc / chapters.1.summary / theme
export function localEdit(work,path,value){
  const w=JSON.parse(JSON.stringify(work)); const parts=String(path).split('.');
  let cur=w; for(let i=0;i<parts.length-1;i++){cur=cur[parts[i]]; if(cur==null)return{ok:false,error:'路径不存在: '+path};}
  const last=parts[parts.length-1]; if(!(last in cur))return{ok:false,error:'路径不存在: '+path};
  cur[last]=value; return{ok:true,work:w};
}
export class History{
  constructor(init){this.stack=[JSON.parse(JSON.stringify(init))];this.i=0;}
  push(v){this.stack=this.stack.slice(0,this.i+1);this.stack.push(JSON.parse(JSON.stringify(v)));this.i++;}
  undo(){if(this.i>0)this.i--;return JSON.parse(JSON.stringify(this.stack[this.i]));}
  redo(){if(this.i<this.stack.length-1)this.i++;return JSON.parse(JSON.stringify(this.stack[this.i]));}
  get canUndo(){return this.i>0;} get canRedo(){return this.i<this.stack.length-1;}
}
export const SAMPLE={title:'夜班守则',subtitle:'诸天版 · 第一卷',genre:'悬疑',mood:'冷峻克制',theme:'dark',
  tags:['悬疑','诸天','夜班'],characters:[{name:'林夜',role:'主角',desc:'夜班保安，眼神疲惫但钉得住事'},{name:'苏青',role:'搭档',desc:'浅绿新中式，团扇不离手'}],
  chapters:[{title:'第一章 值班表',summary:'多出一行没人写的名字'},{title:'第二章 监控盲区',summary:'三分钟空白录像'}]};
