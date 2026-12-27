import type { LedgerEntry } from './asset-ledger.ts';
import type { Movement } from './cash-flow.ts';

export function normalModel(text = '') {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/iphone\s*(?=\d)/g, 'ip')
    .replace(/小米(?=\d)/g, 'mi')
    .replace(/(\d)\s*ultra/g, '$1u')
    .replace(/[\s._\-·()（）【】/]/g, '');
}

export function repairModel(e: LedgerEntry) {
  const m = /^(.{2,35}?)(?:换电池|换屏|换主板|维修|修理|更换电池|换硬盘)\s*$/i.exec(e.note?.trim() ?? '');
  return m && /[a-z]/i.test(m[1]) && /\d/.test(m[1]) ? normalModel(m[1]) : undefined;
}

export function unclaimedExpense(m: Movement) {
  const e = m.entry;
  return m.treatment === 'spend' && m.cost > 0 && e.kind === 'expense' && !e.treatment && !e.excluded && !e.assetId && !e.planId && e.category === '电器数码';
}

export type Part = 'processor' | 'ram' | 'disk' | 'supply' | 'fan' | 'gpu' | 'case' | 'board';
export function partOf(e: LedgerEntry): Part | undefined {
  const t = normalModel(e.note);
  if (!t || /维修|换电池|鼠标|键盘|充电|风扇支架|手机|电源线|电源适配|定金|订金|显示器|耳机|散热垫/.test(t)) return;
  if (/风扇|猫扇|cpu散热|水冷/.test(t)) return 'fan';
  if (/主板/.test(t)) return 'board';
  if (/电源|^psu/.test(t)) return 'supply';
  if (/内存|^ddr[345]/.test(t)) return 'ram';
  if (/^p\d{2,3}(pro|plus)|^sn\d{3,4}|固态|nvme|ssd/i.test(t)) return 'disk';
  if (/机箱/.test(t)) return 'case';
  if (/显卡|^(rtx|gtx|rx)\d{3,4}/.test(t)) return 'gpu';
  if (/^(?:amd|锐龙|r[3579])?\d{4}(?:g|x|x3d|xt|ge|f|k|kf|hx|h)$|^i[3579]\d{4,5}|处理器|^cpu/.test(t)) return 'processor';
}

// A component can be cheaper than the generic purchase threshold. Surface the original
// entry in the review queue without changing its accounting treatment until confirmed.
export function extraDevice(m: Movement, repairs: Map<string, LedgerEntry[]>) {
  if (!unclaimedExpense(m)) return;
  const e = m.entry;
  if (e.subcategory === '电脑' && partOf(e) === 'supply') return 'computer';
  const model = normalModel(e.note);
  if (
    !e.subcategory &&
    e.amount >= 500 &&
    /^(?:mi|ip|小米)?\d{1,2}(?:u|pro|max|s|promax)$/.test(model) &&
    repairs.get(model)?.some((x) => x.date > e.date && x.currency === e.currency && (x.book ?? '') === (e.book ?? ''))
  )
    return 'phone';
}
