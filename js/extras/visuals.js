import { $, h, toast } from '../ui/dom.js';
import { renderJpegPages } from '../ui/vendor.js';
import { idbAdapter } from './idb.js';

// 그림 선택은 진도선과 독립적이다. 지난주에서 가져온 쪽을 이번 주 PDF 번호로 바꾸지 않는다.
let selection, attached, active, revision = 0;
const prefix = 'visual:';
const expiry = () => new Date(Date.now()-7*86400000).toISOString();
const inline = image => `data:${image.mimeType};base64,${image.data}`;
export function notePictures(analysis, progress, base, ink, defaults, enabled, refresh) {
  const box = $('#note-visuals');
  box.hidden = !enabled || !base;
  if (box.hidden) return [];
  if (selection?.analysis !== analysis) {
    selection = {analysis, choices:new Map(), progress:-1};
    box.open = false;
  }
  const own = analysis.slides.filter(s=>!s.carriedFrom);
  const list = own.filter(s=>s.index<=progress);
  const kind = s => selection.choices.get(s.index) ?? (analysis.singleInk || defaults.includes(s.index) ? 'ink' : !s.text.trim() ? 'base' : 'none');
  if (selection.progress !== progress) {
    selection.progress = progress;
    const rows = $('#picture-pages');
    rows.replaceChildren();
    for (const [i,s] of list.entries()) {
      const select = h('select',{'aria-label':`${s.index}쪽 그림 선택`});
      select.add(new Option('글만','none'));
      if (!analysis.singleInk) select.add(new Option('교안','base'));
      if (analysis.singleInk || (ink && i < (analysis.ink?.compared || 0))) select.add(new Option('필기본','ink'));
      select.value = kind(s);
      select.onchange = () => {selection.choices.set(s.index,select.value); refresh();};
      rows.append(h('label',h('span',{title:s.title},`${s.label}쪽 · ${s.title}`),select));
    }
    const reset = useInk => {
      selection.choices.clear();
      if (!useInk) for(const s of own) selection.choices.set(s.index,'none');
      selection.progress = -1; refresh();
    };
    $('#no-picture').onclick=()=>reset(false);
    $('#ink-picture').onclick=()=>reset(true);
    $('#ink-picture').hidden=!defaults.length && !analysis.singleInk && !list.some(s=>!s.text.trim());
    $('#ink-picture').textContent=analysis.singleInk?'범위 안 필기본 선택':'추천 선택으로 복원';
  }
  const chosen = list.map((s,i)=>({page:i+1,index:s.index,kind:kind(s)})).filter(x=>x.kind!=='none');
  $('#picture-count').textContent=`· ${chosen.length}장`;
  return chosen;
}
export async function preparePictures(pictures, base, ink, kind, status, signal) {
  const images=[];
  for(const role of ['base','ink']) {
    const rows = pictures.filter(p=>p.kind===role);
    if (!rows.length) continue;
    const shots = await renderJpegPages(role==='ink'?ink:base,rows.map(p=>p.page),{width:1280,onProgress:(i,n)=>{
      signal.throwIfAborted();
      status.textContent=`${role==='ink'?'필기본':'교안'} 이미지 준비 중… ${i}/${n}`;
    }});
    if (shots.length!==rows.length) throw Error('선택한 쪽을 찾지 못했어요. 교안과 필기본 쪽 수를 확인해 주세요.');
    for (const im of shots) {
      const {index} = rows.find(p=>p.page===im.page);
      images.push({label:role==='ink'?`${kind.prefix}-p${index} (P${index} · ${kind.label})`:`P${index} (교안 원본 그림)`,mimeType:im.mimeType,data:im.data});
    }
  }
  if(images.reduce((sum,x)=>sum+x.data.length,0)>18500000)throw Error('선택한 이미지 용량이 커요. 함께 보낼 그림을 줄여 주세요.');
  return images;
}

export function rememberPDFs(doc, analysis, base, ink) {
  if(!base)return;
  const pages=analysis.slides.filter(s=>!s.carriedFrom).map(s=>s.index);
  const source={base:analysis.singleInk ? null : base,ink:analysis.singleInk ? base : analysis.ink ? ink : null,pages,compared:analysis.singleInk ? pages.length : analysis.ink?.compared||0};
  idbAdapter.put(prefix+doc.createdAt,source).catch(()=>toast('교안 임시본을 보관하지 못했어요. 질문에는 그림을 직접 첨부할 수 있어요.',4000));
}
idbAdapter.clearThrough(prefix,expiry()).catch(()=>{});
document.addEventListener('ttak:wipe',()=>{
  clearPicture();selection=null;$('#picture-pages').replaceChildren();
  idbAdapter.clearPrefix(prefix).catch(()=>toast('교안 임시본 삭제를 확인하지 못했어요.'));
});

function display(image) {
  attached=image;
  $('#picture-preview').hidden=!image;
  $('#attached-caption').textContent=image?.label || '';
  if(image) $('#attached-image').src=inline(image);
  else $('#attached-image').removeAttribute('src');
  describeImage();
}
function describeImage(){
  $('#image-status').textContent=!attached?'':$('#branch-provider').value==='gemini'
    ? '질문할 때 이 한 장만 첨부해요. 다음 질문에는 자동으로 보내지 않아요.'
    : '그림을 보내려면 Gemini를 선택해 주세요. 지금 선택한 AI는 글만 받아요.';
}
document.addEventListener('ttak:ai-change',()=>{if(active)describeImage();});
export function currentPicture(){return attached;}
export function clearPicture() {
  revision++;active=null;display(null);
  $('#crop-dialog').close();
  for (const id of ['view-slide','view-ink']) {const b=$('#'+id);b.hidden=true;b.onclick=null;}
  $('.lesson-figure')?.remove();
  $('#picture-file').value='';
  $('#picture-file').onchange=$('#branch-input').onpaste=null;
}
export async function showPictures(doc,n) {
  clearPicture();
  const token = active = {doc,n};
  const status=$('#image-status');
  $('#drop-picture').onclick=()=>display(null);
  $('#add-picture').onclick=()=>$('#picture-file').click();
  async function openImage(input,label) {
    const job=++revision;
    status.textContent='그림을 불러오고 있어요…';
    try {
      const blob=await input();
      if (active!==token || job!==revision) return;
      const img=await createImageBitmap(blob);
      if(active!==token || job!==revision){img.close();return;}
      status.textContent='';
      crop(img,label,token);
    }catch { if(active===token && job===revision)status.textContent='이미지를 읽지 못했어요. 교안 또는 이미지 파일을 확인해 주세요.'; }
  }
  const fromFile = file => {
    if(!file)return;
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)) {status.textContent='PNG, JPEG, WebP 이미지를 선택하세요.';return;}
    openImage(()=>file,'직접 첨부한 그림');
  };
  $('#picture-file').onchange=e=>{fromFile(e.target.files[0]); e.target.value='';};
  $('#branch-input').onpaste=e=>{
    const file=Array.from(e.clipboardData.files).find(f=>f.type.startsWith('image/'));
    if(file){e.preventDefault();fromFile(file);}
  };
  if (!doc.createdAt || doc.createdAt<=expiry()) return;
  const source=await idbAdapter.get(prefix+doc.createdAt).catch(()=>null);
  if (token!==active||!source) return;
  const page=source.pages.indexOf(n)+1;
  if(!page || n>doc.progress)return;
  const card=$(`#s-${n} .scard__head`);
  if(!card)return;
  const preview=h('img',{alt:`${page}쪽 원본`});
  const caption=h('figcaption','이 쪽을 불러오는 중…');
  const zoom=h('button',{type:'button',title:'크게 보고 질문할 부분 고르기'},preview);
  const figure=h('figure.lesson-figure.no-print',zoom,caption);
  card.after(figure);
  const choices=[];
  for (const [id,file,title] of [['view-slide',source.base,'교안'],['view-ink',page<=source.compared && source.ink,doc.inkKind==='pan'?'판서본':'필기본']]) {
    if(!file)continue;
    const b=$('#'+id), label=`${title} ${page}쪽`;
    b.hidden=false; b.textContent=title+' 보기';
    let pending;
    const load=()=> pending ||= renderJpegPages(file,[page],{width:1600,quality:0.92}).then(([im])=>{
      if(!im?.data) throw Error('그림을 준비하지 못했어요.');
      return im;
    }).catch(err=>{pending=null;throw err;});
    const view=im=>{
      if(token!==active || !figure.isConnected)return;
      preview.src=inline(im);preview.alt=label;
      caption.textContent=`${label} · 눌러서 질문할 부분 선택`;
      zoom.onclick=b.onclick;
    };
    b.onclick=()=>openImage(async()=>{
      const im=await load();
      view(im);
      return new Blob([Uint8Array.from(atob(im.data),c=>c.charCodeAt(0))],{type:im.mimeType});
    },label);
    choices.push({id,load,view});
  }
  const preferInk=doc.pictureKinds?.[n]==='ink' || (!doc.pictureKinds?.[n] && doc.slides.find(s=>s.slide===n)?.coverage!=='none');
  const choice=choices.find(x=>x.id===(preferInk?'view-ink':'view-slide')) || choices[0];
  const job=revision;
  try{ const im=await choice.load(); if(job===revision)choice.view(im); }
  catch{ if(active===token)caption.textContent='원본을 불러오지 못했어요. 이미지를 직접 첨부해 주세요.'; }
}
function crop(img,label,token) {
  const dialog=$('#crop-dialog'), c=$('#crop-source'), ctx=c.getContext('2d');
  const ratio=Math.min(1,2048/Math.max(img.width,img.height));
  c.width=Math.max(1,Math.round(img.width*ratio));c.height=Math.max(1,Math.round(img.height*ratio));
  let start, rect;
  const position=e=>{
    const b=c.getBoundingClientRect();
    return [Math.round(c.width*Math.max(0,Math.min(1,(e.clientX-b.left)/b.width))),Math.round(c.height*Math.max(0,Math.min(1,(e.clientY-b.top)/b.height)))];
  };
  const draw=()=>{
    ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);
    if(rect){ctx.fillStyle='rgba(12,26,46,.43)';ctx.beginPath();ctx.rect(0,0,c.width,c.height);ctx.rect(...rect);ctx.fill('evenodd');ctx.strokeStyle='#004898';ctx.lineWidth=4;ctx.strokeRect(...rect);}
    $('#crop-use').textContent=rect?'선택한 부분 첨부':'전체 그림 첨부';
  };
  c.onpointerdown=e=>{if(e.button!==0)return;start=position(e);rect=null;if(e.isTrusted)c.setPointerCapture(e.pointerId);draw();};
  c.onpointermove=e=>{
    if(!start)return;
    const [x,y]=position(e),[a,b]=start;
    const w=Math.abs(x-a),h=Math.abs(y-b);
    rect=w>=8&&h>=8?[Math.min(a,x),Math.min(b,y),w,h]:null;
    draw();
  };
  c.onpointerup=c.onpointercancel=()=>{start=null;};
  $('#crop-reset').onclick=()=>{rect=null;draw();};
  $('#crop-close').onclick=()=>dialog.close();
  $('#crop-use').onclick=()=>{
    if(active!==token)return dialog.close();
    const [x,y,w,h]=rect||[0,0,c.width,c.height];
    const out=document.createElement('canvas');out.width=w;out.height=h;
    const dest=out.getContext('2d');dest.fillStyle='white';dest.fillRect(0,0,w,h);
    dest.drawImage(img,x*img.width/c.width,y*img.height/c.height,w*img.width/c.width,h*img.height/c.height,0,0,w,h);
    display({label:label+(rect?' · 선택 영역':' · 전체'),mimeType:'image/jpeg',data:out.toDataURL('image/jpeg',0.9).split(',')[1]});
    dialog.close();$('#branch-input').focus({preventScroll:true});
  };
  dialog.onclose=()=>{
    img.close();c.width=c.height=1;
    c.onpointerdown=c.onpointermove=c.onpointerup=c.onpointercancel=null;
    $('#crop-use').onclick=$('#crop-reset').onclick=dialog.onclose=null;
  };
  $('#crop-title').textContent=label;
  draw();dialog.showModal();
}
