import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { detectRecurring } from './recurring-detection.ts';
import type { LedgerEntry } from './asset-ledger.ts';

const entry = (overrides: Partial<LedgerEntry>): LedgerEntry => ({
  id: 'fictional',
  date: '2026-05-01',
  kind: 'expense',
  amount: 100,
  currency: 'CNY',
  ...overrides,
});

test('matches across categories and handles ambiguous utilities', () => {
  assert.equal(detectRecurring(entry({ category: '生活', subcategory: '水电煤', note: '宽带' }))?.key, 'broadband');
  assert.equal(detectRecurring(entry({ category: '生活', subcategory: '话费网费', note: '电费' }))?.key, 'electricity');
  assert.equal(detectRecurring(entry({ category: '日常', subcategory: '话费网费' })), undefined);
  assert.equal(detectRecurring(entry({ category: '日常', subcategory: '话费网费', note: '境外SIM卡' })), undefined);
  assert.equal(detectRecurring(entry({ subcategory: '水电煤' }))?.uncertain, true);
  assert.equal(detectRecurring(entry({ note: '物业费' }))?.cadence, 'year');
});

test('recognizes routine purchases and excludes one-off items', () => {
  assert.equal(detectRecurring(entry({ subcategory: '造型' }))?.key, 'haircut');
  assert.equal(detectRecurring(entry({ category: '孩子', note: '奶粉' }))?.key, 'baby-formula');
  assert.equal(detectRecurring(entry({ category: '孩子', note: '乳糖酶' }))?.key, 'lactase');
  assert.equal(detectRecurring(entry({ category: '孩子', note: '乳糖酶试纸' })), undefined);
  assert.equal(detectRecurring(entry({ category: '孩子', amount: 5000 }))?.uncertain, true);
  assert.equal(detectRecurring(entry({ category: '孩子', note: '理发器' })), undefined);
  assert.equal(detectRecurring(entry({ category: '吃喝', subcategory: '咖啡' })), undefined);
  assert.equal(detectRecurring(entry({ note: '公司停车包月' }))?.key, 'parking-monthly');
  assert.equal(detectRecurring(entry({ subcategory: '停车费', amount: 15 })), undefined);
});

test('separates subscriptions from purchases and usage charges', () => {
  assert.equal(detectRecurring(entry({ category: '会员', note: 'qq音乐' }))?.key, 'qq-music');
  assert.equal(detectRecurring(entry({ category: '会员', note: '微信读书' }))?.key, 'wechat-reading');
  assert.equal(detectRecurring(entry({ note: '麦当劳会员' }))?.key, 'mcdonalds');
  assert.equal(detectRecurring(entry({ category: '游戏', note: '小月卡' }))?.key, 'game-pass');
  assert.equal(detectRecurring(entry({ category: '订阅&会员', subcategory: 'TOKEN直充' })), undefined);
  assert.equal(detectRecurring(entry({ note: '哔哩哔哩会员购' })), undefined);
});

test('guards cash flow, deposits and loan prepayments', () => {
  assert.equal(detectRecurring(entry({ subcategory: '房贷', amount: 99999 }))?.key, 'mortgage');
  assert.equal(detectRecurring(entry({ subcategory: '房贷', amount: 100000 })), undefined);
  assert.equal(detectRecurring(entry({ subcategory: '租金', note: '押金' })), undefined);
  assert.equal(detectRecurring(entry({ kind: 'income', note: '物业费' })), undefined);
  assert.equal(detectRecurring(entry({ kind: 'refund', note: '物业费' }))?.key, 'property-fee');
});
