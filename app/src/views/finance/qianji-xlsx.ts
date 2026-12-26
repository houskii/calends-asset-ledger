import { unzipSync, strFromU8 } from 'fflate';
import { qianjiRows } from '../../../../shared/qianji-import.ts';

function parse(data: Uint8Array) {
  const text = strFromU8(data);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('Unsafe XML');
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('Malformed XLSX');
  return xml;
}
function cellText(x: Element) {
  return [...x.getElementsByTagNameNS('*', 't')]
    .map((t) => t.textContent ?? '')
    .join('')
    .trim();
}
/** Only the two XML data parts are decoded. Embedded images, URLs and formulas never execute. */
export function parseQianjiXlsx(data: Uint8Array) {
  if (data.length > 32 * 1024 * 1024) throw new Error('XLSX exceeds 32 MiB');
  let size = 0;
  const parts = new Set<string>();
  const files = unzipSync(data, {
    filter: (part) => {
      if (!['xl/worksheets/sheet1.xml', 'xl/sharedStrings.xml'].includes(part.name)) return false;
      if (parts.has(part.name)) throw new Error('Duplicate sheet data');
      parts.add(part.name);
      size += part.originalSize;
      if (!Number.isSafeInteger(size) || size > 64 * 1024 * 1024) throw new Error('Sheet exceeds 64 MiB');
      return true;
    },
  });
  const sheet = files['xl/worksheets/sheet1.xml'];
  if (!sheet) throw new Error('No QianJi 账单 sheet');
  const strings = files['xl/sharedStrings.xml'];
  const shared = strings ? [...parse(strings).getElementsByTagNameNS('*', 'si')].map(cellText) : [];
  const table: string[][] = [];
  for (const row of parse(sheet).getElementsByTagNameNS('*', 'row')) {
    const line: string[] = [];
    for (const cell of row.getElementsByTagNameNS('*', 'c')) {
      if (cell.getElementsByTagNameNS('*', 'f').length) throw new Error('Formula found. Select the original export.');
      const col = cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
      const index = col ? [...col].reduce((v, c) => v * 26 + c.charCodeAt(0) - 64, 0) - 1 : line.length;
      if (index < 0 || index > 255) throw new Error('Unexpected column');
      const type = cell.getAttribute('t');
      const raw = cell.getElementsByTagNameNS('*', 'v')[0]?.textContent?.trim() ?? '';
      if (index in line || (type === 's' && (!/^\d+$/.test(raw) || Number(raw) >= shared.length))) throw new Error('Invalid cell or shared string reference');
      line[index] = type === 's' ? (shared[Number(raw)] ?? '') : type === 'inlineStr' ? cellText(cell) : raw;
    }
    if (line.some(Boolean)) table.push(Array.from(line, (x) => x ?? ''));
  }
  return qianjiRows(table);
}
