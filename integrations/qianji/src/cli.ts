import { readFile, writeFile } from 'node:fs/promises';
import { convertQianjiSnapshot, toCalendsCsv } from './convert.ts';

const args = process.argv.slice(2);
const inputPath = args.find((arg) => !arg.startsWith('-'));
const outIndex = args.indexOf('--out');
const outPath = outIndex >= 0 ? args[outIndex + 1] : undefined;
if (!inputPath || !outPath) {
  console.error('用法：node --experimental-strip-types integrations/qianji/src/cli.ts <snapshot.json> --out <calends.csv>');
  process.exitCode = 2;
} else {
  const input = JSON.parse(await readFile(inputPath, 'utf8')) as unknown;
  const result = convertQianjiSnapshot(input);
  await writeFile(outPath, toCalendsCsv(result.rows), 'utf8');
  console.log(JSON.stringify({ output: outPath, sourcePlans: result.sourcePlans, exported: result.rows.length, issues: result.issues }, null, 2));
  if (result.issues.length) process.exitCode = 1;
}

