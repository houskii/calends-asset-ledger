# 钱迹 → Calends 适配器

这个目录提供一个保守的单向同步入口。钱迹/资产簿仍然是事实来源，Calends 只接收已经被明确建模为“周期计划”的记录，用来展示下次发生时间、年度成本和提醒。

## 数据边界

- 只读取资产簿 v2 快照里的 `plans`（也兼容 `scheduledItems`、`recurringPlans`、`recurring`）。
- `active`、缺失金额、缺失开始日或无法识别周期的记录会进入 `issues`，不会猜测后写入。
- 计划 ID 会写入 Calends 的 `Notes`，钱迹原始交易不会被重建成订阅。
- `asset_holding_fee`、`holding_fee`、`asset-cost` 等计划会标记为 `asset-holding-fee`，这表示“持有费用计划”，不表示资产估值或收益。
- 适配器输出 Calends 已支持的 CSV，导入前可以在 Calends 的预览中继续核对。

## 用法

```powershell
node --experimental-strip-types integrations/qianji/src/cli.ts `
  .\asset-ledger-export.json `
  --out .\calends-import.csv
```

导入 Calends 后，重复运行会生成相同的计划行。当前版本是单向的，不能从 Calends 反写钱迹，也不会自动把实际扣款补写回资产簿。

## 推荐同步流程

1. 在资产簿中保存钱迹原件，并完成账户、分类和成员映射。
2. 从资产簿导出账本快照，运行本适配器。
3. 在 Calends 中预览 CSV，检查周期、金额和支付账户后导入。
4. 实际发生的扣款继续在钱迹中采集。下一轮导出只更新计划，不覆盖 Calends 已有的历史付款。

这样可以把“采集”和“周期管理”分开，避免把提醒软件当成第二个总账。

