# Extras events

`js/app.js` emits `document` CustomEvents named `ttak:<name>` through `xEmit(name, detail)`. Errors thrown inside listeners never reach the app. `detail` objects are passed by reference, so do not mutate them.

## `ttak:ready`
Emitted at the end of every `refreshGenerate()`: STEP 3 shown, progress changed, or before a Gemini run.
- `promptInput`: the exact object passed to `buildPrompt` (js/lib/prompt.js): `{course, week, slides, notes, coverage, progress, ink}`. `ink` is `{pages, kind, attached}` or `null`.
- `progress`: number, the current 진도선 page index.
- `total`: number, slide count of the analysis.
- `course`: string.
- `week`: number.

## `ttak:guide`
Emitted as the last line of `renderGuide()` when a guide exists. This includes a reload from storage and every re-render.
- `guide`: the stored doc (`S.doc`, the same object that is saved as `ttak.v2.lastGuide`): `{v, course, week, progress, autoProgress, total, engine, demo, inkKind, createdAt, labels, slides, questions, nextPreview, warnings, stats, toGuideMs, coverageStats, emphasisBySlide, quizResult}`.
- `verify`: `{slides, questions, nextPreview, warnings, stats}`, the verifyGuide result fields as stored in the doc. `stats = {slide, note, ai, downgraded, droppedSlides, unknownRefs}`. The raw verifyGuide return value is not kept in app state, so this is rebuilt from the doc.
- `progress`, `total`, `course`, `week`: copied from the doc.
- `engine`: string label, e.g. `예시 (미리 만든 결과)`, `내 AI 채팅 (붙여넣기)`, `Gemini API (모델)`.

## `ttak:quiz-done`
Emitted from `onQuizDone()` after `S.doc.quizResult` is set.
- `quiz`: the quiz state (`S.quiz`, see js/lib/quiz.js).
- `results`: `{firstPct, afterPct, total, rounds, quizMs}`, the same object as `doc.quizResult`.

## `ttak:wipe`
Emitted after 「내 기록 모두 지우기」. `detail: {}`. Extras delete their own stored data (autosave snapshot, review deck).

`xEmit` also keeps the last detail per event in `window.__ttakLast[name]`; extras replay it once at the end of `mount()` (they ignore a detail they already handled).

## `ttak:engine-error`
Emitted in the catch of `runGeminiEngine`.
- `engine`: always `'gemini'`.
- `message`: string.

## `ttak:use-guide` (listened to by app.js, emitted by extras)
`detail: {text, engine}`. `text` is a raw AI reply. app.js runs `parseReply(text)` and then `finalizeGuide(guide, engine)`. `engine` defaults to `내 AI 채팅 (붙여넣기)`. Parse errors show in `#reply-error`.

## Storage written by extras
`sessionStorage['ttak.x.errors']`: a JSON array (at most 20) of `{time, message, filename, stack, line?}`.
