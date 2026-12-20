 import test from 'node:test';
 import assert from 'node:assert/strict';
 import { cleanAsset, cleanLedgerEntry, summarizeAssetLedger } from './asset-ledger.ts';
 
 test('cleans general ledger records and summarizes cash flow by currency', () => {
   const expense = cleanLedgerEntry({ id: 'q-1', date: '2026-12-01', kind: 'expense', amount: 100, currency: 'cny', category: '三餐' });
   const income = cleanLedgerEntry({ id: 'q-2', date: '2026-12-02', kind: 'income', amount: 300, currency: 'CNY', category: '工资' });
   const asset = cleanAsset({ id: 'a-1', name: '基金账户', kind: 'investment', currency: 'CNY', costBasis: 1000, marketValue: 1200, valueAsOf: '2026-12-02' });
   const summary = summarizeAssetLedger([expense, income], [asset], '2026-12-02');
   assert.equal(summary.byCurrency.CNY.expense, 100);
   assert.equal(summary.byCurrency.CNY.income, 300);
   assert.equal(summary.byCurrency.CNY.net, 200);
   assert.equal(summary.assetMarketValue.CNY, 1200);
   assert.equal(summary.assetCostBasis.CNY, 1000);
   assert.equal(summary.byCategory[0].category, '三餐');
 });
 
 test('rejects malformed general ledger records', () => {
   assert.throws(() => cleanLedgerEntry({ id: 'bad id', date: '2026-12-01', kind: 'expense', amount: 1, currency: 'CNY' }));
   assert.throws(() => cleanLedgerEntry({ id: 'q-1', date: '2026/12/01', kind: 'expense', amount: 1, currency: 'CNY' }));
   assert.throws(() => cleanAsset({ id: 'a-1', name: '基金', kind: 'investment', currency: 'CNY', valueAsOf: 'yesterday' }));
 });
 
