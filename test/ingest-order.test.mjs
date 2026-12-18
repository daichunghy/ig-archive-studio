import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { runIngest } from '../local/ingest-worker.mjs';

async function importArchive(t, data) {
  const dir = await mkdtemp(join(tmpdir(), 'ig-archive-order-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const filePath = join(dir, 'synthetic.json');
  const dbPath = join(dir, 'archive.sqlite');
  await writeFile(filePath, JSON.stringify(data));
  await runIngest({ filePath, dbPath });
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const [{ mid, search_raw: searchRaw, search_norm: searchNorm }] = db.prepare(
      'SELECT mid, search_raw, search_norm FROM messages',
    ).all();
    const [{ name }] = db.prepare('SELECT name FROM senders').all();
    return { mid, searchRaw, searchNorm, name };
  } finally {
    db.close();
  }
}

const reencode = (text) => Buffer.from(text, 'utf8').toString('latin1');
const messages = [{
  sender_name: reencode('Đặng'),
  timestamp_ms: 1700000000000,
  content: reencode('Gửi Đức lịch học'),
}];
const participants = [{ name: reencode('Đặng') }];

for (const [keyOrder, archive] of [
  ['participants first', { participants, messages }],
  ['messages first', { messages, participants }],
  ['standalone messages array', messages],
]) {
  test(`imports Meta Vietnamese text with ${keyOrder}`, async (t) => {
    assert.deepEqual(await importArchive(t, archive), {
      mid: 'meta_1700000000000_0',
      searchRaw: 'Gửi Đức lịch học',
      searchNorm: 'gui duc lich hoc',
      name: 'Đặng',
    });
  });
}

test('preserves the original ID and structured body from the native archive format', async (t) => {
  const archive = { messages: [{
    id: 'native-1',
    sender: { name: 'Đặng', id: 'native-sender' },
    timestamp_ms: 1700000000000,
    content: { __typename: 'SlideMessageText', text_body: 'Gửi Đức lịch học' },
  }] };
  assert.deepEqual(await importArchive(t, archive), {
    mid: 'native-1',
    searchRaw: 'Gửi Đức lịch học',
    searchNorm: 'gui duc lich hoc',
    name: 'Đặng',
  });
});
