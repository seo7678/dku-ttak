// Text, not screenshots. Coordinates in mm; type measurements in points.
export const mm=25.4/72;
export const ink='#25282e', navy='#1d2740', muted='#757f91', rule='#dce1e9';
export const stages=['#ec4a5c','#f7952c','#ffc928','#55bd5e','#2e8fe6','#8c5ad3'];
const fonts=new Map();
export const clean=v=>String(v??'').normalize('NFC').replace(/[\u0000-\u001f\u007f\s]+/gu,' ').trim();
export const prose=v=>clean(v).replace(/\*\*|[★☆△⭐]/gu,'').replace(/\[(?:\d+회차\s*)?\d{1,2}:\d{2}(?::\d{2})?(?:\s*·\s*S\d+)?\]/gu,'').trim();
async function fontFile(style) {
  if (fonts.has(style)) return fonts.get(style);
  const r=await fetch(new URL(`../../vendor/pretendard/StudyBook-${style}.ttf`,import.meta.url));
  if(!r.ok) throw Error('내장 한글 글꼴을 읽지 못했어요. 새로고침해 주세요.');
  const bytes=new Uint8Array(await r.arrayBuffer());
  let binary='';
  for(let i=0;i<bytes.length;i+=16384) binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
  const value=btoa(binary);fonts.set(style,value);return value;
}
const equivalents={'⋅':'·','∼':'~','𝜏':'τ','𝜋':'π','𝜔':'ω','𝜂':'η','𝛥':'Δ','𝛼':'α','𝛽':'β','𝑡':'t','ℏ':'h̵'};
// Measure and draw the same runs, including baseline shifts for in-line formulas.
export function inlineRuns(text) {
  const parts=[];let from=0;
  for(const m of text.matchAll(/([_^])\{([^{}]{1,42})\}/gu)) {
    if(m.index>from) parts.push({text:text.slice(from,m.index)});
    parts.push({text:m[2],script:m[1]});from=m.index+m[0].length;
  }
  if(from<text.length) parts.push({text:text.slice(from)});
  return parts;
}
export async function paper() {
  if(globalThis.jspdf?.jsPDF?.version!=='4.2.1') throw Error('PDF 도구를 읽지 못했어요. 새로고침해 주세요.');
  const pdf=new globalThis.jspdf.jsPDF({unit:'mm',format:'a4',compress:true,putOnlyUsedFonts:true,precision:5});
  for(const [weight,style] of [['normal','Regular'],['bold','Bold']]) {
    const file='StudyBook-'+style+'.ttf';
    pdf.addFileToVFS(file,await fontFile(style));pdf.addFont(file,'StudyBook',weight);
    if(!pdf.getFont('StudyBook',weight).metadata?.characterToGlyph?.(0xd55c)) throw Error('한글 글꼴을 PDF에 넣지 못했어요.');
  }
  const face=pdf.getFont('StudyBook','normal').metadata;
  const supports=c=>c.length===1 && !!face.characterToGlyph(c.charCodeAt(0));
  const glyphs=s=>Array.from(s,c=>supports(c)?c:equivalents[c] || (Array.from(c.normalize('NFKC')).every(supports)?c.normalize('NFKC'):c)).join('');
  const font=(size,bold)=>pdf.setFont('StudyBook',bold?'bold':'normal').setFontSize(size);
  const width=(v,size=10,bold=false)=>font(size,bold).getTextWidth(v);
  function text(v,x,y,size=10,color=ink,bold=false,align='left') {
    const str=glyphs(clean(v));if(!str)return;
    // Do not lose a symbol or silently turn a line of writing into an image.
    const miss=Array.from(str).find(c=>!supports(c));
    if(miss) throw Error(`내장 글꼴에 없는 문자(${miss})가 있어요. 문장이 빠지지 않도록 PDF 생성을 멈췄어요.`);
    font(size,bold).setTextColor(color).text(str,x,y,{align,renderingMode:'fill'});
  }
  function searchable(str,x,y,size,w,angle) {
    const t=Array.from(glyphs(clean(str)),c=>supports(c)?c:' ').join('');
    if(!t.trim()||!(w>0 && size>0)||![x,y,w,size,angle].every(Number.isFinite))return;
    const measured=width(t,size);
    if(measured>0)pdf.text(t,x,y,{renderingMode:'invisible',horizontalScale:w/measured,angle});
  }
  function fit(v,max,size,bold=false) {
    const str=glyphs(clean(v));if(width(str,size,bold)<=max)return str;
    let result='';for(const c of str){if(width(result+c+'…',size,bold)>max)break;result+=c;}
    return result.trimEnd()+'…';
  }
  function rows(parts,max,size) {
    const lines=[[]];let used=0,space=false;
    const next=()=>{lines.push([]);used=0;space=false;};
    for(const part of parts) {
      for(const run of inlineRuns(glyphs(part.text))) {
        const small=!!run.script, pt=size*(small?.76:part.scale || 1);
        const shift=small?(run.script==='_'?.78:-1.22)*size/10:0;
        const {bold=false,color=ink}=part;
        const add=(v,w)=>{
          const row=lines.at(-1),last=row.at(-1);
          if(last && last.bold===bold && last.color===color && last.pt===pt && last.shift===shift)last.text+=v;
          else row.push({text:v,x:used,bold,color,pt,shift});
          used+=w;
        };
        for(const word of (part.keep?[run.text]:run.text.split(/(\s+)/u))) {
          if(!word)continue;
          if(/^\s/u.test(word)){space=true;continue;}
          const w=width(word,pt,bold),gap=space?width(' ',pt,bold):0;
          if(used && used+gap+w>max)next();
          if(space && used)add(' ',gap);
          space=false;
          if(w<=max)add(word,w);
          else for(const c of word){const cw=width(c,pt,bold);if(used+cw>max)next();add(c,cw);}
        }
      }
    }
    return lines.filter(line=>line.length);
  }
  const drawRow=(row,x,y)=>{for(const r of row){const indent=r.text.startsWith(' ')?width(' ',r.pt,r.bold):0;text(r.text,x+r.x+indent,y+r.shift,r.pt,r.color,r.bold);}};
  const line=(x,y,end,color=rule,thickness=.14)=>pdf.setDrawColor(color).setLineWidth(thickness).line(x,y,end,y);
  return {pdf,width,text,searchable,fit,rows,drawRow,line};
}
