import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { runIngest } from '../local/ingest-worker.mjs';

const first = { message_id: 'm1', timestamp_ms: '1700000000000', text_body: 'Bản ghi đầu' };
const second = { message_id: 'm2', timestamp_ms: '1700000001000', text_body: 'Bản ghi cuối' };
const object = JSON.stringify({ messages: [first, second] });
const array = JSON.stringify([first, second]);

async function paths(t) {
  const dir = await mkdtemp(join(tmpdir(), 'ig-eof-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, filePath: join(dir, 'input.json'), dbPath: join(dir, 'index.sqlite') };
}

function ids(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try { return db.prepare('SELECT mid FROM messages ORDER BY ts').all().map((row) => row.mid); }
  finally { db.close(); }
}

for (const [label, partial] of [
  ['missing root close', object.slice(0, -1)],
  ['unfinished final message', object.slice(0, -5)],
  ['unclosed root array', array.slice(0, -1)],
  ['empty export', ' \r\n\t'],
]) {
  test(`reject incomplete JSON before publishing the index: ${label}`, async (t) => {
    const p = await paths(t);
    await writeFile(p.filePath, partial);
    await assert.rejects(runIngest(p), /JSON .*chưa hoàn chỉnh/);
    assert.deepEqual((await readdir(p.dir)).sort(), ['input.json']);
  });
}

for (const [label, contents, expected] of [
  ['root object with trailing whitespace', object + ' \r\n\t', ['m1', 'm2']],
  ['root array', array, ['m1', 'm2']],
  ['valid empty export', '{"messages":[]}', []],
  ['long valid string spanning stream chunks', JSON.stringify([first, { ...second, text_body: 'Đ'.repeat(270_000) }]), ['m1','m2']],
]) {
  test(`still ingests complete files: ${label}`, async (t) => {
    const p = await paths(t);
    await writeFile(p.filePath, contents);
    await runIngest(p);
    assert.deepEqual(ids(p.dbPath), expected);
  });
}

test('an incomplete replacement leaves the existing SQLite index intact', async (t) => {
  const p = await paths(t);
  await writeFile(p.filePath, JSON.stringify([second]));
  await runIngest(p);
  await writeFile(p.filePath, object.slice(0, -5));
  await assert.rejects(runIngest(p), /JSON .*chưa hoàn chỉnh/);
  assert.deepEqual(ids(p.dbPath), ['m2']);
  assert.deepEqual((await readdir(p.dir)).sort(), ['index.sqlite', 'input.json']);
});
