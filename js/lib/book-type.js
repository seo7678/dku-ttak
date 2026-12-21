// Text, not screenshots. Coordinates in mm; type measurements in points.
export const mm=25.4/72;
export const ink='#25282e', navy='#1d2740', muted='#757f91', rule='#dce1e9';
export const stages=['#ec4a5c','#f7952c','#ffc928','#55bd5e','#2e8fe6','#8c5ad3'];
const fonts=new Map();
export const clean=v=>String(v??'').normalize('NFC').replace(/[\u0000-\u001f\u007f\s]+/gu,' ').trim();
export const prose=v=>clean(v).replace(/\*\*|[★☆⭐]/gu,'').replace(/\[(?:\d+회차\s*)?\d{1,2}:\d{2}(?::\d{2})?(?:\s*·\s*S\d+)?\]/gu,'').trim();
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
// Bare scripts need a single variable base, not the last letter of a file_name.
// Allow a numeric power immediately after a subscript. Braces remain explicit.
export function inlineRuns(text) {
  // 글꼴 대체의 NFKC가 v²를 v2로 평탄화하기 전에 인쇄 위치를 보존한다.
  text=text.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ]+/gu,s=>`^{${s.normalize('NFKC')}}`)
    .replace(/[₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎]+/gu,s=>`_{${s.normalize('NFKC')}}`);
  const parts=[];let from=0;
  for(const m of text.matchAll(/([_^])(?:\{([^{}]{1,42})\}|([A-Za-z0-9α-ωΑ-Ω]+))/gu)) {
    const [,script,braced,bare]=m;
    if(bare){
      const base=/(?:^|[^A-Za-z0-9α-ωΑ-Ω_])[A-Za-zα-ωΑ-Ω]$/u.test(text.slice(0,m.index));
      const afterSub=script==='^' && from===m.index && parts.at(-1)?.script==='_';
      if(!base && !afterSub)continue;
      if(script==='^'?!/^\d+$/u.test(bare):bare.length>6)continue;
      if(/^(?:_|\.[A-Za-z0-9])/u.test(text.slice(m.index+m[0].length)))continue;
    }
    if(m.index>from) parts.push({text:text.slice(from,m.index)});
    parts.push({text:braced??bare,script});from=m.index+m[0].length;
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
  const substitutions=new Set();
  function resolver(weight){
    const face=pdf.getFont('StudyBook',weight).metadata;
    const supports=c=>c.length===1 && !!face.characterToGlyph(c.charCodeAt(0));
    return c=>{
      if(supports(c))return c;
      const normalized=c.normalize('NFKC');
      for(const alt of [equivalents[c],normalized]){
        if(alt && Array.from(alt).every(supports))return alt;
      }
      // One marker per Unicode scalar, never a guessed operator or a dropped word.
      substitutions.add(c);
      if(c==='∝')return '[비례]';
      return `[U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4,'0')}]`;
    };
  }
  const regular=resolver('normal'),heavy=resolver('bold');
  const glyphs=(s,bold)=>Array.from(s,bold?heavy:regular).join('');
  const font=(size,bold)=>pdf.setFont('StudyBook',bold?'bold':'normal').setFontSize(size);
  const measure=(str,size,bold)=>font(size,bold).getTextWidth(str);
  const width=(v,size=10,bold=false)=>measure(glyphs(clean(v),bold),size,bold);
  function text(v,x,y,size=10,color=ink,bold=false,align='left') {
    const str=glyphs(clean(v),bold);if(!str)return;
    font(size,bold).setTextColor(color).text(str,x,y,{align,renderingMode:'fill'});
  }
  function searchable(str,x,y,size,w,angle) {
    if(!(w>0 && size>0)||![x,y,w,size,angle].every(Number.isFinite))return;
    const t=glyphs(clean(str));if(!t)return;
    const measured=measure(t,size,false);
    if(measured>0)pdf.text(t,x,y,{renderingMode:'invisible',horizontalScale:w/measured,angle});
  }
  function fit(v,max,size,bold=false) {
    const chunks=Array.from(clean(v),bold?heavy:regular),str=chunks.join('');
    if(measure(str,size,bold)<=max)return str;
    const dots=glyphs('…',bold);
    if(measure(dots,size,bold)>max)return '';
    let result='';for(const c of chunks){if(measure(result+c+dots,size,bold)>max)break;result+=c;}
    return result.trimEnd()+dots;
  }
  function rows(parts,max,size) {
    const lines=[[]];let used=0,space=false;
    const next=()=>{lines.push([]);used=0;space=false;};
    for(const part of parts) {
      const {bold=false,color=ink}=part;
      const content=part.text.normalize('NFC').replace(/[\u0000-\u001f\u007f\s]+/gu,' ');
      for(const run of inlineRuns(content)) {
        run.text=glyphs(run.text,bold);
        const small=!!run.script, pt=size*(small?.76:part.scale || 1);
        const shift=small?(run.script==='_'?.78:-1.22)*size/10:0;
        const add=(v,w)=>{
          const row=lines.at(-1),last=row.at(-1);
          if(last && last.bold===bold && last.color===color && last.pt===pt && last.shift===shift)last.text+=v;
          else row.push({text:v,x:used,bold,color,pt,shift});
          used+=w;
        };
        for(const word of (part.keep?[run.text]:run.text.split(/(\s+)/u))) {
          if(!word)continue;
          if(/^\s/u.test(word)){space=true;continue;}
          const w=measure(word,pt,bold),gap=space?measure(' ',pt,bold):0;
          if(used && used+gap+w>max)next();
          if(space && used)add(' ',gap);
          space=false;
          if(w<=max)add(word,w);
          else for(const [c] of word.matchAll(/\[(?:U\+[0-9A-F]{4,6}|비례)\]|./gu)){
            const cw=measure(c,pt,bold);if(used+cw>max)next();add(c,cw);
          }
        }
      }
    }
    return lines.filter(line=>line.length);
  }
  function drawRow(row,x,y){
    for(const r of row)font(r.pt,r.bold).setTextColor(r.color).text(r.text,x+r.x,y+r.shift,{renderingMode:'fill'});
  }
  const line=(x,y,end,color=rule,thickness=.14)=>pdf.setDrawColor(color).setLineWidth(thickness).line(x,y,end,y);
  return {pdf,width,text,searchable,fit,rows,drawRow,line,substitutions};
}
