import type { LedgerEntry } from './asset-ledger.ts';

export type ReviewBucket = 'service' | 'anonymous' | 'possible' | 'reference';
export type ReviewLane = 'software' | 'entertainment' | 'shopping' | 'network' | 'offline' | 'unknown' | 'usage' | 'conflict';
export interface ServiceClue {
  key: string;
  name: string;
  lane: ReviewLane;
  bucket: ReviewBucket;
  why: 'service' | 'unknown' | 'merchant' | 'card' | 'prepaid' | 'usage' | 'goods' | 'misc' | 'phone' | 'refund' | 'legacy' | 'plan' | 'native';
}
const known = (key: string, name: string, lane: ReviewLane, why: ServiceClue['why'] = 'service', bucket: ReviewBucket = 'service'): ServiceClue => ({
  key,
  name,
  lane,
  why,
  bucket,
});

// A product or plan name can identify a service. A price, account, date or
// merchant alone never identifies the plan or proves that it renewed.
const products: [RegExp, string, string, ReviewLane][] = [
  [/apple\s*one/i, 'apple-one', 'Apple One', 'entertainment'],
  [/88\s*vip|淘宝88会员/i, 'ali-vip', '88VIP', 'shopping'],
  [/京东\s*plus|jd\s*plus/i, 'jd-plus', '京东 PLUS', 'shopping'],
  [/微信读书/i, 'wechat-reading', '微信读书', 'entertainment'],
  [/qq\s*音乐/i, 'qq-music', 'QQ 音乐', 'entertainment'],
  [/网易云音乐/i, 'netease-music', '网易云音乐', 'entertainment'],
  [/爱奇艺|iqiyi/i, 'iqiyi', '爱奇艺', 'entertainment'],
  [/腾讯视频/i, 'tencent-video', '腾讯视频', 'entertainment'],
  [/优酷(?:会员|vip)?/i, 'youku', '优酷', 'entertainment'],
  [/芒果tv/i, 'mango-tv', '芒果 TV', 'entertainment'],
  [/b站漫画|哔哩哔哩漫画/i, 'bili-comics', '哔哩哔哩漫画', 'entertainment'],
  [/bilibili|哔哩哔哩|b站大会员/i, 'bilibili', '哔哩哔哩', 'entertainment'],
  [/百度网盘/i, 'baidu-drive', '百度网盘', 'software'],
  [/百度会员/i, 'baidu', '百度会员', 'software'],
  [/阿里云盘/i, 'aliyun-drive', '阿里云盘', 'software'],
  [/阿里小号/i, 'ali-phone', '阿里小号', 'network'],
  [/west\s*data/i, 'westdata', 'WestData', 'network'],
  [/新加坡\s*e?sim/i, 'sim-annual', '新加坡 SIM 卡', 'network'],
  [/宽带|宽频/i, 'broadband', '宽带', 'network'],
  [/阿里云.*域名/i, 'aliyun-domain', '阿里云域名', 'network'],
  [/域名/i, 'domain', '域名（服务商待查）', 'network'],
  [/\bchat\s*gpt\b/i, 'chatgpt', 'ChatGPT', 'software'],
  [/\bclaude\b/i, 'claude', 'Claude', 'software'],
  [/\bcursor\b/i, 'cursor', 'Cursor', 'software'],
  [/\btrae\b/i, 'trae', 'Trae', 'software'],
  [/\b(github\s*)?copilot\b/i, 'copilot', 'Copilot', 'software'],
  [/\bgemini\b/i, 'gemini', 'Gemini', 'software'],
  [/\bmidjourney\b/i, 'midjourney', 'Midjourney', 'software'],
  [/\bicloud\b/i, 'icloud', 'iCloud', 'software'],
  [/\bgoogle\s*one\b/i, 'google-one', 'Google One', 'software'],
  [/\b(?:microsoft|office)\s*365\b/i, 'ms365', 'Microsoft 365', 'software'],
  [/\b(?:netflix|奈飞)\b|奈飞会员/i, 'netflix', 'Netflix', 'entertainment'],
  [/\bspotify\b/i, 'spotify', 'Spotify', 'entertainment'],
  [/youtube\s*(premium|会员)/i, 'youtube', 'YouTube Premium', 'entertainment'],
  [/apple\s*music/i, 'apple-music', 'Apple Music', 'entertainment'],
  [/apple\s*tv\s*\+/i, 'apple-tv', 'Apple TV+', 'entertainment'],
  [/麦当劳会员|麦当劳.*随心卡|麦咖啡月卡/i, 'mcdonalds', '麦当劳会员', 'shopping'],
  [/盒马.*会员/i, 'hema', '盒马会员', 'shopping'],
  [/美团.*会员/i, 'meituan', '美团会员', 'shopping'],
  [/公园年卡/i, 'park-pass', '公园年卡', 'offline'],
  [/理发卡/i, 'hair-pass', '理发卡', 'offline'],
  [/小月卡|游戏月卡/i, 'game-pass', '游戏月卡', 'entertainment'],
];
const memberOnly: [RegExp, string, string, ReviewLane][] = [
  [/麦当劳/, 'mcdonalds', '麦当劳会员', 'shopping'],
  [/盒马/, 'hema', '盒马会员', 'shopping'],
  [/拼多多|pdd/i, 'pdd', '拼多多会员', 'shopping'],
  [/起点/, 'qidian', '起点读书', 'entertainment'],
  [/istat|istau/i, 'istat', 'iStat Menus', 'software'],
];
const branded = /会员|订阅|续费|年卡|季卡|月卡|周卡|包年|包月|包季|自动续|年费|subscription|membership|premium|(?:^|\W)vip(?:\W|$)/i;

export function membershipClue(e: LedgerEntry): ServiceClue | undefined {
  const category = (e.category ?? '').trim(),
    sub = (e.subcategory ?? '').trim(),
    note = (e.note ?? '').trim();
  const member = /会员|订阅/.test(category);
  const text = [sub, note, e.reviewNote].filter(Boolean).join(' ');
  const bill = (name: string, lane: ReviewLane, why: ServiceClue['why'], bucket: ReviewBucket = 'possible') =>
    known('receipt-' + e.id, name, lane, why, bucket);
  if (e.kind !== 'expense') {
    if (/健身卡报销|会员费报销|订阅报销/.test(note)) return bill('权益报销线索', 'conflict', 'refund', 'reference');
    return;
  }
  if (e.excluded || /平账|资产余额修改/.test(note)) return;
  if (
    /会员购|会员周边|代付.*会员/.test(note) ||
    (/梯子/.test(note) && /装修|家居|工具/.test(category)) ||
    (member && /充电器|充电头|数据线|倍思\s*\d+\s*w|手机壳|转接头/i.test(note))
  )
    return bill('商品或实物线索', 'conflict', 'goods', 'reference');
  if (/token直充|按量充值|api充值|算力充值|token充值/i.test(text)) return bill('TOKEN / 用量充值', 'usage', 'usage', 'reference');
  if (/停车|车位/.test(text) && /包月|月租|月卡|年卡|季卡/.test(text)) return bill('停车缴费', 'conflict', 'misc', 'reference');
  if (sub === '话费网费' && /电费|水费|煤气|燃气|物业费/.test(note)) return bill('水电等其他缴费', 'conflict', 'misc', 'reference');
  if (/^(?:加速器|梯子)$/.test(note) || sub === '加速器' || (member && /加速器|翻墙|梯子/.test(text))) return known('accelerator', '梯子（加速器）', 'network');
  if (/月卡/.test(note) && category === '游戏' && sub) return known('game-pass-' + encodeKey(sub), sub + ' 月卡', 'entertainment', 'card');
  if (/运动|健身|培训/.test(sub) && /月卡|季卡|年卡/.test(note)) return bill('运动或课程卡', 'offline', 'card', 'service');
  if (/会员\d+元|储值卡|预付卡|次卡|消费卡/.test(note)) return bill('储值会员或次卡', 'offline', 'prepaid', 'reference');
  if (/^(?:gpt)$/i.test(note)) return known('gpt-unverified', 'GPT（服务商待查）', 'software', 'merchant', 'possible');
  if (/^(?:mc)$/i.test(note) && member) return bill('MC（可能是麦当劳）', 'shopping', 'merchant');
  if (/^(?:西数)$/i.test(note) && /学习|会员|网络|订阅/.test(category + sub)) return bill('西数（待核对商户）', 'network', 'merchant');
  if (/知识星球/.test(note)) return known('zsxq', '知识星球', 'entertainment', 'merchant', 'possible');
  if (/知乎/.test(note)) return known('zhihu', '知乎', 'entertainment', 'merchant', 'possible');
  if (/auto\s*sleep/i.test(note)) return known('autosleep', 'AutoSleep', 'software', 'merchant', 'possible');
  if (/^(?:gv)$/i.test(note)) return bill('GV（用途待查）', 'network', 'merchant');
  if (/腾讯计算机系统|小铺$|软件服务|网络科技/.test(note) && /学习|账号|会员|订阅/.test(category + sub)) return bill('账号或平台服务', 'software', 'merchant');
  if (/(?:跳舞卡|健身卡|瑜伽课|^健身$|私教|游泳卡|健身房|年课|课程包)/.test(note)) return bill('健身或课程权益', 'offline', 'card');
  if (/SIM卡|eSIM|海外流量/i.test(note) && !/新加坡/i.test(note))
    return bill('SIM 卡或流量包', 'network', 'prepaid', e.book === '旅游' ? 'reference' : 'possible');
  for (const [pattern, key, name, lane] of products) if (pattern.test(text)) return known(key, name, lane);
  if (member) for (const [pattern, key, name, lane] of memberOnly) if (pattern.test(text)) return known(key, name, lane);
  if (/vpn|科学上网|vps|境外线路|翻墙|代理订阅/i.test(text)) return bill('网络服务', 'network', 'merchant');
  if (/AI订阅|AI会员/i.test(text)) return bill('AI 订阅（服务待查）', 'software', 'unknown', 'anonymous');
  if (member && sub === '账号') return bill('账号费用', 'software', 'unknown', 'anonymous');
  if (member || branded.test(text)) {
    const description = note && !/^(?:订阅|会员|续费|年费)$/.test(note) ? note : sub && !/^(?:会员|其他)$/.test(sub) ? sub : '';
    return bill(description ? '其他服务线索' : '未命名会员', 'unknown', description ? 'merchant' : 'unknown', description ? 'possible' : 'anonymous');
  }
  if (sub === '话费网费' || /流量包|通信费|套餐费|话费充值/.test(note)) return bill('话费或网络缴费', 'network', 'phone', 'reference');
  if (/学习|培训/.test(sub) && !note && e.currency !== 'CNY') return bill('外币学习类支出', 'software', 'merchant');
}

function encodeKey(text: string) {
  return Array.from(text)
    .map((s) => s.codePointAt(0)!.toString(36))
    .join('_')
    .slice(0, 75);
}
