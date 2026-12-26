import test from 'node:test';
import assert from 'node:assert/strict';
import { convertQianjiSnapshot, toCalendsCsv } from '../src/convert.ts';

test('converts living and asset holding plans without guessing unsupported rows', () => {
  const result = convertQianjiSnapshot({
    accounts: [{ id: 'wx', name: '微信' }],
    plans: [
      { id: 'rent-1', name: '房租', amountFen: 320000, currency: 'CNY', cycle: 'monthly', startDate: '2026-01-01', accountId: 'wx' },
      { id: 'car-1', name: '车辆保险', amountFen: 120000, kind: 'asset_holding_fee', cycle: 'yearly', startDate: '2026-02-01' },
      { id: 'unknown', name: '未知周期', amountFen: 10, startDate: '2026-01-01' },
    ],
  });
  assert.equal(result.sourcePlans, 3);
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].paymentAccount, '微信');
  assert.match(result.rows[1].tags, /kind:asset-holding-fee/);
  assert.equal(result.issues[0].id, 'unknown');
  assert.match(toCalendsCsv(result.rows), /房租,CNY,3200/);
});

test('does not export deleted or duplicate plans', () => {
  const result = convertQianjiSnapshot({
    plans: [
      { id: 'a', name: 'A', amount: 1, cycle: 'weekly', start: '2026-01-01' },
      { id: 'a', name: 'A duplicate', amount: 1, cycle: 'weekly', start: '2026-01-01' },
      { id: 'b', name: 'B', amount: 1, cycle: 'weekly', start: '2026-01-01', status: 'deleted' },
    ],
  });
  assert.equal(result.rows.length, 1);
  assert.equal(result.issues[0].reason, '同一快照中计划 ID 重复');
});
