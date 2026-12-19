import { $, h, toast } from '../ui/dom.js';
import { idbAdapter } from './idb.js';

// 폴더는 교안과 필기본의 입력 경로다. 폴더에는 쓰지 않는다.
export function mountSources(make){
  const area=$('#source-files'), status=$('#source-status'), pick=$('#folder-pick'), input=$('#folder-input'), details=$('#my-source');
  const key='study:root';let root=null, stack=[], token=0;
  const selected={pdf:0,ink:0};
  function cancelSelection(){selected.pdf++;selected.ink++;}
  document.addEventListener('ttak:input-reset',()=>{
    cancelSelection();
    if(area.childElementCount)status.textContent='교안 또는 필기본을 선택하세요.';
  });
  for(const role of ['pdf','ink'])$(`#${role}-file`).addEventListener('change',()=>{selected[role]++;});
  const supports=typeof window.showDirectoryPicker==='function';
  const fallback='webkitdirectory' in input&&'webkitRelativePath' in File.prototype;
  const btn=(label,act)=>h('button.btn.btn--small',{type:'button',onClick:async()=>{try{await act();}catch(e){if(e.name!=='AbortError')status.textContent='파일이나 폴더에 접근할 수 없어요. 위치와 권한을 확인하세요.';}}},label);
  function attach(file,role){
    const dt=new DataTransfer();dt.items.add(file);
    if(role==='pdf'){
      $('#tab-pdf').click();
      const name=file.name.replace(/\.pdf$/i,'');
      const m=name.match(/^(?:\d{4}[-.]\d\s*)?(.+?)\s+(?:week\s*(\d+)|(\d+)주차)/i);
      if(m&&!$('#course').value.trim()){
        $('#course').value=m[1];$('#week').value=m[2]||m[3];$('#course').dispatchEvent(new Event('input',{bubbles:true}));
      }
    }
    const field=$(`#${role}-file`);field.files=dt.files;field.dispatchEvent(new Event('change',{bubbles:true}));
    status.textContent=`${role==='pdf'?'교안':'필기본'} 선택 · ${file.name}`;
  }
  function rows(entries){
    area.replaceChildren();
    for(const item of entries.sort((a,b)=>a.name.localeCompare(b.name,'ko',{numeric:true}))){
      if(item.kind==='directory'){
        area.append(btn('폴더 · '+item.name,()=>browse([...stack,item])));continue;
      }
      const choose=async role=>{
        const id=token, selection=++selected[role];
        const file=await item.getFile();
        if(id===token&&selection===selected[role])attach(file,role);
      };
      area.append(h('div.source-file',h('span',item.name),btn('교안',()=>choose('pdf')),btn('필기본',()=>choose('ink'))));
    }
    if(!entries.length)area.append(h('p.hint','이 위치에 PDF가 없어요.'));
  }
  async function browse(trail,request=false){
    const id=++token,dir=trail.at(-1);
    const perm=await root.queryPermission({mode:'read'});
    if(perm!=='granted'&&(!request||await root.requestPermission({mode:'read'})!=='granted')){
      if(id!==token)return;
      status.textContent='폴더를 보려면 읽기 권한을 허용하세요.';area.replaceChildren(btn('다시 연결',()=>browse([root],true)));return;
    }
    const entries=[];
    for await(const item of dir.values())if(item.kind==='directory'||/\.pdf$/i.test(item.name))entries.push(item);
    if(id!==token)return;
    stack=trail;status.textContent='읽기 전용 · '+trail.map(x=>x.name).join(' / ');
    rows(entries);area.prepend(h('div.study-row',trail.length>1?btn('상위 폴더',()=>browse(trail.slice(0,-1))):null,btn('새로고침',()=>browse(trail))));
  }
  async function connect(){
    if(!supports)return input.click();
    const next=await window.showDirectoryPicker({mode:'read',id:'ttak-course'});
    await idbAdapter.put(key,next);root=next;$('#forget-folder').hidden=false;await browse([root]);
  }
  pick.hidden=!supports&&!fallback;pick.textContent=supports?'폴더 연결':'폴더 한 번 열기';
  pick.onclick=()=>connect().catch(e=>{if(e.name!=='AbortError')status.textContent='폴더 연결을 저장하지 못했어요. 아래에서 PDF를 직접 선택해 주세요.';});
  input.onchange=()=>{
    const items=Array.from(input.files).filter(f=>/\.pdf$/i.test(f.name)).map(f=>({name:f.webkitRelativePath||f.name,getFile:()=>f}));
    input.value='';token++;status.textContent='한 번만 열기 · PDF를 골라 주세요.';rows(items);
  };
  async function forget(){await idbAdapter.del(key);root=null;stack=[];token++;area.replaceChildren();status.textContent='폴더 연결만 해제했어요. 원본 파일은 그대로예요.';$('#forget-folder').hidden=true;}
  $('#forget-folder').onclick=()=>forget().catch(()=>toast('연결 해제에 실패했어요.'));
  document.addEventListener('ttak:wipe',()=>{
    $('#incoming-pdf').hidden=true;$('#incoming-pdf').replaceChildren();
    forget().catch(()=>toast('폴더 연결을 해제하지 못했어요.'));
  });
  details.ontoggle=async()=>{
    if(!details.open||area.childElementCount||!supports)return;
    try{const id=token;const dir=await idbAdapter.get(key);if(!dir||token!==id)return;root=dir;$('#forget-folder').hidden=false;await browse([root]);}
    catch{status.textContent='연결된 폴더를 읽을 수 없어요. 다시 선택해 주세요.';}
  };
  // 연동된 탐색기에서 열어도 기존 수업이나 입력을 자동 교체하지 않는다.
  window.launchQueue?.setConsumer((params)=>{
    const files=(params.files||[]).filter(x=>x.kind==='file'&&/\.pdf$/i.test(x.name));if(!files.length)return;
    const notice=$('#incoming-pdf');notice.hidden=false;
    notice.replaceChildren(btn(`탐색기에서 연 PDF ${files.length}개 · 수업에 넣기`,()=>{
      make();notice.hidden=true;token++;rows(files);details.open=true;status.textContent='열어 둔 PDF를 교안 또는 필기본으로 지정하세요.';
      requestAnimationFrame(()=>details.scrollIntoView({block:'center'}));
    }),btn('닫기',()=>{notice.hidden=true;notice.replaceChildren();}));
  });
}
