// T03: source-health registry skeleton. Pure/in-memory, no network/DB.
// A failed/stale source is BLOCKED, never "no news".
export function createRegistry(){const m=new Map();return{
 register({id,kind,staleAfterMs}){if(!id||!kind||!(staleAfterMs>0))throw new TypeError("id/kind/staleAfterMs required");if(m.has(id))throw new Error(`duplicate source ${id}`);m.set(id,{id,kind,staleAfterMs,lastSuccessAt:null,lastFailureAt:null,lastError:null,consecutiveFailures:0});},
 success(id,at=new Date()){const s=must(m,id);s.lastSuccessAt=at;s.consecutiveFailures=0;s.lastError=null;},
 failure(id,err,at=new Date()){const s=must(m,id);s.lastFailureAt=at;s.consecutiveFailures++;s.lastError=String(err?.message||err||"unknown");},
 status(id,now=new Date()){const s=must(m,id);
   if(!s.lastSuccessAt)return{...pub(s),status:"BLOCKED",reason:s.lastError?"never_succeeded":"never_ran"};
   if(s.lastFailureAt&&s.lastFailureAt>s.lastSuccessAt)return{...pub(s),status:"BLOCKED",reason:`failing:${s.lastError}`};
   if(now-s.lastSuccessAt>s.staleAfterMs)return{...pub(s),status:"BLOCKED",reason:"stale"};
   return{...pub(s),status:"PASS",reason:"fresh"};},
 snapshot(now=new Date()){return[...m.keys()].map(id=>this.status(id,now));}
};}
function must(m,id){const s=m.get(id);if(!s)throw new Error(`unknown source ${id}`);return s;}
function pub(s){return{id:s.id,kind:s.kind,lastSuccessAt:s.lastSuccessAt?.toISOString()??null,lastFailureAt:s.lastFailureAt?.toISOString()??null,consecutiveFailures:s.consecutiveFailures};}
