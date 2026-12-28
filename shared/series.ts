import type { LedgerEntry } from './asset-ledger.ts';
import { diffDays } from './billing.ts';
import { cents, type Movement } from './cash-flow.ts';
import { declaredInterval } from './plan-cycles.ts';
import { detectRecurring, type RecurringMatch } from './recurring-detection.ts';

type Hint = [string, string];
const membership: Array<[RegExp, ...Hint]> = [
  [/apple\s*one/i, 'apple-one', 'Apple One'],
  [/加速器/, 'accelerator', '加速器'],
  [/阿里云.*域名/, 'aliyun-domain', '阿里云域名'],
  [/域名/, 'domain', '域名'],
  [/百度网盘/, 'baidu-drive', '百度网盘'],
  [/百度会员/, 'baidu', '百度会员'],
  [/起点/, 'qidian', '起点'],
  [/bilibili|哔哩哔哩/i, 'bilibili', '哔哩哔哩'],
  [/理发卡/, 'hair-pass', '理发卡'],
  [/阿里小号/, 'ali-phone', '阿里小号'],
  [/盒马/, 'hema', '盒马会员'],
  [/pdd|拼多多/i, 'pdd', '拼多多会员'],
  [/公园年卡/, 'park-pass', '公园年卡'],
  [/istau|istat/i, 'istat', 'iStat Menus'],
  [/cursor/i, 'cursor', 'Cursor'],
  [/trae/i, 'trae', 'Trae'],
  [/claude/i, 'claude', 'Claude'],
  [/chatgpt/i, 'chatgpt', 'ChatGPT'],
];
const everyday: Record<string, Hint> = {
  夜宵: ['night-food', '夜宵'],
  鸭脖: ['snacks', '零食'],
  早餐: ['breakfast', '早餐'],
  三餐: ['meals', '日常餐饮'],
  吃喝: ['meals', '日常餐饮'],
  咖啡: ['coffee', '咖啡'],
  零食: ['snacks', '零食'],
  饮料: ['drinks', '饮料'],
  水果: ['fruit', '水果'],
  交通: ['transport', '日常交通'],
  油费: ['fuel', '加油'],
  充电: ['ev', '汽车充电'],
  过路费: ['toll', '过路费'],
  停车费: ['parking', '临时停车'],
  维修保养: ['car-service', '车辆维修保养'],
  日用品: ['supplies', '日用品'],
  宠物: ['pets', '宠物用品'],
  衣服: ['clothes', '衣物'],
  美妆: ['cosmetics', '美妆个护'],
  运动: ['sport', '运动健身'],
  学习: ['study', '学习培训'],
  学习培训: ['study', '学习培训'],
  游戏: ['games', '游戏消费'],
  医疗: ['health', '医疗'],
  TOKEN直充: ['api-usage', '按量充值'],
};
function routine(key: string, name: string, evidence: string, uncertain = false): RecurringMatch {
  return { key, name, evidence, group: 'routine', cadence: 'variable', uncertain };
}
function fixed(key: string, name: string, cadence: RecurringMatch['cadence'], evidence: string, uncertain = false): RecurringMatch {
  return { key, name, cadence, evidence, group: 'fixed', uncertain };
}
function member(key: string, name: string, evidence: string): RecurringMatch {
  return { key, name, evidence, group: 'membership', cadence: 'unknown', uncertain: true };
}
function identity(value: string) {
  let id = 0;
  for (const ch of value) id = (Math.imul(id, 31) + ch.codePointAt(0)!) >>> 0;
  return id.toString(36);
}
function normalized(note: string) {
  return note
    .toLowerCase()
    .replace(/[\s，。·（）()#-]/g, '')
    .trim();
}
function baseline(e: LedgerEntry, legacyParking: boolean): RecurringMatch | undefined {
  const c = e.category ?? '',
    s = e.subcategory ?? '',
    n = e.note?.trim() ?? '';
  const text = s + ' ' + n;
  if (/west\s*data/i.test(text)) return member('westdata', 'WestData', '网络服务备注');
  if (/新加坡\s*e?sim/i.test(n) && e.book !== '旅游') return member('sim-annual', '新加坡 SIM 卡', '境外号码，续费周期待确认');
  if ((s === '话费网费' || c === '会员') && /^(?:梯子|加速器)$/.test(n)) return member('accelerator', '梯子（加速器）', '网络服务备注');
  if (c === '孩子' && /^ad$/i.test(n)) return routine('child-supplements', '儿童补充剂候选', 'AD 备注，待核实', true);
  if (e.book === '旅游' && n === '会员') return member('trip-membership', '旅行会员', '旅行账本备注，未指定服务');
  if (/^(?:旅行|旅游装备|飞机|门票|签证|住宿)$/.test(c) || e.book === '旅游' || /sim卡|海外流量|漫游|押金|会员购|理发器|耳钉|礼物|阿姨车票/i.test(n)) return;
  if (c === '汽车' && e.accountId?.includes('车贷') && !s && !n) return fixed('car-loan', '车贷卡扣款', 'month', '汽车分类与车贷卡，需核对用途', true);
  if (c === '汽车' && (/车保险|车险/.test(s) || n === '保险')) return fixed('vehicle-insurance', '车险', 'year', '合并车保险和车险，按年取主要保费');
  if (/疫苗险/.test(n)) return fixed('vaccine-insurance', '疫苗险', 'unknown', '单独险种，周期待定', true);
  if (c === '住房' && !s && !n && e.amount >= 10000) return fixed('housing-legacy', '历史住房大额付款', 'unknown', '可能为早期房租，缺少备注', true);
  if (/快递费|寄快递|^运费$/.test(n)) return routine('courier', '快递邮费', '寄递相关备注');
  if (c === '汽车' && /洗车/.test(n)) return routine('car-service', '车辆维修保养', '洗车与保养');
  if ((c === '生活' || c === '日常' || c === '孩子') && /大米|蘑菇|鸡蛋|买菜/.test(n)) return routine('groceries', '买菜与粮食', '食材备注');
  if ((c === '生活' || c === '日常') && /抽纸|洗衣液|纸巾|卷纸|垃圾袋/.test(n)) return routine('supplies', '日用品', '消耗品备注');
  if (s === '白菜' && c === '其它') return routine('unconfirmed-food', '白菜分类（待核对）', '原二级分类，具体用途未知', true);
  if (s === '运动' && /健身|私教|瑜伽课|跳舞卡/.test(n) && e.amount >= 1000) return member('sport-prepaid', '运动课程或预付卡', '课程或预付，扣费规则待核实');
  if (/^autosleep$/i.test(n)) return member('autosleep', 'AutoSleep', '应用购买，待核实续费');
  if (/^gpt$/i.test(n)) return member('gpt-unverified', 'GPT 服务', '备注未写服务商，待核实续费');
  if (c === '孩子' && n.startsWith('转账给')) return routine('childcare-allowance', '育儿转款', '核对家庭内部往来', true);
  if (c === '孩子' && /米粉|奶瓶|安抚巾|铁剂|口水巾|桃子水|大白罐|辅食|乳糖酶试纸/.test(n)) return routine('baby-supplies', '婴幼儿用品', '日常育儿消耗品');
  if (c === '电器数码' && s === '3d打印' && e.amount < 500) return routine('printing', '3D 打印耗材候选', '低额打印支出，待核对配件', true);
  if (/^阿里云域名$/.test(n)) return member('aliyun-domain', '阿里云域名', '备注为阿里云域名，续费规则待核实');
  if (n === '域名') return member('domain', '域名（服务商待查）', '备注为域名，续费规则待核实');
  if (/充电桩/.test(n)) return routine('ev', '汽车充电', '充电桩备注', true);
  if ((s === '话费网费' || c === '会员') && /梯子|vpn/i.test(n)) return member('network-service', '网络服务', '网络服务备注，待确认周期');
  if (s === '话费网费' && !/电费|水费|宽带|燃气|物业/.test(n))
    return fixed('communications', '话费与网络（未拆分）', 'variable', '包含未备注的国内通信缴费，不能确认具体运营商', true);
  if (
    legacyParking &&
    (s !== '停车费' || e.amount < 300) &&
    !/停车.*(月租|包月|月卡)/.test(n) &&
    /停车/.test(text) &&
    (/包月|月租|月卡/.test(text) || e.amount >= 500)
  )
    return fixed('parking-monthly', '定期停车', 'unknown', '原停车计划', true);
  if (/停车|车位/.test(text) && (e.amount >= 300 || /月租|包月|月卡|季卡|包季|季缴|包年|年卡|月缴|按月|按季|[个\d]月/.test(text)))
    return routine('parking-pass', '定期停车', '停车缴费，核对各阶段金额和周期', true);
  if (/金铲铲/.test(s) && !/月卡/.test(n)) return routine('jcc', '金铲铲消费', '没有明确月卡标记，按游戏消费跟踪', true);
  if (c === '会员' || c === '订阅&会员') {
    if (/充电器|充电头|数据线|倍思\s*\d+\s*w|手机壳|转接头/i.test(n)) return;
    const hit = membership.find(([pattern]) => pattern.test(text));
    if (hit) return member(hit[1], hit[2], /倍思/.test(n) ? '会员分类与备注有出入，需核对服务' : '会员分类与服务名');
    if (!n && !s && e.amount === 88 && e.currency === 'CNY') return member('vip-unverified', '未署名的 88 元会员', '金额接近 88VIP，未注明服务名');
    if (s === '账号') return member('accounts', '账号服务', '账号类，待确认服务');
  }
  if (s === '运动' && /月卡|年卡/.test(n)) return member('sport-pass', '运动卡', '有卡种，续费情况待核实');
  if (/^会员$/.test(n)) return member('membership-unknown', '未注明服务的会员', '备注为会员');
  if (/会员\d+元/.test(n)) return routine('restaurant-card', '餐饮储值', '餐饮预存，待核对', true);
  if (/^理发$/.test(s) || /^理发$|剪发/.test(n)) return routine('haircut', '理发与造型', '理发分类或备注');
  if (s === '水电煤' && !n) return fixed('utilities-unknown', '水电燃气（未拆分）', 'variable', '原分类未拆分，按总额预留', true);
  const match = detectRecurring(e);
  if (match) return match;
  if (c === '孩子' && /衣服|袜子|帽子/.test(n)) return routine('child-clothes', '儿童衣物', '儿童衣物备注');
  if (s === '充电' && c !== '汽车') return;
  if (c === '游戏') return routine('games', '游戏消费', '游戏类购买');
  if (c === '生活' && !s && /瑞幸|luckin|manner|coffee|咖啡/i.test(n)) return routine('coffee', '咖啡', '咖啡商户');
  if (s === '宠物' || /猫粮|猫砂|猫罐头/.test(n)) return routine('pets', '宠物用品', '宠物分类或耗材');
  const item = Object.hasOwn(everyday, s || c) ? everyday[s || c] : undefined;
  if (item) return routine(item[0], item[1], '同类日常消费，按各月实付统计');
}

/** Independent of payment account, exact price and bookkeeping category. Refunds inherit the source series. */
export function identifySeries(rows: Movement[], legacyParking = false) {
  const result = new Map<string, RecurringMatch>();
  const groups = new Map<string, LedgerEntry[]>();
  const patterns = new Map<string, LedgerEntry[]>();
  const add = (map: Map<string, LedgerEntry[]>, key: string, e: LedgerEntry) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(e);
  };
  for (const { entry: e, treatment } of rows) {
    if (e.kind !== 'expense' || !['spend', 'review'].includes(treatment)) continue;
    const hit = baseline(e, legacyParking);
    if (hit) {
      result.set(e.id, hit);
      add(groups, hit.key, e);
    }
    const label = normalized(e.note ?? '');
    if (!hit && treatment === 'spend' && label.length >= 2 && label.length <= 36 && !/转账|代付|退款|押金|平账|^\d+$|会员购|礼物|红包/.test(label))
      add(patterns, label, e);
  }
  // A second, cross-year pass splits main car premiums from riders, and detects the same yearly personal policy despite missing names.
  const autos = groups.get('vehicle-insurance') ?? [];
  const majors = new Map<string, LedgerEntry>();
  for (const e of autos) {
    const year = e.date.slice(0, 4);
    if ((majors.get(year)?.amount ?? -1) < e.amount) majors.set(year, e);
  }
  for (const e of autos)
    if (majors.get(e.date.slice(0, 4)) !== e) result.set(e.id, fixed('vehicle-extra', '车辆其他保费', 'unknown', '同年另有主要保费，单独核实', true));
  const policies = groups.get('insurance') ?? [];
  for (const e of policies) {
    const same = policies.filter((x) => cents(x.amount) === cents(e.amount) && Math.abs(Number(x.date.slice(5, 7)) - Number(e.date.slice(5, 7))) <= 1);
    if (new Set(same.map((x) => x.date.slice(0, 4))).size >= 2) {
      const life = same.some((x) => /人寿|寿险/.test(x.note ?? ''));
      result.set(e.id, fixed('insurance-' + cents(e.amount), life ? '家庭寿险' : '家庭保险', 'year', '相邻月份跨年同额保费，险种按最新备注推断', !life));
    }
  }
  for (const [label, es] of patterns) {
    // Explicit period in an otherwise uncategorized source is useful even for one payment.
    if (es.some((e) => declaredInterval(e.note ?? ''))) {
      for (const e of es) result.set(e.id, routine('note-' + identity(label), es[0].note!, '备注含缴费周期，待核实', true));
      continue;
    }
    if (new Set(es.map((e) => e.date.slice(0, 7))).size < 3) continue;
    const dates = es.map((e) => e.date).sort();
    if (diffDays(dates[0], dates.at(-1)!) < 50) continue;
    for (const e of es) result.set(e.id, routine('note-' + identity(label), es[0].note!, '相同备注横跨至少三个月，待核实', true));
  }
  for (const { entry, original, treatment } of rows) {
    if (treatment === 'refund' && original && result.has(original.id)) result.set(entry.id, result.get(original.id)!);
  }
  return result;
}
