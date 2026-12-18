import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  CREATE_FTS_SQL,
  extractSearchableText,
  fixMetaMojibake,
  normalizeMetaExportMessage,
  parseQueryConditions,
  stripAccents,
} from '../public/shared-core.js';
import { formatMessageTextHtml } from '../public/search-highlight.js';

const reencode = (text) => Buffer.from(text, 'utf8').toString('latin1');
const filter = (q) => ({ q, mode: 'norm' });

test('repairs UTF-8 bytes misread as Latin-1, including Vietnamese and emoji', () => {
  for (const text of ['Đến rồi!', 'ắ ử ợ', 'Cà phê ☕', '🙂', 'ĐẮK LẮK']) {
    const encoded = reencode(text);
    assert.notEqual(encoded, text);
    assert.equal(fixMetaMojibake(encoded), text);
  }
});

test('leaves correct strings and invalid encodings unchanged', () => {
  for (const text of ['', 'plain text', 'Cà phê', 'café', 'Â©é', 'Ã©Đ', 'hello 🙂']) {
    assert.equal(fixMetaMojibake(text), text);
  }
});

test('normalizes a synthetic Meta export message, sender, and reaction', () => {
  const message = normalizeMetaExportMessage({
    content: reencode('Đi uống cà phê nhé'),
    sender_name: reencode('Đặng'),
    timestamp_ms: 1700000000000,
    reactions: [{ reaction: reencode('👍'), actor: reencode('Nguyễn') }],
  }, 2);
  assert.equal(message.text_body, 'Đi uống cà phê nhé');
  assert.equal(message.sender.name, 'Đặng');
  assert.deepEqual(message.reactions, [{ reaction: '👍', sender_fbid: 'Nguyễn' }]);
});

test('highlights a complete decomposed match after an emoji', () => {
  const word = 'Đặng'.normalize('NFD');
  assert.equal(formatMessageTextHtml(`🙂 ${word} và ${word}!`, filter('dang')),
    `🙂 <mark>${word}</mark> và <mark>${word}</mark>!`);
  const single = 'ễ'.normalize('NFD');
  assert.equal(formatMessageTextHtml(`🙂 ${single}!`, filter('e')), `🙂 <mark>${single}</mark>!`);
});

test('highlights Vietnamese phrases with case and accent variants', () => {
  assert.equal(formatMessageTextHtml('Cà phê hoặc CAFE', filter('"CA PHE"')),
    '<mark>Cà phê</mark> hoặc CAFE');
  assert.equal(formatMessageTextHtml('Đến!', filter('đen')), '<mark>Đến</mark>!');
  assert.equal(formatMessageTextHtml('Không trùng', filter('cafe')), 'Không trùng');
});

test('preserves text escaping and link destinations around marks', () => {
  assert.equal(formatMessageTextHtml('1 < 2 & Đặng', filter('dang')),
    '1 &lt; 2 &amp; <mark>Đặng</mark>');
  assert.equal(formatMessageTextHtml('Đặng https://example.test/Đặng', filter('dang')),
    '<mark>Đặng</mark> <a href="https://example.test/Đặng" target="_blank" rel="noopener noreferrer">https://example.test/<mark>Đặng</mark></a>');
});

test('repaired Meta messages render the original spelling through FTS5 and short searches', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE messages (
      seq_idx INTEGER PRIMARY KEY, search_norm TEXT, display_text TEXT
    )`);
    const add = db.prepare('INSERT INTO messages VALUES (?, ?, ?)');
    const words = ['Đặng đi rồi', '🙂 Ca\u0300 phe\u0302 sáng', 'Trà nóng'];
    for (const [i, word] of words.entries()) {
      const message = normalizeMetaExportMessage({ content: reencode(word), sender_name: 'Tester', timestamp_ms: 1700000000000 }, i);
      add.run(i + 1, stripAccents(extractSearchableText(message)).toLowerCase(), message.text_body);
    }
    db.exec(CREATE_FTS_SQL);
    for (const [q, expectedHtml, usesFts] of [
      ['dang', '<mark>Đặng</mark> đi rồi', true],
      ['"ca phe"', '🙂 <mark>Ca\u0300 phe\u0302</mark> sáng', true],
      ['đi', 'Đặng <mark>đi</mark> rồi', false],
    ]) {
      const { whereSql, joinFts, params } = parseQueryConditions({ ...filter(q), hideReactions: false });
      if (usesFts) assert.match(joinFts, /JOIN fts_norm/);
      else assert.equal(joinFts, '');
      const rows = db.prepare(`SELECT display_text FROM messages m ${joinFts} ${whereSql}`).all(...params);
      assert.equal(rows.length, 1);
      assert.equal(formatMessageTextHtml(rows[0].display_text, filter(q)), expectedHtml);
    }
  } finally {
    db.close();
  }
});
