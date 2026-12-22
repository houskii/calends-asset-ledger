# Asset Ledger 扩展

这个分支保留 Calends 的订阅模型，并新增一层通用资产账本。

## 数据边界

- `subscriptions` 继续表示周期计划、订阅、保险、房贷和持有费用。
- `ledgerEntries` 表示普通消费、收入、转账、退款、报销和债务流水。
- `assets` 表示现金、投资、房产、车辆、数字资产和应收资产的估值快照。
- 统计按币种保留，不在缺少汇率时强行合并不同币种。

## API

- `GET /api/asset-ledger` 读取流水、资产和汇总。
- `POST /api/asset-ledger` 合并或替换流水与资产，默认使用 `merge`。
- `PUT /api/asset-ledger/entries/<id>` 写入一条流水。
- `DELETE /api/asset-ledger/entries/<id>` 删除一条流水。
- `PUT /api/asset-ledger/assets/<id>` 写入一条资产快照。
- `DELETE /api/asset-ledger/assets/<id>` 删除一条资产快照。

## 钱迹同步

钱迹适配器现在可以同时生成 Calends CSV 和资产账本 JSON。

```powershell
npx tsx integrations/qianji/src/cli.ts `
  .\\asset-ledger-export.json `
  --out .\\calends-import.csv `
  --ledger-out .\\asset-ledger.json
```

生成的 JSON 可以直接作为 `/api/asset-ledger` 的请求体。重复导入使用稳定 ID，不会复制已经存在的记录。

## NAS 部署

在 NAS 终端执行以下命令。执行到 `sudo` 时在 NAS 终端输入密码。

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/houskii/calends-asset-ledger/feature/asset-ledger-core/deploy/nas-asset-ledger.sh)
```

脚本沿用 `calends` Compose 项目和 `calends_calends-data` 数据卷。源码和数据卷分开，后续可以回退分支而不影响账本数据。

脚本默认使用 NAS 可达的 `registry.zenithspace.net` 拉取 Node 基础镜像。如需更换镜像源，可以在执行前设置 `NODE_IMAGE` 环境变量。
