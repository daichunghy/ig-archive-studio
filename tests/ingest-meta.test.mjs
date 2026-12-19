import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { runIngest } from '../local/ingest-worker.mjs';

const mojibake = (text) => Buffer.from(text).toString('latin1');
const name = 'Hạ An';
const body = 'Hẹn ở quán cà phê';
const messages = [
  { timestamp_ms: 1700000000000, sender_name: mojibake(name), content: mojibake(body) },
  { timestamp_ms: 1700000001000, sender_name: mojibake(name), photos: [{ uri: 'https://example.invalid/photo.jpg' }] },
];
const participants = [{ name: mojibake(name) }];

async function readIndex(t, fixture) {
  const dir = await mkdtemp(join(tmpdir(), 'ig-ingest-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const filePath = join(dir, 'fixture.json');
  const dbPath = join(dir, 'index.sqlite');
  await writeFile(filePath, JSON.stringify(fixture));
  await runIngest({ filePath, dbPath });
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return {
      rows: db.prepare('SELECT mid, sender_id, search_raw, has_image FROM messages ORDER BY ts').all().map((row) => ({ ...row })),
      sender: { ...db.prepare('SELECT name, msg_count FROM senders').get() },
      matches: db.prepare("SELECT count(*) AS n FROM fts_norm WHERE fts_norm MATCH ?").get('"ca phe"').n,
    };
  } finally {
    db.close();
  }
}

for (const [label, fixture] of [
  ['participants before messages', { participants, messages }],
  ['participants after messages', { messages, participants }],
  ['root message array', messages],
]) {
  test(`Meta archive retains text, sender, search and media: ${label}`, async (t) => {
    const index = await readIndex(t, fixture);
    assert.deepEqual(index.rows, [
      { mid: 'meta_1700000000000_0', sender_id: name, search_raw: body, has_image: 0 },
      { mid: 'meta_1700000001000_1', sender_id: name, search_raw: '', has_image: 1 },
    ]);
    assert.deepEqual(index.sender, { name, msg_count: 2 });
    assert.equal(index.matches, 1);
  });
}

test('GraphQL sender, message id and structured content are unchanged', async (t) => {
  const index = await readIndex(t, {
    messages: [{
      message_id: 'graphql-1',
      timestamp_ms: '1700000000000',
      sender_fbid: 'graphql-sender',
      sender: { id: 'graphql-sender', name },
      sender_name: 'alternate metadata',
      content: { __typename: 'SlideMessageText', text_body: body },
    }],
    thread_info: { thread_title: 'Fixture' },
  });
  assert.deepEqual(index.rows, [
    { mid: 'graphql-1', sender_id: 'graphql-sender', search_raw: body, has_image: 0 },
  ]);
  assert.deepEqual(index.sender, { name, msg_count: 1 });
  assert.equal(index.matches, 1);
});
