import {buildPrompt} from './prompt.js';
import {parseReply} from './reply.js';
import {verifyGuide} from './verify.js';
import {materials} from './workbook.js';

// Each group contains original PDF indices. It must not reopen the prefix ending at max(index).
export function lessonBatches(scope, config) {
  const images = config.provider === 'gemini' || (config.subscription && ['codex','claude'].includes(config.provider));
  const batches = [];
  let size = 0;
  for (const page of scope.pages) {
    if (!batches.length || batches.at(-1).length >= 8 || size + page.text.length > 24000) {
      batches.push([]); size = 0;
    }
    batches.at(-1).push(page); size += page.text.length;
  }
  return batches.map(slides => {
    const ids = slides.map(s=>s.index);
    return {slides, progress:ids.at(-1), picturePages:images ? ids : [],
      ink:images ? {pages:ids, kind:'mine', attached:true} : null};
  });
}

const sections = ['summary','notes','emphasis','pitfalls'];
const pageMention = /(?:\b(?:p(?:age)?\.?\s*|ink-p|pan-p)(\d+)(?!\d)|(?<!\d)(\d+)\s*(?:쪽|페이지))/giu;
function outside(text, selected) {
  return [...String(text).matchAll(pageMention)].some(m=>!selected.has(Number(m[1] || m[2])));
}

// Reject a bad cross-reference as a whole. Merely erasing the ID would retain its text.
export function verifyBatch(raw, batch, engine) {
  const normalized = parseReply(raw,{engine});
  const selected = new Set(batch.slides.map(s=>s.index));
  const photos = new Set(batch.picturePages);
  const validRef = ref => /^P\d+$/.test(ref) ? selected.has(+ref.slice(1)) : /^ink-p\d+$/.test(ref) && photos.has(+ref.slice(5));
  const seen = new Set();
  normalized.slides = normalized.slides.filter(s=>selected.has(s.slide));
  for (const slide of normalized.slides) {
    const n = slide.slide;
    if (seen.has(n)) throw Error(`${n}쪽의 해설이 중복됐어요. 다시 만들어 주세요.`);
    seen.add(n);
    for (const k of ['title','stage','flow']) if (outside(slide[k],selected)) slide[k]='';
    slide.emphasis=[];
    for (const k of sections) slide[k] = slide[k].filter(s=>s.refs.every(validRef) &&
      s.refs.some(ref=>ref===`P${n}` || ref===`ink-p${n}`) && !outside([s.lead,s.text,s.quote].join(' '),selected));
  }
  normalized.questions = normalized.questions.filter(q=>selected.has(q.slide) && q.refs.every(validRef) && !outside(q.question+' '+q.answer,selected));
  const v = verifyGuide(normalized,{...batch,notes:[],sentNoteIds:[]});
  for (const s of v.slides) {
    const source=batch.slides.find(p=>p.index===s.slide);
    const card=normalized.slides.find(c=>c.slide===s.slide);
    s.originalText=source.text;
    s.stage=card?.stage || '';
    s.flow=card?.flow || '';
    s.nonContent=card?.nonContent;
    if (s.missing) throw Error(`선택한 ${s.slide}쪽이 AI 응답에서 빠졌어요. 불완전한 해설지는 저장하지 않았어요.`);
    // Count only core summary text that will survive the workbook's display filters.
    const {brief}=materials({slide:s.slide, summary:s.summary}, {allowedRefs:refs=>refs.length>0 && refs.every(validRef)});
    if (!s.nonContent && !brief.some(entry=>entry.kind==='ai' && !entry.detail)) {
      throw Error(`${s.slide}쪽에 핵심 해설이 없어 멈췄어요. 범위는 그대로 유지했어요.`);
    }
    if (!s.title || /^\d+$/.test(s.title)) s.title=source.title;
    if (!source.text.trim() && !photos.has(s.slide)) {
      s.stage='';s.flow='';s.title=source.title;
      for (const k of sections) s[k]=[];
    }
  }
  return v;
}

export async function createLesson({meta, scope, batches, config, signal, readImages, send, onProgress}) {
  signal.throwIfAborted();
  for (const {slides,picturePages} of batches) {
    const page=slides.find(s=>!s.text.trim() && !picturePages.includes(s.index));
    if (page) throw Error(`${page.index}쪽은 읽을 수 있는 텍스트가 없어요. 이미지를 읽을 수 있는 AI를 연결하거나 이 쪽을 범위에서 제외해 주세요.`);
  }
  const cards=[], questions=[];
  for (const [i,batch] of batches.entries()) {
    signal.throwIfAborted();
    const prompt=buildPrompt({...meta,...batch});
    onProgress(i, batches.length, '교안 준비 중');
    const images=batch.picturePages.length ? await readImages(batch.picturePages) : [];
    signal.throwIfAborted();
    if (images.length!==batch.picturePages.length || images.some((im,j)=>im.page!==batch.picturePages[j])) throw Error('교안 쪽 번호와 이미지가 맞지 않아 전송을 멈췄어요.');
    const attachments=images.map(({page,data,mimeType})=>({label:`ink-p${page} (P${page} · 원본 PDF, 필기 유무 미확정)`,data,mimeType}));
    onProgress(i,batches.length,'핵심 해설 작성 중');
    const {text}=await send(config,{prompt:prompt.text,images:attachments,signal});
    signal.throwIfAborted();
    const result=verifyBatch(text,batch,config.provider);
    cards.push(...result.slides);
    questions.push(...result.questions);
  }
  if (cards.length!==scope.indices.length || cards.some((s,i)=>s.slide!==scope.indices[i])) throw Error('선택한 원본과 해설 쪽 번호가 다릅니다.');
  if (!cards.some(s=>sections.some(k=>s[k].some(st=>st.source==='ai' && st.check==='ok')))) throw Error('AI가 근거가 있는 핵심 해설을 돌려주지 않았어요. 원본과 범위를 유지했으니 다시 시도해 주세요.');
  return {...meta,progress:scope.progress,scopeIndices:[...scope.indices],slides:cards,questions};
}
