import {openDoc} from '../ui/vendor.js';
import {captureWorkbookPage,workbookScope,materials} from './workbook.js';
import {mm,ink,navy,muted,rule,stages,clean,prose,paper} from './book-type.js';

// Same dimensions throughout: A4, 14 mm side margins, 58% commentary column.
const left=14,right=196,width=right-left,col=width*.58, bottom=278;
const blue='#256da7', colorAt=i=>stages[i%stages.length];
const rgb=s=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16));
const mix=(a,b,u)=>rgb(a).map((v,i)=>Math.round(v+(rgb(b)[i]-v)*u));
function decoration(p) {
  const {pdf,text,line}=p;
  function rainbow(){
    const steps=180;
    pdf.setLineWidth(.6);
    for(let i=0;i<steps;i++){
      const k=i*5/steps,j=Math.floor(k);
      pdf.setDrawColor(...mix(stages[j],stages[j+1],k-j)).line(left+i*width/steps,10,left+(i+1)*width/steps+.02,10);
    }
  }
  function band(x,y,w,h,r,top,base){
    pdf.setFillColor(base).roundedRect(x,y,w,h,r,r,'F');
    for(let i=0;i<24;i++){
      const v=h*(i+.5)/24,d=Math.max(0,r-Math.min(v,h-v)),inset=r-Math.sqrt(Math.max(0,r*r-d*d));
      pdf.setFillColor(...mix(top,base,i/24)).rect(x+inset,y+i*h/24,w-inset*2,h/24+.02,'F');
    }
  }
  function pill(label,x,y,color){
    const w=p.width(label,8,true)+4.4;
    const pale='#'+mix('#ffffff',color,.62).map(v=>v.toString(16).padStart(2,'0')).join('');
    band(x,y,w,4.4,2.15,pale,color);
    text(label,x+w/2,y+3.24,8,color===stages[2]?'#493309':'#ffffff',true,'center');
    return w;
  }
  function header(s,meta,stage){
    const color=colorAt(stage), tint=['#b72c48','#b3590f','#996e00','#238345','#206cae','#7043ac'][stage%6];
    rainbow();band(left,14,width,8.2,3,'#ffffff','#e3e7ee');
    pdf.setLineWidth(.15).setDrawColor(rule).roundedRect(left,14,width,8.2,3,3,'S');
    const prefix=pill('p.'+s.slide,left+2.5,15.9,color)+left+4.3;
    const tag=p.fit(meta,49,8);
    text(p.fit(prose(s.title)||`교안 ${s.slide}쪽`,right-prefix-p.width(tag,8)-8,9.5),prefix,19,9.5,navy);
    text(tag,right-3,19,8,muted,false,'right');
    for(let i=0;i<52;i++)pdf.setFillColor(...mix('#ffffff',color,.105*(1-i/52))).rect(left+i*width/52,24,width/52+.02,6.5,'F');
    pdf.setFillColor(color).rect(left,24,.88,6.5,'F');
    const head=`흐름 ${stage+1} · `+p.fit(prose(s.stage)||'수업의 흐름',48,8.1,true);
    text(head,left+3.6,28.2,8.1,tint,true);
    const sx=left+5.2+p.width(head,8.1,true);
    text(p.fit('› '+(prose(s.flow)||prose(s.title)),right-sx-2,8.1),sx,28.2,8.1,ink);
  }
  function ruled(start,top,height,color,label='핵심해설'){
    for(let y=270;y>=start+3;y-=7) line(y>=top+height+12?left:left+col+5,y,right,rule,.14);
    const w=pill(label,left,top,color);
    line(left+w+1.8,top+4.1,left+col,'#'+mix('#ffffff',color,.42).map(v=>v.toString(16).padStart(2,'0')).join(''),.18);
  }
  return {header,ruled,rainbow};
}

// A single faithful original, including handwriting. PDF.js can split a native
// Korean search term into multiple text runs at word boundaries. Reunite only
// adjacent Korean runs of the same baseline/font and retain their actual extent.
export function searchRuns(items){
  const runs=[];let prev;
  for(const t of items){
    // Ignore PDF.js spacing markers; the physical gap between glyphs below
    // separates columns. A line break must still terminate the previous run.
    if(!t.str?.trim() || !t.transform){if(t.hasEOL || !t.transform)prev=null;continue;}
    const [a,b,c,d,x,y]=t.transform;
    const gap=prev && x-prev.transform[4]-prev.width;
    if(prev && !prev.hasEOL && prev.fontName===t.fontName && a>0 && d>0 && !b && !c &&
      a===prev.transform[0] && d===prev.transform[3] && !prev.transform[1] && !prev.transform[2] &&
      Math.abs(y-prev.transform[5])<.12 && gap>=-.1 && gap<.29*d && /[가-힣]$/u.test(prev.str) && /^[가-힣]/u.test(t.str)){
      prev.str+=t.str;prev.width=x+t.width-prev.transform[4];prev.hasEOL=t.hasEOL;
    }else{prev={...t};runs.push(prev);}
  }
  return runs;
}
function original(p,shot){
  const {viewport:v,canvas,textContent}=shot;
  const scale=Math.min(179.6/v.width,132/v.height);
  const w=v.width*scale,h=v.height*scale,x=(210-w)/2,y=33.9;
  const {pdf}=p;
  pdf.setFillColor('#f2f3f5').roundedRect(x+.13,y+.15,w+2,h+2,2.3,2.3,'F');
  pdf.setFillColor('#ffffff').setDrawColor(rule).setLineWidth(.17).roundedRect(x-1,y-1,w+2,h+2,2.3,2.3,'FD');
  pdf.addImage(canvas,'PNG',x,y,w,h,'page-'+shot.pageNumber,'FAST');
  const [a,b,c,d,e,f]=v.transform;
  // PDF horizontal scaling (Tz) survives ET. Keep the search layer's fitting
  // separate from native paragraphs so the last source word cannot stretch them.
  pdf.saveGraphicsState();
  try {
    for(const t of searchRuns(textContent.items)){
      const [A,B,C,D,X,Y]=t.transform;
      const bx=a*A+c*B,by=b*A+d*B;
      const size=Math.hypot(a*C+c*D,b*C+d*D)*scale/mm;
      p.searchable(t.str,x+(a*X+c*Y+e)*scale,y+(b*X+d*Y+f)*scale,size,t.width*v.scale*scale,-Math.atan2(by,bx)*180/Math.PI);
    }
  } finally {pdf.restoreGraphicsState();}
  canvas.width=canvas.height=1;
  return y+h+2;
}
function parts(e){
  const lead=prose(e.lead) || (e.kind==='slide'?'교안에서':e.kind==='note'?'대조할 내용':'이유를 짚어 보면');
  const refs=e.refs.map(r=>r.replace(/^P/,'p.').replace(/^ink-p/,'이미지 p.').replace(/^pan-p/,'판서본 p.')).join(' · ');
  return [{text:lead+' ',bold:true},{text:'— '+prose(e.text)+' '},{text:`[${e.label} ${refs}]`,color:muted,scale:.79,keep:true}];
}
function paragraphRows(p,e,w,pt){return p.rows(parts(e),w,pt);}
// Reducing type is a last resort. Overflow always moves complete paragraphs, not snippets.
function arrange(p,brief,max){
  let result;
  for(const pt of [10,9.5,9]){
    const step=pt*.563, groups=[];let height=0;
    for(const e of brief){
      const rows=paragraphRows(p,e,col,pt),h=rows.length*step+1.2;
      if(height+h>max)break;
      groups.push({rows,step});height+=h;
    }
    result={groups,height,rest:brief.slice(groups.length)};
    if(!result.rest.length) break;
  }
  return result;
}
export async function exportLesson(file,doc,{signal,onProgress=()=>{},pdfDoc}={}){
  signal?.throwIfAborted();
  const scope=workbookScope(doc,{includedPages:doc.scopeIndices});
  const {slides,questions}=scope;
  const p=await paper(),{pdf,text,fit,line,drawRow}=p,{header,ruled,rainbow}=decoration(p);
  const meta=[doc.course,doc.week && doc.week+'주차'].filter(Boolean).join(' · ')||'오늘의 수업';
  const body=new Map(slides.map((s,i)=>[s.slide,i+1])), groups=new Map();
  for(const s of slides)if(!groups.has(s.stage))groups.set(s.stage,groups.size);
  const appendix=[],links=[],dest=new Map();
  const pageNo=()=>pdf.getNumberOfPages();
  const mark=(name,page)=>pdf.outline.add(null,name,{pageNumber:page});
  function jump(label,x,y,to,size=8.5){
    text(label,x,y,size,blue,true);
    links.push({from:pageNo(),to,x:x-.5,y:y-3.6,w:p.width(label,size,true)+1});
  }
  function footer(){text(fit(meta,79,7.6)+'   ·   '+pageNo(),105,288.4,7.6,muted,false,'center');}
  signal?.throwIfAborted();
  const input=pdfDoc??await openDoc(file);
  try{
    for(const [i,s] of slides.entries()){
      signal?.throwIfAborted();onProgress(i+1,slides.length);
      signal?.throwIfAborted();
      const n=s.slide,stage=groups.get(s.stage);
      const guide={cover:'표지',divider:'구분 페이지',unreadable:'판독 불가',pending:'해설 보류'}[s.nonContent];
      if(i)pdf.addPage();mark(`P${n}`,pageNo());
      const flow=s.nonContent==='pending'?'교안·필기 수록 · 핵심 해설 없음':s.nonContent==='unreadable'?'원본 확인 필요':'선택 범위 안내';
      header(guide?{slide:n,title:guide,stage:guide,flow}:s,meta,stage);
      const src=await input.getPage(n);let end;
      try{
        signal?.throwIfAborted();
        const size=src.getViewport({scale:1});
        const shot=await captureWorkbookPage(src,{width:Math.min(1800,2100*size.width/size.height),signal});
        signal?.throwIfAborted();
        if(shot.pageNumber!==n)throw Error('원본 쪽 번호가 다릅니다.');
        end=original(p,shot);
      }finally{src.cleanup();}
      const {brief,more}=materials(s,scope);
      const {groups:blocks,height,rest}=arrange(p,brief,bottom-end-17);
      const extra=[...rest,...more];
      // 해설을 원본 직후에 두고, 그 아래는 전폭 필기 공간으로 남긴다.
      const top=end+4;
      ruled(end,top,height,colorAt(stage),guide?'쪽 안내':s.review?'핵심해설 · 판독 불확실한 부분 제외':undefined);
      let y=top+10;
      for(const b of blocks){for(const row of b.rows){drawRow(row,left,y);y+=b.step;}y+=1.2;}
      if(extra.length){
        appendix.push({s,entries:extra});
        jump(`→ ${rest.length?'이어지는 해설':'한 단계 더'}   부록 A-p.${n}`,left,277.6,'d'+n,9.1);
      }
      const q=questions.findIndex(q=>q.slide===n);
      if(q>=0) jump(`손풀이 ${q+1}번  →`,165,277.6,'q'+q,8.6);
      footer();
    }
  }finally{if(pdfDoc==null)await input.destroy();}
  signal?.throwIfAborted();
  let y,part;
  function begin(title,bookmark){
    signal?.throwIfAborted();pdf.addPage();rainbow();
    if(part!==title){part=title;mark(bookmark,pageNo());}
    text(title,left,22,15,navy,true);text(fit(meta,72,8.3),right,21.5,8.3,muted,false,'right');
    line(left,26,right);footer();y=36;
  }
  const room=h=>{if(y>36 && y+h>bottom)begin(part);};
  function paragraph(rows,label,target,space=0){
    const step=5.8;
    room(Math.min(240,rows.length*step+space+18));
    const start=pageNo();
    const labelRow=(continuing=false)=>{jump(label+(continuing?' · 계속':''),left,y,target,9.6);y+=7;};
    labelRow();
    for(const [i,row] of rows.entries()){
      // 짧은 문단의 마지막 한 줄만 다음 장으로 밀리지 않도록 두 줄을 함께 넘긴다.
      const lastPair=row.length && rows[i+1]?.length && !rows[i+2]?.length;
      if(y>bottom-6 || (lastPair && y+step>bottom-6)){
        begin(part);labelRow(true);
        if(!row.length)continue;
      }
      drawRow(row,left,y);y+=step;
    }
    if(space && y+space+6>bottom){begin(part);labelRow(true);}
    for(let j=0;j<space;j+=7){y+=7;line(left,y,right);}
    y+=7;return start;
  }
  if(appendix.length)begin('부록 A   ·   그림과 식, 한 단계 더','Notes');
  for(const {s,entries} of appendix){
    const label=fit(`A-p.${s.slide}   ${prose(s.title)}   /   교안 ${s.slide}쪽으로  ←`,174,9.6,true);
    const rows=entries.flatMap(e=>[...paragraphRows(p,e,width-1,10.5),[]]);rows.pop();
    dest.set('d'+s.slide,paragraph(rows,label,body.get(s.slide)));
  }
  if(questions.length){
    begin('부록 B   ·   손으로 풀어 보기','Practice');
    for(const [i,q] of questions.entries()){
      const start=paragraph(p.rows([{text:prose(q.question)}],181,10.5),`${i+1}번   /   교안 ${q.slide}쪽으로  ←`,body.get(q.slide),42);
      dest.set('q'+i,start);jump('풀이 확인  →',163,y-2,'a'+i);y+=6;
    }
    begin('정답과 풀이','Solutions');
    for(const [i,q] of questions.entries()){
      const start=paragraph(p.rows([{text:prose(q.answer)}],181,10.5),`${i+1}번   /   교안 ${q.slide}쪽으로  ←`,body.get(q.slide));
      dest.set('a'+i,start);jump('문제로  →',165,y-3,'q'+i);y+=5;
    }
  }
  for(const l of links){
    const pageNumber=typeof l.to==='number'?l.to:dest.get(l.to);
    if(!pageNumber)throw Error('부록 링크를 만들지 못했어요.');
    pdf.setPage(l.from);pdf.link(l.x,l.y,l.w,5.5,{pageNumber});
  }
  pdf.setPage(1);const blob=pdf.output('blob');
  if(!blob.size || await blob.slice(0,5).text()!=='%PDF-')throw Error('PDF를 저장하지 못했어요.');
  signal?.throwIfAborted();
  return {blob,pages:pageNo(),body:slides.length,details:appendix.length,questions:questions.length,substitutions:[...p.substitutions]};
}
