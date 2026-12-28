"""Read one QianJi export offline. No macros, links, formulas or remote calls."""
import argparse
from datetime import datetime
from decimal import Decimal
import json
from pathlib import Path
import re
from xml.etree import ElementTree as ET
from zipfile import ZipFile

KINDS = {
    '支出': 'expense', '收入': 'income', '转账': 'transfer', '还款': 'transfer', '报销': 'reimbursement',
    '退款': 'refund', '债务-借出': 'debt-lend', '债务-借入': 'debt-borrow', '债务-收款': 'debt-collect',
    '债务-还款': 'debt-repay', '债务-利息支出': 'expense', '债务-利息收入': 'income',
}


def read_rows(path):
    if Path(path).stat().st_size > 32 * 1024 * 1024:
        raise ValueError('XLSX exceeds 32 MiB')
    with ZipFile(path) as book:
        names = {'xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml'}
        parts = [p for p in book.infolist() if p.filename in names]
        if len(parts) != len({p.filename for p in parts}) or sum(p.file_size for p in parts) > 64 * 1024 * 1024:
            raise ValueError('Invalid or oversized spreadsheet')
        def xml(name):
            data = book.read(name)
            if re.search(br'<!DOCTYPE|<!ENTITY', data, re.I):
                raise ValueError('Unsupported XML')
            return ET.fromstring(data)

        def strings(node):
            return ''.join(t.text or '' for t in node.findall('.//{*}t'))
        shared = ([strings(i) for i in xml('xl/sharedStrings.xml')]
                  if 'xl/sharedStrings.xml' in book.namelist() else [])
        # Explicit column references also support sparse exports.
        for row in xml('xl/worksheets/sheet1.xml').findall('.//{*}row'):
            cells = {}
            for j, c in enumerate(row.findall('{*}c')):
                if c.find('{*}f') is not None:
                    raise ValueError('Formula found, please use the original QianJi export')
                col = re.sub('[0-9]', '', c.get('r', '')) or str(j)
                raw = c.findtext('{*}v') or ''
                if col in cells or (c.get('t') == 's' and (not raw.isdigit() or int(raw) >= len(shared))):
                    raise ValueError('Invalid cell or shared string reference')
                cells[col] = (shared[int(raw)] if c.get('t') == 's' else
                              strings(c) if c.get('t') == 'inlineStr' else raw).strip()
            if any(cells.values()):
                yield cells


def convert(path):
    it = read_rows(path)
    headers = next(it)
    needed = {'ID', '时间', '金额', '类型', '币种', '分类', '备注', '账单标记', '关联账单', '账本', '账户1', '账户2', '二级分类'}
    nonempty = [v for v in headers.values() if v]
    if len(nonempty) != len(set(nonempty)):
        raise ValueError('Duplicate column names')
    if not needed <= set(headers.values()):
        raise ValueError('Missing columns: ' + str(needed - set(headers.values())))
    ids = {}
    entries = []
    for n, cells in enumerate(it, 2):
        x = {v: cells.get(k, '') for k, v in headers.items()}
        source_id = 'qianji-' + x['ID']
        if not x['ID'] or not re.fullmatch('[a-zA-Z0-9_-]{1,120}', source_id):
            raise ValueError(f'Invalid or duplicate ID at row {n}')
        if not re.fullmatch(r'\d+(?:\.\d{1,2}0*)?', x['金额']) or not re.fullmatch(r'\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d', x['时间']):
            raise ValueError(f'Unexpected timestamp or amount at row {n}')
        amount = Decimal(x['金额'])
        if not amount.is_finite() or amount < 0 or amount != amount.quantize(Decimal('0.01')):
            raise ValueError(f'Unsupported amount at row {n}')
        if x['类型'] not in KINDS or not re.fullmatch('[A-Z]{3,12}', x['币种']):
            raise ValueError(f'Unsupported type or currency at row {n}')
        if x.get('账单标记') not in ('', '不计收支') or any(Decimal(x.get(k) or '0') for k in ('手续费', '优惠券')):
            raise ValueError(f'Check non-standard adjustments at row {n}')
        stamp = datetime.fromisoformat(x['时间'])
        row = dict(id=source_id, date=stamp.date().isoformat(), time=stamp.time().isoformat(),
                   source='qianji', sourceType=x['类型'], kind=KINDS[x['类型']],
                   currency=x['币种'], amount=float(amount))
        for key, col in [('category', '分类'), ('subcategory', '二级分类'), ('accountId', '账户1'),
                         ('toAccountId', '账户2'), ('note', '备注'), ('book', '账本')]:
            if x.get(col):
                row[key] = x[col]
        if x['账单标记']:
            row['excluded'] = True
        if x['关联账单']:
            row['relatedEntryId'] = 'qianji-' + x['关联账单']
        if x.get('标签'):
            row['tags'] = [x['标签']]
        if x.get('已报销') == '是':
            row['reimbursed'] = True
        if source_id in ids and row != ids[source_id]:
            raise ValueError(f'Conflicting revisions at row {n}')
        ids[source_id] = row
        entries.append(row)
    if not entries:
        raise ValueError('Empty source')
    return {'mode': 'merge', 'entries': entries}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('xlsx', type=Path)
    parser.add_argument('output', type=Path)
    options = parser.parse_args()
    body = convert(options.xlsx)
    options.output.write_text(json.dumps(body, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f"Read {len(body['entries'])} transactions")
