import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt } from '../js/lib/prompt.js';
import { verifyGuide } from '../js/lib/verify.js';
import { normalizeGuide } from '../js/lib/reply.js';
import { generateWithGemini } from '../js/lib/gemini.js';
import { generateWithOpenCode } from '../js/lib/opencode.js';

const notes = [{id:'n1',text:'현재'}, {id:'n2',text:'예고ONLY',preview:true}, {id:'n3',text:'초과ONLY'}, {id:'n4',text:'미진도ONLY'}];
const slides = ['오늘','', '미진도ONLY'].map((text,i)=>({index:i+1,title:text,text}));
const coverage = {slides:[{index:1,noteIds:['n1','n2','n3']},{index:2,noteIds:[]},{index:3,noteIds:['n4']}],emphasis:notes.map(n=>({noteId:n.id,text:n.text,slideIndex:1,cues:[]}))};
const ctx = {notes,slides,coverage,progress:2,maxChars:2};
const p = buildPrompt(ctx);

test('요청에는 진도선 안쪽에서 실제로 보낸 필기와 강조만 들어간다',()=>{
  assert.doesNotMatch(p.text,/ONLY/); assert.deepEqual(p.sentNoteIds,['n1']); assert.equal(p.truncated,true);
});
test('범위 밖·미전송·다른 쪽 근거와 사진 없는 빈 쪽을 퀴즈로 쓰지 않는다',()=>{
  const doc=()=>normalizeGuide({slides:[{slide:1,notes:[{source:'필기',text:'초과ONLY',refs:['n3']},{source:'필기',text:'메모 추정',refs:['ink-p1']}]},{slide:2,summary:[{source:'교안',text:'도식',refs:['P2']}]},{slide:3,summary:['미진도']}],recall_questions:['n1','n3','P2','ink-p1','P1','P3'].map((ref,i)=>({slide:[1,1,2,1,2,3][i],type:'개념',question:ref,answer:'답',refs:[ref]}))});
  const text=verifyGuide(doc(),{...ctx,sentNoteIds:p.sentNoteIds});
  assert.deepEqual(text.questions.map(q=>q.question),['n1']);
  assert.equal(text.stats.downgraded,3);assert.deepEqual(text.stats.droppedSlides,[3]);assert.equal(text.slides[0].evidence.length,1);
  const pictures=verifyGuide(doc(),{...ctx,sentNoteIds:p.sentNoteIds,picturePages:[1,2],ink:{kind:'mine',pages:[1]}});
  assert.deepEqual(pictures.questions.map(q=>q.question),['n1','P2','ink-p1']);assert.equal(pictures.stats.downgraded,1);
});
test('Gemini: 중간 응답·추론을 복습 노트로 표시하지 않는다',async()=>{
  const call=finishReason=>generateWithGemini({apiKey:'qa',prompt:'qa',fetchImpl:async()=>({ok:true,json:async()=>({candidates:[{finishReason,content:{parts:[{thought:true,text:'생각'},{text:'응답'}]}}]})})});
  assert.equal(await call('STOP'),'응답');await assert.rejects(call('MAX_TOKENS'),/끊겼/);
});
test('Gemini: 선택한 추론 수준만 적용하고 모델 기본값이면 설정을 생략한다',async()=>{
  const calls=[];
  const run=(model,effort)=>generateWithGemini({model,effort,apiKey:'qa',prompt:'qa',fetchImpl:async (url,o)=>{
    calls.push(JSON.parse(o.body).generationConfig);
    return {ok:true,json:async()=>({candidates:[{finishReason:'STOP',content:{parts:[{text:'{}'}]}}]})};
  }});
  await run('gemini-3.6-flash','high');await run('gemini-3.1-flash-lite','minimal');await run('gemini-3.6-flash','');
  assert.deepEqual(calls.map(c=>c.thinkingConfig?.thinkingLevel),['HIGH','MINIMAL',undefined]);
  await assert.rejects(run('gemini-3.8-flash','minimal'),/추론/);
  await assert.rejects(run('custom-model','medium'),/추론/);
  assert.equal(calls.length,3);
});
test('OpenCode: 로컬 서버로만 글을 보내고 다른 모델로 자동 전환하지 않는다',async()=>{
  const previous=globalThis.location;
  try {
    let calls=0;
    const run=()=>generateWithOpenCode({apiKey:'qa-example',prompt:'테스트',route:'console',fetchImpl:async(url,o)=>{
      calls++;assert.equal(url,'http://localhost:4318/api/opencode');assert.deepEqual(JSON.parse(o.body),{route:'console',model:'deepseek-v4.1-flash',prompt:'테스트'});
      assert.equal(o.credentials,'omit');assert.equal(o.redirect,'error');assert.equal(o.headers.Authorization,'Bearer qa-example');return {ok:false,status:429};
    }});
    globalThis.location=new URL('http://localhost:4318/');await assert.rejects(run(),/한도/);
    globalThis.location=new URL('https://example.invalid/');await assert.rejects(run(),/localhost/);assert.equal(calls,1);
  } finally {globalThis.location=previous;}
});
