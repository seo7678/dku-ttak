// 탭 하나, 최근 문서 하나. 저장소를 쓸 수 없는 브라우저에서도 본래의 메모리 복구는 유지한다.
const slot='ttak.lesson.tab.v1';
const lifetime=12*60*60*1000;
let expiry;
function clear() {
  clearTimeout(expiry);
  try {sessionStorage.removeItem(slot);} catch { /* private browsing */ }
}
function schedule(until) {
  clearTimeout(expiry);
  expiry=setTimeout(clear, Math.max(0,until-Date.now()));
}
function current() {
  try {
    const raw=sessionStorage.getItem(slot);
    if(!raw)return null;
    const value=JSON.parse(raw);
    if(Number.isFinite(value.until) && value.until>Date.now() && value.until<=Date.now()+lifetime) {
      schedule(value.until);return value;
    }
  } catch { /* damaged or unavailable */ }
  clear();return null;
}
function profile({provider,model,route,effort,pageImages}) {
  return JSON.stringify([provider,model,route,effort,!!pageImages]);
}
async function identify(file) {
  try {
    const bytes=await crypto.subtle.digest('SHA-256',file instanceof Uint8Array ? file : await file.arrayBuffer());
    return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
  } catch {return null;}
}
function save({digest,profile,cache,scope,plan}) {
  // 보류 쪽은 번호만 기억한다. 검증한 해설처럼 취급하거나 응답 원문을 남기지 않는다.
  const pending=scope.indices.filter(n=>plan?.deferred?.has(n));
  if (!digest || (!cache.size && !pending.length) || !scope.indices.length)return false;
  const until=Date.now()+lifetime;
  try {
    sessionStorage.setItem(slot,JSON.stringify({digest,profile,until,indices:scope.indices,pending,records:[...cache]}));
    schedule(until);return true;
  } catch {return false;}
}
function load(digest,profile,count) {
  const saved=current();
  if(!saved || !digest || saved.digest!==digest || saved.profile!==profile)return null;
  const valid=n=>Number.isSafeInteger(n) && n>0 && n<=count;
  const {indices,records,pending=[]}=saved;
  if(!Array.isArray(indices) || !indices.length || !indices.every((n,i)=>valid(n) && (!i || indices[i-1]<n)) ||
    !Array.isArray(pending) || pending.length>indices.length || !pending.every((n,i)=>indices.includes(n) && (!i || pending[i-1]<n)) ||
    !Array.isArray(records) || (!records.length && !pending.length) || records.length>count ||
    !records.every(row=>Array.isArray(row) && valid(row[0]) && row[1]?.card?.slide===row[0] && Array.isArray(row[1].questions)))return null;
  return {indices,cache:new Map(records),...(pending.length?{deferred:new Set(pending)}:{})};
}
export const checkpoint={profile,identify,load,save,clear,current};
