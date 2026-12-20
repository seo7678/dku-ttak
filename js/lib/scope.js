// One PDF = one source coordinate system. Metadata suggestions never determine coverage.
const clean = (value) => String(value ?? '').normalize('NFKC').trim();
const key = (value) => value.toLowerCase().replace(/[\s._·-]+/gu, '');
const trimEdges = (s) => s.replace(/^[\s\[\]{}().,·|/:_–—-]+|[\s\[\]{}.,·|/:_–—-]+$/gu, '').replace(/\s*\($/u, '').trim();

// Keep the existing #week field's 1–20 range. A chapter, lecture number or semester is not a week.
const weekToken = /(?:\bweek[\s.#:-]*(\d{1,2})(?!\d)|(?:제\s*)?(?<!\d)(\d{1,2})\s*주\s*차|제\s*(\d{1,2})\s*주(?![가-힣])|주차\s*[:#]\s*(\d{1,2})(?!\d))/giu;
const weekRange = /(?:\bweek[\s.#:-]*\d{1,2}\s*(?:[-–—~～,/&]|to\b)\s*(?:week\s*)?\d|\d{1,2}\s*(?:주(?:\s*차)?)?\s*(?:[-–—~～,/&]|및)\s*(?:제\s*)?\d{1,2}\s*주)/iu;
const courseLabel = /^(?:교과목(?:명)?|과목(?:명)?|강좌명|강의명|course(?:\s+(?:name|title))?)\s*[:：]\s*/iu;
const role = /(^|[\s([\]._-])(?:강의\s*(?:자료|노트|교안|안|록)|수업\s*자료|교안|필기(?:본)?|판서(?:본)?|배포용|학생용|원본|최종(?:본)?|lecture\s*notes?|handouts?|slides?|annotated|clean|final)(?=$|[\s)\[\]._-])/giu;
const nonCourse = /(?:^(?:문서|자료|파일|제목\s*없음|무제|스캔(?:본)?|예제|목차|수업|강의|과제|복사본|scan(?:ned)?|untitled|document|file|pdf|lecture|chapter|week|notes?|syllabus|references?)(?:[\s._\d()-]*$)|(?:^|\s)(?:제?\s*\d+\s*(?:장|절|강|차시)|ch(?:apter)?\.?\s*\d)|[:：!?=]|계획서|학습\s*목표|연습\s*문제|참고\s*자료|참고\s*문헌|다음\s*(?:주|시간|수업)|지난\s*(?:주|시간)|예고|부록)/iu;
// For a bare title without a metadata label or week, prefer recognizable subject names to arbitrary prose.
const subjectTitle = /(?:[가-힣](?:역학|공학|수학|해석|학개론|개론|입문|설계|학|론|실험|실습)|기계진동|열전달|자동제어|선형대수|자료구조|알고리즘|프로그래밍|mechanics|thermodynamics|heat transfer|calculus|linear algebra|numerical (?:analysis|methods)|engineering|data structures|machine learning|programming|physics|chemistry|biology|economics|statics|dynamics|CAD)(?:\s*\(?[IVX\d]+\)?)?$/iu;

function courseName(value) {
  let s = clean(value).replace(courseLabel, '').replace(/_/gu, ' ');
  s = s.replace(/(?:19|20)\d{2}\s*(?:학년도?|년도?)?\s*[-. ]?\s*[12]\s*학기/gu, ' ')
    .replace(/(?:19|20)\d{2}\s*[-.]\s*[12](?=$|[\s.[\]()_-])/gu, ' ')
    .replace(/(?:19|20)\d{2}(?:학년도?|년도?)?|[12]\s*학기/gu, ' ')
    .replace(role, '$1').replace(/\(\s*\)|\[\s*\]/gu, ' ');
  s = trimEdges(s).replace(/\s+/gu, ' ');
  if (!/[\p{L}]/u.test(s) || nonCourse.test(s) || s.length > 64) return '';
  return s;
}

// Read only the cover. A syllabus row, exercise deadline or later reference title is not lesson metadata.
const schedule = /(?:강의|수업)\s*(?:계획|일정)|syllabus|course schedule|^목차$|^contents$/iu;
const contextLine = /예고|지난\s*주|다음\s*(?:주|수업|시간)|참고|복습|예습|마감|제출|(?:last|next|previous) week|references?|deadline|assignment/iu;

function inspectLine(line, filename, candidates) {
  const matches = [...line.matchAll(weekToken)];
  const first = matches[0];
  const before = first ? line.slice(0, first.index) : filename
    ? line.split(/(?:제\s*)?\d+\s*(?:장|차시|강)(?=$|[\s._:-])|\b(?:chapter|ch\.?|lecture)\s*\d+/iu, 1)[0]
    : line;
  const prefix = courseName(before.replace(/\d{1,2}\s*[~～–—,-]\s*$/u, ''));
  const labelled = courseLabel.test(line);
  // In prose, require a metadata row or a week heading. Ignore incidental mentions in sentences.
  const heading = !first || !trimEdges(before) || labelled || /[·|/–—:-]\s*$/u.test(before)
    || (!!prefix && subjectTitle.test(prefix));
  if (!filename && !labelled && (contextLine.test(line) || !heading)) return;

  if (first) {
    if (weekRange.test(line)) candidates.multipleWeeks = true;
    for (const m of matches) {
      const n = Number(m.slice(1).find(Boolean));
      if (n >= 1 && n <= 20) candidates.weeks.add(n);
    }
    if (prefix) candidates.courses.push(prefix);
    else if (filename) {
      const after = courseName(line.slice(first.index + first[0].length));
      if (subjectTitle.test(after)) candidates.titles.push(after);
    }
  } else if (prefix && labelled) {
    candidates.courses.push(prefix);
  } else if (prefix && subjectTitle.test(prefix)) {
    candidates.titles.push(prefix);
  }
}

/**
 * Accept the filename plus either extractPdfPages() strings or slidesFromPages() objects.
 * Unknown course is '', unknown week is null. Explicit conflicts leave the relevant field unknown.
 */
export function inferLesson({ filename = '', pages = [] } = {}) {
  const candidates = { courses: [], titles: [], weeks: new Set(), multipleWeeks: false };
  const name = clean(filename).split(/[/\\]/u).pop().replace(/\.pdf$/iu, '').replace(/_/gu, ' ');
  inspectLine(name, true, candidates);

  const first = pages?.[0];
  if (first != null && (first.index == null || first.index === 1)) {
    const text = typeof first === 'string' ? first : [first.title, first.text].filter(Boolean).join('\n');
    const lines = [...new Set(clean(text).split(/\r?\n/u).map(clean).filter(Boolean))].slice(0, 10);
    const isSchedule = lines.some((line) => schedule.test(line));
    for (const [i, line] of lines.entries()) {
      if (isSchedule && !courseLabel.test(line)) continue;
      if (i === 0 || courseLabel.test(line) || line.search(weekToken) !== -1) inspectLine(line, false, candidates);
    }
  }
  const courses = candidates.courses.length ? candidates.courses : candidates.titles;
  const course = new Set(courses.map(key)).size === 1 ? courses[0] : '';
  const week = !candidates.multipleWeeks && candidates.weeks.size === 1 ? [...candidates.weeks][0] : null;
  return { course, week };
}

function numberOf(value) {
  const n = typeof value === 'string' && /^\d+$/u.test(value.trim()) ? Number(value) : value;
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

/**
 * Start with 1..boundary, apply individual inclusions, then exclusions. Never infer a prefix from
 * the last inclusion, ink density, title, or document length. Use the original full deck as input.
 * progress = last selected source index (legacy ceiling); boundary = user's prefix before overrides.
 * Persist indices for exact membership. Exclusion wins if stale controls supply the same ID twice.
 */
export function buildScope({ pages = [], progress, excluded = [], included = [] } = {}) {
  const additions = new Set(Array.from(included ?? [], numberOf));
  const omissions = new Set(Array.from(excluded ?? [], numberOf));
  const cutoff = numberOf(progress);
  const selected = [], indices = [];
  let last = 0, end = 0;
  pages?.forEach((page, offset) => {
    if (page == null) return;
    const i = numberOf(page.index ?? offset + 1);
    if (!i) return;
    end = Math.max(end, i);
    if (omissions.has(i) || (i > cutoff && !additions.has(i))) return;
    selected.push(page);
    indices.push(i);
    last = Math.max(last, i);
  });
  return { pages: selected, indices, progress: last, boundary: Math.min(cutoff, end) };
}

// Grouping is only a suggestion. An isolated mark on a remote page cannot move the end.
export function proposeEnd(pages) {
  const marked = pages.filter(p => p.mark).map(p => p.index);
  const groups = [];
  for (const n of marked) {
    if (!groups.length || n - groups.at(-1).at(-1) > 4) groups.push([]);
    groups.at(-1).push(n);
  }
  const run = groups.filter(g => g.length >= 2 && g[0] <= 4).at(0);
  const boundary = run?.at(-1) || (marked[0] === 1 ? 1 : 0);
  return { boundary, marked, separate: marked.filter(n => n > boundary) };
}

export function pageList(indices) {
  const parts = [];
  for (let i = 0; i < indices.length; i++) {
    const start = indices[i];
    while (indices[i + 1] === indices[i] + 1) i++;
    parts.push(start === indices[i] ? String(start) : `${start}–${indices[i]}`);
  }
  return parts.join(', ');
}
