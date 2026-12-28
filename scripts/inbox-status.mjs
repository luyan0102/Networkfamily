#!/usr/bin/env node
/* Report the handover inbox state in one line, so either side can check whether
 * the executing session still has queued work. Parses exchange/INBOX.md. */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const file = path.join(root, 'exchange/INBOX.md');
if (!fs.existsSync(file)) {
  console.log('NO INBOX — create exchange/INBOX.md before handing work over');
  process.exit(2);
}
const text = fs.readFileSync(file, 'utf8');
const rows = text.split('\n').filter((line) => /^\|\s*\*\*B\d+[a-z]?\*\*/.test(line));
const batches = rows.map((line) => {
  const cells = line.split('|').map((c) => c.trim());
  const id = (cells[1] || '').replace(/\*/g, '');
  const status = cells[3] || '';
  // A batch is closed only when the lead explicitly accepted it; anything else
  // (待接单 / 部分通过 / 进行中) still needs work and must count as open.
  const closed = /已交回并通过|已代做并复验/.test(status);
  return { id, title: cells[2] || '', status, open: !closed, closed };
});
const open = batches.filter((b) => b.open);
for (const b of batches) console.log(`${b.open ? 'OPEN  ' : 'CLOSED'} ${b.id}  ${b.title.slice(0, 46)}  [${b.status}]`);
console.log(`\n${open.length} open / ${batches.length} total batches`);
if (process.argv.includes('--gate')) process.exit(open.length >= 2 ? 0 : 1);
process.exit(0);
