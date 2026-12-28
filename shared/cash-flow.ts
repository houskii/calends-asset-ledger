import type { LedgerEntry, Treatment } from './asset-ledger.ts';

export const cents = (n: number) => Math.round(n * 100);
export const decimal = (n: number) => n / 100;
export const byTime = (a: LedgerEntry, b: LedgerEntry) => (a.date + (a.time ?? '') + a.id).localeCompare(b.date + (b.time ?? '') + b.id);

export interface Movement {
  entry: LedgerEntry;
  original?: LedgerEntry;
  treatment: Treatment;
  /** Signed, in minor units. Negative cost denotes a refund. */
  cost: number;
  reason: string;
}

export function balanceChange(e: LedgerEntry) {
  return /^(?:平账(?:记录)?|Change balance)\s*[（(]\s*[-+]?\d+(?:\.\d+)?\s*(?:~|->|→)\s*([-+]?\d+(?:\.\d+)?)\s*[)）]/i.exec(e.note?.trim() ?? '');
}

export function purchaseFamily(e: LedgerEntry): 'home' | 'device' | 'vehicle' | undefined {
  const c = e.category ?? '';
  const s = e.subcategory ?? '';
  const n = e.note ?? '';
  if (
    c === '装修' ||
    /^(智能家居|家电|家具|电器)$/.test(s) ||
    (['住房', '电器数码', '家庭', '生活', '日常', '育儿', '孩子'].includes(c) &&
      /床垫|沙发|冰箱|洗衣机|餐桌|椅子|烘干机|洗碗机|电视机|扫地机|热水器|空调(?!清洗)|衣柜挂杆|炖锅辅食机|循环扇|消毒柜|^床[+定-]|^灯$|^幕布$|小米摄像头/.test(
        n,
      ))
  )
    return 'home';
  if (e.assetId?.startsWith('asset-vehicle') && /买车|购车/.test(s)) return 'vehicle';
  if (c !== '电器数码' || /维修|押金|定金|(?:京东e?|jd)卡|代付|电池|配件|耗材|贴膜|手机壳|保护壳|数据线|相机包|充电板|换屏|话费|内购卡/i.test(n)) return;
  if (
    (/^(手机|电脑|游戏设备|NAS|耳机音响|手表|平板|相机|3d打印|网络设备|硬件)$/i.test(s) && e.amount >= 500) ||
    (/硬盘|显示器|妙控板|键盘|笔记本|显卡|耳机|iphone|ip\d{2}|ipad|mipad|watch|小米\d+|ps5|pico|airpods|go ultra|精英手柄|机箱|路由器|内存\d?|主板|无人机|照相机|xbox手柄/i.test(
      n,
    ) &&
      e.amount >= 300)
  )
    return 'device';
}

function classify(e: LedgerEntry): [Treatment, string] {
  if (e.treatment) return [e.treatment, e.reviewNote || '手动确认'];
  const c = e.category ?? '';
  const s = e.subcategory ?? '';
  const n = e.note?.trim() ?? '';
  if (e.kind === 'valuation' || /^(?:平账(?:记录)?|Change balance|资产余额修改)/i.test(n)) return ['adjustment', '账户余额校准'];
  if (e.excluded) return ['internal', '原账单不计收支'];
  if (e.kind === 'asset-buy') return ['capital', '资产购入'];
  if (e.kind === 'asset-sell' || (e.kind === 'income' && c === '二手回血')) return ['sale', '出售回款'];
  if (e.kind === 'reimbursement' || e.kind === 'refund') return ['refund', e.kind === 'refund' ? '退款' : '报销回款'];
  if (e.kind !== 'expense' && e.kind !== 'income') return ['internal', e.sourceType || '转账或债务本金'];
  if (/^(套现|取现|代付|代购|AA|媳妇转账|刷单)$/.test(c) || /^(刷单|代付|套现|取现)$/.test(s) || /套现|刷单|^代付|^(?:租车)?押金$/.test(n))
    return ['internal', '往来、押金或内部划转'];
  if (e.kind === 'income') {
    if (c === '退款') return ['refund', '未关联退款'];
    if (/^(?:公司|差旅|AI)?报销(?:款|回款)?$/i.test(n)) return ['refund', '未关联报销回款'];
    if (/^(?:lp|家人|老婆|老公)转账$/i.test(n)) return ['internal', '家庭往来'];
    return ['income', '外部收入'];
  }
  if (/^(?:退款给lp|换汇)$/i.test(n)) return ['internal', '家庭往来或换汇'];
  if (c === '电器数码' && !s && !n && e.amount >= 1000) return ['review', '未署名的数码支出，无法确认设备和持有情况'];
  if (/提前还款|提前还贷/.test(n)) return ['prepayment', '提前还款'];
  if ((/房贷|车贷/.test(s) && e.amount >= 100000) || (c === '汽车' && !s && e.amount >= 100000)) return ['review', '大额支出，需核对本金或购置'];
  if (purchaseFamily(e)) return ['capital', '购置候选，持有情况另行核实'];
  if (c === '汽车' && s === '买车') return ['review', '购车相关款项，保险或配件待核对'];
  if ((c === '育儿' && !s && !n && e.amount >= 10000) || (c === '其它' && !s && !n && e.amount >= 10000)) return ['review', '未注明用途的大额款项'];
  if (/^(孩子|育儿)$/.test(c) && (n.startsWith('转账给') || (!s && !n && e.amount >= 3000))) return ['review', '育儿转款，需确认是否为家庭内部划转'];
  if (/京东e卡|^(?:jd|e)卡$/i.test(n)) return ['review', '储值卡，核对后续消费是否已记账'];
  return ['spend', '日常实付'];
}

/** Every source row occupies exactly one bucket. Linked refunds follow their source even across months. */
export function movements(entries: LedgerEntry[]): Movement[] {
  const index = new Map(entries.map((e) => [e.id, e]));
  return entries.map((entry) => {
    const linked = entry.relatedEntryId ? index.get(entry.relatedEntryId) : undefined;
    const original = linked && linked.currency === entry.currency && linked.id !== entry.id ? linked : undefined;
    const [kind, why] = classify(entry);
    const refund = entry.kind === 'refund' || entry.kind === 'reimbursement' || kind === 'refund';
    let treatment = kind;
    let reason = why;
    if (refund && original && !entry.treatment && !entry.excluded) {
      const [parent, evidence] = classify(original);
      if (['capital', 'review', 'internal', 'prepayment', 'adjustment'].includes(parent)) treatment = parent;
      reason = '冲回原单 · ' + evidence;
    }
    return { entry, original, treatment, cost: cents(entry.amount) * (refund ? -1 : 1), reason };
  });
}

export function cashTotals(rows: Movement[]) {
  const sum = { spend: 0, income: 0, capital: 0, sale: 0, prepayment: 0, review: 0, refund: 0, internal: 0, adjustment: 0 };
  for (const m of rows) sum[m.treatment] += m.cost;
  const living = sum.spend + sum.refund;
  const outflow = living + sum.capital + sum.prepayment + sum.review;
  return { ...sum, living, outflow, balance: sum.income + sum.sale - outflow };
}
