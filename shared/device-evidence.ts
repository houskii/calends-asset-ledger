import type { DeviceState, LedgerEntry } from './asset-ledger.ts';
import type { Movement } from './cash-flow.ts';

export function normalModel(text = '') {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(?:任天堂|nintendo)\s*(?=switch)/g, '')
    .replace(/(?:\bns\s*2\b|switch\s*二代)/g, 'switch2')
    .replace(/play\s*station\s*(?=\d)/g, 'ps')
    .replace(/iphone\s*(?=\d)/g, 'ip')
    .replace(/小米(?=\d)/g, 'mi')
    .replace(/(\d)\s*ultra/g, '$1u')
    .replace(/[\s._\-·()（）【】/]/g, '');
}

export type OwnerHint = 'self' | 'partner' | 'family' | 'child' | 'parents';

/** Only an unambiguous whole annotation is a status. "没送人", gifts received,
 * planned disposals and descriptions of an accessory must keep their original meaning. */
export function stateFromNote(text?: string): DeviceState | undefined {
  const note = text
    ?.normalize('NFKC')
    .trim()
    .replace(/[。!！.]+$/, '')
    .trim();
  if (!note) return;
  if (/^(?:已经|已)?(?:送人|送出|赠予他人|送给别人|转赠)(?:了)?$/.test(note)) return 'gifted';
  if (/^(?:已经|已)?(?:丢失|遗失|弄丢|找不到|丢了)(?:了)?$/.test(note)) return 'lost';
  if (/^(?:已经|已)?(?:扔|扔掉|丢掉|丢弃|弃置|报废|直接扔|直接丢)(?:了)?$/.test(note)) return 'discarded';
  if (/^(?:在|正在|已经|已|目前)?(?:吃灰|闲置|搁置|落灰)(?:中|了)?$/.test(note)) return 'idle';
  if (/^(?:已经|已)?(?:坏了|坏掉|损坏|故障)(?:了)?$/.test(note)) return 'damaged';
  if (/^(?:在用|正常使用|使用中)$/.test(note)) return 'in-use';
}

export function ownerFromNote(note = ''): OwnerHint | undefined {
  if (/家庭共用|共用|全家/.test(note)) return 'family';
  if (/老婆|媳妇|太太|妻子|女主人|爱人/.test(note)) return 'partner';
  if (/孩子用|宝宝用|给孩子|给宝宝|小孩|孩子的|给儿子|给女儿|(?:，|,|\s)孩子$/.test(note)) return 'child';
  if (/父母|给爸|给妈|爸爸用|妈妈用/.test(note)) return 'parents';
  if (/本人|自己用|自用/.test(note)) return 'self';
}

// Keep the full local description intact. Strip optional ownership clauses only
// for the suggested name and for matching a purchase to a repair or receipt.
export function deviceLabel(e: Pick<LedgerEntry, 'note' | 'deviceNote' | 'deviceModel'>) {
  if (e.deviceModel?.trim()) return e.deviceModel.trim();
  const note = e.deviceNote?.trim();
  if (!note || stateFromNote(note)) return stateFromNote(e.note) ? '' : (e.note?.trim() ?? '');
  const label = note
    .replace(/^(?:买给|送给|给)?(?:老婆|媳妇|妻子|女主人|本人|自己|孩子|父母|宝宝|全家|家庭共用|自用)(?:买的|用的|的|用)?[\s，,、：:/-]*/, '')
    .replace(/[\s，,、：:/-]*(?:买给|送给|给)?(?:老婆|媳妇|妻子|女主人|本人|自己|孩子|父母|宝宝|全家|家庭共用|共用|自用)(?:自用|用|的)?$/, '')
    .trim();
  return label || e.note?.trim() || '';
}

export function deviceType(text: string) {
  const n = text.normalize('NFKC').trim();
  if (!n) return;
  if (
    /手柄|游戏机|游戏主机|掌机|游戏设备|任天堂|nintendo|\bns\s*2\b|\bswitch(?:\s*[12])?\b|switch\s*(?:oled|lite|二代)|steam\s*deck|xbox|play\s*station|(?:^|[^a-z])ps\s*[345]|pico\s*\d|rog\s*ally|legion\s*go|quest\s*[23]/i.test(
      n,
    )
  )
    return 'gaming';
  if (/耳机|音响|音箱|airpods|buds|头戴式/i.test(n)) return 'audio';
  if (/手表|手环|watch/i.test(n)) return 'watch';
  if (/平板|ipad|mipad|matepad/i.test(n)) return 'tablet';
  if (/相机|照相|无人机|镜头|go ultra|微单|单反|gopro|insta360/i.test(n)) return 'camera';
  if (/手机|iphone|(?:^|[^a-z])ip\s*\d{1,2}|小米\s*\d|红米|一加\s*\d|华为\s*(?:mate|pura)|pixel\s*\d|galaxy\s*[sz]\d|^(?:mi)?\d{1,2}(?:u|ultra)$/i.test(n))
    return 'phone';
  if (/打印|3d\s*printer/i.test(n)) return 'printer';
  if (/nas|存储|路由器|群晖|极空间/i.test(n)) return 'storage';
  if (/电脑|主机|笔记本|游戏本|主板|内存|外设|显示器|显卡|键盘|鼠标|妙控板|机箱|迷你机|macbook|mac\s*mini|imac|laptop|thinkpad|cpu|gpu|rtx\s*\d/i.test(n))
    return 'computer';
  if (/硬盘|ssd|nvme/i.test(n)) return 'storage';
  if (partOf({ note: n })) return 'computer';
}

export function repairModel(e: LedgerEntry) {
  const m = /^(.{2,35}?)(?:换电池|换屏|换主板|维修|修理|更换电池|换硬盘)\s*$/i.exec(deviceLabel(e));
  return m && /[a-z]/i.test(m[1]) && /\d/.test(m[1]) ? normalModel(m[1]) : undefined;
}

export function unclaimedExpense(m: Movement) {
  const e = m.entry;
  return m.treatment === 'spend' && m.cost > 0 && e.kind === 'expense' && !e.treatment && !e.excluded && !e.assetId && !e.planId && e.category === '电器数码';
}

export type Part = 'processor' | 'ram' | 'disk' | 'supply' | 'fan' | 'gpu' | 'case' | 'board';
export function partOf(e: Pick<LedgerEntry, 'note' | 'deviceNote' | 'deviceModel'>): Part | undefined {
  const t = normalModel(deviceLabel(e));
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
  const model = normalModel(deviceLabel(e));
  if (
    !e.subcategory &&
    e.amount >= 500 &&
    /^(?:mi|ip|小米)?\d{1,2}(?:u|pro|max|s|promax)$/.test(model) &&
    repairs.get(model)?.some((x) => x.date > e.date && x.currency === e.currency && (x.book ?? '') === (e.book ?? ''))
  )
    return 'phone';
}
