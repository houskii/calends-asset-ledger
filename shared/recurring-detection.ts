import type { LedgerEntry } from './asset-ledger.ts';

export interface RecurringMatch {
  key: string;
  name: string;
  group: 'fixed' | 'routine' | 'membership';
  cadence: 'month' | 'year' | 'half-year' | 'unknown' | 'variable';
  evidence: string;
  uncertain?: boolean;
}

// These identify candidates, not proof that a charge is still active. In particular,
// an unlabeled utility or membership cannot be assigned to a specific provider.
export function detectRecurring(entry: LedgerEntry): RecurringMatch | undefined {
  if (entry.kind !== 'expense' && entry.kind !== 'refund') return undefined;
  const category = entry.category?.trim() ?? '';
  const sub = entry.subcategory?.trim() ?? '';
  const note = entry.note?.trim() ?? '';
  const text = `${category} ${sub} ${note}`;
  const match = (
    key: string,
    name: string,
    group: RecurringMatch['group'],
    cadence: RecurringMatch['cadence'],
    evidence: string,
    uncertain = false,
  ): RecurringMatch => ({
    key,
    name,
    group,
    cadence,
    evidence,
    ...(uncertain ? { uncertain: true } : {}),
  });
  if (/会员购|理发器|耳钉|押金|礼物|车票/.test(text)) return undefined;
  if (/物业费/.test(text)) return match('property-fee', '物业费', 'fixed', 'year', '物业费');
  if (/房贷/.test(text) && entry.amount < 100000 && !/提前还|一次性还/.test(text)) return match('mortgage', '房贷', 'fixed', 'month', '房贷');
  if (/车贷/.test(text) && entry.amount < 100000 && !/提前还|一次性还/.test(text)) return match('car-loan', '车贷', 'fixed', 'month', '车贷');
  if (/房租|租金/.test(text)) return match('rent', '房租', 'fixed', 'unknown', '房租或租金', true);
  if (/宽带/.test(text)) return match('broadband', '宽带', 'fixed', 'unknown', '宽带', true);
  if (/电费/.test(text)) return match('electricity', '电费', 'fixed', 'variable', '电费');
  if (/水费/.test(text)) return match('water', '水费', 'fixed', 'variable', '水费');
  if (/燃气|天然气|煤气/.test(text)) return match('gas', '燃气费', 'fixed', 'variable', '燃气');
  if (sub === '水电煤' && !note) return match('utilities-unknown', '水电煤（未区分）', 'fixed', 'variable', '水电煤分类，具体项目未知', true);
  if (/保险|车险/.test(text) && category !== '旅行') return match('insurance', '保险', 'fixed', 'unknown', '保险，险种和周期待核实', true);
  if (/停车/.test(text) && (/包月|月租|月卡/.test(text) || entry.amount >= 500))
    return match('parking-monthly', '月租停车', 'fixed', 'unknown', '停车包月或较大额停车费，待核实', true);
  if (/乳糖酶/.test(text) && !/试纸/.test(text)) return match('lactase', '乳糖酶', 'routine', 'variable', '乳糖酶');
  if (category === '孩子' && entry.amount >= 3000 && entry.amount <= 10000 && (!note || /转账/.test(note)))
    return match('childcare-allowance', '育儿支出（待核实）', 'routine', 'variable', '较大额育儿支出或转账', true);
  if (/奶粉/.test(text)) return match('baby-formula', '孩子奶粉', 'routine', 'variable', '奶粉');
  if (/纸尿裤|尿不湿/.test(text)) return match('diapers', '纸尿裤', 'routine', 'variable', '纸尿裤');
  if (/理发|剪发|美发/.test(text) || (sub === '造型' && !note)) return match('haircut', '理发造型', 'routine', 'variable', '理发或造型分类', true);
  if (/家政|保洁|保姆|月嫂/.test(text)) return match('home-service', '家庭服务', 'routine', 'variable', '家政或育儿服务', true);
  if (category === '育儿' && !sub && !note && entry.amount >= 10000)
    return match('home-service-unknown', '育儿服务（待核实）', 'routine', 'variable', '较大额未备注育儿支出', true);
  if (/TOKEN直充|token充值|api充值|用量充值/i.test(text)) return undefined;
  if (/小月卡|游戏月卡/.test(text)) return match('game-pass', '游戏月卡', 'membership', 'unknown', '游戏月卡，周期待核实', true);
  if (/Apple One/i.test(text) && !note) return match('apple-one', 'Apple One', 'membership', 'unknown', 'Apple One，周期待核实', true);
  if (/京东Plus/i.test(text)) return match('jd-plus', '京东 Plus', 'membership', 'unknown', '京东 Plus，周期待核实', true);
  if (/88VIP/i.test(text)) return match('ali-vip', '88VIP', 'membership', 'unknown', '88VIP，周期待核实', true);
  if (/QQ音乐/i.test(text)) return match('qq-music', 'QQ音乐', 'membership', 'unknown', 'QQ音乐，周期待核实', true);
  if (/微信读书/.test(text)) return match('wechat-reading', '微信读书', 'membership', 'unknown', '微信读书，周期待核实', true);
  if (/麦当劳会员/.test(text) || (category === '会员' && /^(麦当劳|mc)$/i.test(note)))
    return match('mcdonalds', '麦当劳会员', 'membership', 'unknown', '麦当劳会员，周期待核实', true);
  if (/AI订阅|chatgpt|claude|cursor|\bgpt\b|\btrae\b/i.test(text))
    return match('ai-subscription', 'AI订阅', 'membership', 'unknown', 'AI订阅，服务和周期待核实', true);
  if (category === '会员' || category === '订阅&会员')
    return match('membership-unknown', '其他会员（待核实）', 'membership', 'unknown', '会员分类，项目和周期待核实', true);
  return undefined;
}
