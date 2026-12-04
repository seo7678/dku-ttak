// PDF read errors -> Korean "situation, cause, what to do". Pure (no DOM, no pdf.js import).
// PDFs are read inside the browser, so none of these messages mention the network.

/** @param {{name?:string,size?:number,head?:string,kind?:'slides'|'ink'}} o  head = first bytes of the file as text */
export function pdfErrorMessage({ name = '', size = null, head = '', kind = 'slides' } = {}) {
  const file = kind === 'ink' ? '필기한 PDF' : '교안 PDF';
  const retry = kind === 'ink' ? '타이핑 필기를 써 주세요' : '‘텍스트 붙여넣기’를 써 주세요';
  if (size === 0) return `빈 파일이에요. ${file}를 다시 내려받아 넣어 주세요.`;
  const hasHeader = String(head).slice(0, 5) === '%PDF-';
  if (size != null && !hasHeader && name !== 'PasswordException') {
    return `PDF 파일이 아니에요. 확장자만 .pdf인 다른 파일일 수 있어요. ${file}를 넣어 주세요.`;
  }
  if (name === 'PasswordException') {
    return `비밀번호가 걸린 PDF라 읽을 수 없어요. 비밀번호를 푼 PDF를 넣거나 ${retry}.`;
  }
  if (['InvalidPDFException', 'MissingPDFException', 'UnexpectedResponseException'].includes(name) && (hasHeader || size == null)) {
    return `파일이 손상돼 읽을 수 없어요. ${file}를 다시 내려받아 넣어 주세요.`;
  }
  return `이 PDF를 읽지 못했어요. 다른 PDF를 넣거나 ${retry}.`;
}

export const PDF_NO_TEXT_MESSAGE =
  '이 PDF에서 글자를 찾지 못했어요. 스캔한 PDF는 글자가 그림이라 읽을 수 없어요. 글자를 드래그해 선택할 수 있는 PDF를 넣거나 ‘텍스트 붙여넣기’를 써 주세요.';

/** Read the first 5 bytes of a File/Blob as text. Never throws. */
export async function readPdfHead(file) {
  try {
    return await file.slice(0, 5).text();
  } catch {
    return '';
  }
}
