// IG Archive Studio — Browser Web Worker SQLite + OPFS Engine
// Runs completely client-side (Vercel Static Edge / Offline) with zero upload limits.

import sqlite3InitModule from './vendor/sqlite/index.mjs';
import {
  SCHEMA_VERSION,
  stripAccents,
  fixMetaMojibake,
  safeUrl,
  toYMD,
  normalizeMetaExportMessage,
  extractMediaFromMessage,
  extractSearchableText,
  compactMessageForStorage,
  createStreamingJsonScanner,
  INIT_SCHEMA_SQL,
  FINALIZE_TABLES_SQL,
  CREATE_FTS_SQL,
  parseQueryConditions,
  hydrateMessageRow,
} from './shared-core.js';

let sqlite3 = null;
let poolUtil = null;
let storageMode = 'memory'; // 'opfs' | 'memory'
let catalogDb = null;
let activeThreadKey = null;
let activeThreadDb = null;
const memDbs = new Map();

function dbFilenameFor(key) {
  return `/t_${key}.sqlite`;
}

function getFileBaseName(name) {
  return String(name || 'archive').replace(/\.json$/i, '');
}

async function computeKey(name, size) {
  const input = `${name}::${size}`;
  if (globalThis.crypto?.subtle) {
    const raw = new TextEncoder().encode(input);
    const hashBuf = await crypto.subtle.digest('SHA-1', raw);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 12);
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`.slice(0, 12);
}

function openDbHandle(dbPath) {
  if (storageMode === 'opfs' && poolUtil) {
    return new poolUtil.OpfsSAHPoolDb(dbPath);
  }
  throw new Error('OPFS pool unavailable');
}

async function ensurePoolSlots(minFree = 3) {
  if (storageMode !== 'opfs' || !poolUtil) return;
  const needed = poolUtil.getFileCount() + minFree;
  if (poolUtil.getCapacity() < needed) {
    await poolUtil.reserveMinimumCapacity(needed);
  }
}

async function ensureInit() {
  if (sqlite3 && catalogDb) return { storageMode };

  sqlite3 = await sqlite3InitModule();
  try {
    poolUtil = await sqlite3.installOpfsSAHPoolVfs({
      initialCapacity: 12,
      directory: '.ig-archive-studio',
    });
    storageMode = 'opfs';
    catalogDb = new poolUtil.OpfsSAHPoolDb('/_catalog.sqlite');
  } catch (err) {
    console.warn('OPFS unavailable, falling back to browser RAM DB:', err?.message || err);
    poolUtil = null;
    storageMode = 'memory';
    catalogDb = new sqlite3.oo1.DB('/_catalog.sqlite', 'c');
  }

  catalogDb.exec(`
    CREATE TABLE IF NOT EXISTS threads (
      key TEXT PRIMARY KEY,
      name TEXT,
      fileSize INTEGER,
      mtimeMs INTEGER,
      title TEXT,
      totalMessages INTEGER,
      totalMedia INTEGER,
      minYmd TEXT,
      maxYmd TEXT,
      dbFile TEXT,
      updatedAt INTEGER
    );
  `);

  return { storageMode };
}

function getThreadDb(key) {
  if (activeThreadKey === key && activeThreadDb) return activeThreadDb;

  if (storageMode === 'memory') {
    const db = memDbs.get(key);
    if (!db) throw new Error('Không tìm thấy dữ liệu hội thoại trong bộ nhớ trình duyệt');
    activeThreadKey = key;
    activeThreadDb = db;
    return db;
  }

  if (activeThreadDb) {
    try { activeThreadDb.close(); } catch { /* ignore */ }
    activeThreadDb = null;
    activeThreadKey = null;
  }

  const row = catalogDb.selectObject('SELECT dbFile FROM threads WHERE key = ?', [key]);
  if (!row?.dbFile) throw new Error('Hội thoại chưa được nạp vào trình duyệt');

  const db = openDbHandle(row.dbFile);
  db.exec('PRAGMA temp_store = MEMORY; PRAGMA cache_size = -32000;');
  activeThreadKey = key;
  activeThreadDb = db;
  return db;
}

function listThreads() {
  const rows = catalogDb.selectObjects(
    'SELECT key, name, fileSize, mtimeMs, title, totalMessages, totalMedia, minYmd, maxYmd, dbFile FROM threads ORDER BY updatedAt DESC'
  );

  const existingFiles = storageMode === 'opfs' && poolUtil ? new Set(poolUtil.getFileNames()) : null;
  const threads = [];

  for (const r of rows) {
    const exists = storageMode === 'opfs'
      ? Boolean(existingFiles?.has(r.dbFile))
      : memDbs.has(r.key);
    if (!exists) {
      catalogDb.exec({ sql: 'DELETE FROM threads WHERE key = ?', bind: [r.key] });
      continue;
    }
    threads.push({
      key: r.key,
      name: r.name,
      relPath: `browser://${r.name}`,
      fileSize: Number(r.fileSize || 0),
      mtimeMs: Number(r.mtimeMs || 0),
      status: 'ready',
      jobId: null,
      title: r.title || r.name,
      totalMessages: Number(r.totalMessages || 0),
      totalMedia: Number(r.totalMedia || 0),
      minYmd: r.minYmd || '',
      maxYmd: r.maxYmd || '',
      localBrowser: true,
    });
  }
  return { threads, storageMode };
}

function readThreadSummary(db, key) {
  const metaRows = db.selectObjects('SELECT k, v FROM meta');
  const meta = Object.fromEntries(metaRows.map((r) => [r.k, r.v]));
  const cat = catalogDb.selectObject('SELECT name, fileSize FROM threads WHERE key = ?', [key]) || {};
  const senders = db.selectObjects('SELECT id, name, igid, profile_pic_url, msg_count FROM senders ORDER BY msg_count DESC');
  const timeline = db.selectObjects('SELECT ym, cnt, first_seq FROM timeline_months ORDER BY ym ASC');

  let threadInfo = null;
  try { threadInfo = JSON.parse(meta.thread_info_json || 'null'); } catch { /* ignore */ }

  return {
    key,
    filename: cat.name || 'archive.json',
    fileSize: Number(cat.fileSize || meta.file_size || 0),
    title: meta.title || cat.name || 'Archive',
    threadFbid: meta.thread_fbid || '',
    threadUrl: meta.thread_url || '',
    fetchedAt: meta.fetched_at || '',
    viewerIgid: meta.viewer_igid || '',
    viewerFbid: meta.viewer_fbid || '',
    totalMessages: Number(meta.total_messages || 0),
    totalMedia: Number(meta.total_media || 0),
    minYmd: meta.min_ymd || '',
    maxYmd: meta.max_ymd || '',
    threadInfo,
    senders,
    timeline,
  };
}

function deleteThread(key) {
  if (activeThreadKey === key && activeThreadDb) {
    try { activeThreadDb.close(); } catch { /* ignore */ }
    activeThreadDb = null;
    activeThreadKey = null;
  }
  const row = catalogDb.selectObject('SELECT dbFile FROM threads WHERE key = ?', [key]);
  if (storageMode === 'opfs' && poolUtil && row?.dbFile) {
    try { poolUtil.unlink(row.dbFile); } catch { /* ignore */ }
  } else {
    const mdb = memDbs.get(key);
    if (mdb) {
      try { mdb.close(); } catch { /* ignore */ }
      memDbs.delete(key);
    }
  }
  catalogDb.exec({ sql: 'DELETE FROM threads WHERE key = ?', bind: [key] });
  return listThreads();
}

async function ingestFile({ file, jobId }) {
  await ensureInit();
  const key = await computeKey(file.name, file.size);
  const dbPath = dbFilenameFor(key);

  if (activeThreadKey === key && activeThreadDb) {
    try { activeThreadDb.close(); } catch { /* ignore */ }
    activeThreadDb = null;
    activeThreadKey = null;
  }

  if (storageMode === 'opfs' && poolUtil) {
    try { poolUtil.unlink(dbPath); } catch { /* ignore */ }
    await ensurePoolSlots(3);
  } else {
    const oldMem = memDbs.get(key);
    if (oldMem) {
      try { oldMem.close(); } catch { /* ignore */ }
      memDbs.delete(key);
    }
  }

  const emitProg = (phase, percent, count = 0) => {
    self.postMessage({ type: 'jobProgress', jobId, key, filename: file.name, status: 'running', phase, percent, count });
  };

  emitProg('starting', 2, 0);

  let db = storageMode === 'opfs'
    ? openDbHandle(dbPath)
    : new sqlite3.oo1.DB(dbPath, 'c');

  try {
    db.exec(`
      PRAGMA journal_mode = OFF;
      PRAGMA synchronous = OFF;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -64000;
      ${INIT_SCHEMA_SQL}
    `);

    const insStaging = db.prepare(`
      INSERT OR IGNORE INTO staging (
        mid, ts, ymd, sender_id, content_type, typename,
        search_raw, search_lower, search_norm,
        has_image, has_video_gif, has_link, has_reply, is_reaction_log, data_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insMedia = db.prepare(`
      INSERT INTO staging_media (mid, ts, kind, source, url, thumb, target_url, alt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const rootMeta = {};
    const senderMap = new Map();
    const reactionMap = new Map();

    let count = 0;
    let isMetaExport = false;
    let bytesRead = 0;
    let lastReportBytes = 0;
    const totalBytes = file.size || 1;
    const BATCH_SIZE = 4000;

    db.exec('BEGIN IMMEDIATE');

    const scanner = createStreamingJsonScanner(
      (k, v) => {
        rootMeta[k] = v;
        if (k === 'participants' && !rootMeta.thread_info) isMetaExport = true;
      },
      (rawMsg) => {
        const m = (isMetaExport || (rawMsg.sender_name && !rawMsg.sender && !rawMsg.content))
          ? normalizeMetaExportMessage(rawMsg, count)
          : rawMsg;

        const mid = String(m.message_id || m.id || `row_${count}`);
        const ts = Number(m.timestamp_ms || 0);
        const ymd = toYMD(ts);
        const c = m.content || {};
        const tn = c.__typename || '';
        const isReactionLog = c.is_reaction_action_log ? 1 : 0;

        const sName = m.sender?.name || 'Người dùng';
        const sId = String(m.sender_fbid || m.sender?.id || sName);
        const sIgid = m.sender?.igid ? String(m.sender.igid) : '';
        const sPic = safeUrl(m.sender?.user_dict?.profile_pic_url);

        let sEntry = senderMap.get(sId);
        if (!sEntry) {
          sEntry = { id: sId, name: sName, igid: sIgid, profile_pic_url: sPic, msg_count: 0 };
          senderMap.set(sId, sEntry);
        } else {
          if (!sEntry.profile_pic_url && sPic) sEntry.profile_pic_url = sPic;
          if (!sEntry.igid && sIgid) sEntry.igid = sIgid;
        }
        if (!isReactionLog) sEntry.msg_count++;

        const media = extractMediaFromMessage(m);
        for (const item of media) {
          insMedia.bind([mid, ts, item.kind, item.source, item.url, item.thumb, item.targetUrl, item.alt]).stepReset();
        }

        if (Array.isArray(m.reactions)) {
          for (const r of m.reactions) {
            if (r?.reaction) reactionMap.set(r.reaction, (reactionMap.get(r.reaction) || 0) + 1);
          }
        }

        const rawText = extractSearchableText(m);
        const lowerText = rawText.toLowerCase();
        const normText = stripAccents(rawText).toLowerCase();

        const hasImage = media.some((x) => x.kind === 'image') ? 1 : 0;
        const hasVideoGif = media.some((x) => x.kind === 'video' || x.kind === 'gif' || x.kind === 'sticker') ? 1 : 0;
        const hasLink = (/https?:\/\//i.test(rawText) || Boolean(c.xma?.target_url)) ? 1 : 0;
        const hasReply = m.replied_to_message ? 1 : 0;

        insStaging.bind([
          mid, ts, ymd, sId, m.content_type || '', tn,
          rawText, lowerText, normText,
          hasImage, hasVideoGif, hasLink, hasReply, isReactionLog,
          compactMessageForStorage(m),
        ]).stepReset();

        count++;
        if (count % BATCH_SIZE === 0) {
          db.exec('COMMIT; BEGIN IMMEDIATE;');
        }
      }
    );

    const reader = file.stream().getReader();
    const decoder = new TextDecoder('utf-8');
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytesRead += value.byteLength;
      scanner.pushChunk(decoder.decode(value, { stream: true }));
      if (bytesRead - lastReportBytes >= 1536 * 1024) {
        lastReportBytes = bytesRead;
        emitProg('reading', Math.min(70, Math.round((bytesRead / totalBytes) * 70)), count);
      }
    }
    const tail = decoder.decode();
    if (tail) scanner.pushChunk(tail);
    scanner.finish();

    insStaging.finalize();
    insMedia.finalize();
    db.exec('COMMIT');

    emitProg('indexing', 75, count);

    db.exec('BEGIN IMMEDIATE');
    const insSender = db.prepare('INSERT INTO senders (id, name, igid, profile_pic_url, msg_count) VALUES (?, ?, ?, ?, ?)');
    for (const s of senderMap.values()) {
      insSender.bind([s.id, s.name, s.igid, s.profile_pic_url, s.msg_count]).stepReset();
    }
    insSender.finalize();

    const insReact = db.prepare('INSERT INTO reaction_stats (emoji, cnt) VALUES (?, ?)');
    for (const [emo, cnt] of reactionMap.entries()) {
      insReact.bind([emo, cnt]).stepReset();
    }
    insReact.finalize();
    db.exec('COMMIT');

    emitProg('sorting', 82, count);
    db.exec(FINALIZE_TABLES_SQL);

    emitProg('fts5', 90, count);
    db.exec(CREATE_FTS_SQL);

    const statsRow = db.selectObject('SELECT COUNT(*) AS total, MIN(ymd) AS min_ymd, MAX(ymd) AS max_ymd FROM messages') || {};
    const mediaRow = db.selectObject('SELECT COUNT(*) AS total FROM media_items') || {};

    const ti = rootMeta.thread_info || null;
    let title = ti?.thread_title || ti?.users?.[0]?.full_name || ti?.users?.[0]?.username || fixMetaMojibake(rootMeta.title || '') || '';
    if (!title && rootMeta.thread_fbid) title = `Thread ${rootMeta.thread_fbid}`;
    if (!title) title = getFileBaseName(file.name);

    db.exec('BEGIN IMMEDIATE');
    const insMeta = db.prepare('INSERT INTO meta (k, v) VALUES (?, ?)');
    const metaPairs = [
      ['schema_version', SCHEMA_VERSION],
      ['file_size', String(file.size)],
      ['mtime_ms', String(Math.floor(file.lastModified || Date.now()))],
      ['thread_fbid', String(rootMeta.thread_fbid || '')],
      ['thread_url', String(rootMeta.thread_url || '')],
      ['fetched_at', String(rootMeta.fetched_at || '')],
      ['title', title],
      ['thread_info_json', JSON.stringify(ti)],
      ['viewer_igid', String(ti?.viewer_id || ti?.viewer?.id || '')],
      ['viewer_fbid', String(ti?.viewer?.interop_messaging_user_fbid || '')],
      ['total_messages', String(statsRow.total || 0)],
      ['total_media', String(mediaRow.total || 0)],
      ['min_ymd', String(statsRow.min_ymd || '')],
      ['max_ymd', String(statsRow.max_ymd || '')],
    ];
    for (const [k, v] of metaPairs) insMeta.bind([k, v]).stepReset();
    insMeta.finalize();
    db.exec('COMMIT');

    db.exec('PRAGMA journal_mode = DELETE; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -32000;');

    catalogDb.exec({
      sql: `INSERT OR REPLACE INTO threads (key, name, fileSize, mtimeMs, title, totalMessages, totalMedia, minYmd, maxYmd, dbFile, updatedAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bind: [
        key,
        file.name,
        file.size,
        Math.floor(file.lastModified || Date.now()),
        title,
        Number(statsRow.total || 0),
        Number(mediaRow.total || 0),
        String(statsRow.min_ymd || ''),
        String(statsRow.max_ymd || ''),
        dbPath,
        Date.now(),
      ],
    });

    if (storageMode === 'memory') {
      memDbs.set(key, db);
    } else {
      if (activeThreadDb && activeThreadDb !== db) {
        try { activeThreadDb.close(); } catch { /* ignore */ }
      }
    }
    activeThreadKey = key;
    activeThreadDb = db;

    const totalMessages = Number(statsRow.total || 0);
    self.postMessage({ type: 'jobProgress', jobId, key, filename: file.name, status: 'done', phase: 'done', percent: 100, count: totalMessages, totalMessages });

    return {
      key,
      status: 'ready',
      summary: readThreadSummary(db, key),
    };
  } catch (err) {
    try { db?.close(); } catch { /* ignore */ }
    if (storageMode === 'opfs' && poolUtil) {
      try { poolUtil.unlink(dbPath); } catch { /* ignore */ }
    }
    self.postMessage({ type: 'jobProgress', jobId, key, filename: file.name, status: 'error', phase: 'error', percent: 0, error: err.message });
    throw err;
  }
}

function queryMessages(key, p) {
  const db = getThreadDb(key);
  const limit = Math.max(1, Math.min(200, Number(p.limit || 80)));
  const filterOnly = p.filterOnly === '1' || p.filterOnly === true;

  let cond;
  try {
    cond = parseQueryConditions(p);
  } catch (err) {
    throw new Error(`Regex không hợp lệ: ${err.message}`);
  }

  if (filterOnly) {
    const offset = Math.max(0, Number(p.offset || 0));
    if (cond.regexFilter) {
      const sql = `SELECT m.seq_idx, m.search_raw FROM messages m ${cond.whereSql} ORDER BY m.seq_idx ASC`;
      const stmt = db.prepare(sql);
      const pageSeqs = [];
      let total = 0;
      try {
        if (cond.params.length) stmt.bind(cond.params);
        while (stmt.step()) {
          const seq = stmt.get(0);
          const raw = stmt.get(1);
          if (cond.regexFilter.test(raw)) {
            if (total >= offset && pageSeqs.length < limit) pageSeqs.push(seq);
            total++;
          }
        }
      } finally {
        stmt.finalize();
      }
      const matched = pageSeqs.length
        ? db.selectObjects(
            `SELECT seq_idx, mid, ts, ymd, sender_id, has_image, has_video_gif, has_link, has_reply, is_reaction_log, data_json FROM messages WHERE seq_idx IN (${pageSeqs.map(() => '?').join(',')}) ORDER BY seq_idx ASC`,
            pageSeqs
          ).map(hydrateMessageRow)
        : [];
      return {
        messages: matched,
        total,
        offset,
        hasMoreBefore: offset > 0,
        hasMoreAfter: offset + matched.length < total,
      };
    }

    const total = Number(db.selectValue(`SELECT COUNT(*) FROM messages m ${cond.joinFts} ${cond.whereSql}`, cond.params.length ? cond.params : undefined) || 0);
    const rows = db.selectObjects(
      `SELECT m.seq_idx, m.mid, m.ts, m.ymd, m.sender_id, m.has_image, m.has_video_gif, m.has_link, m.has_reply, m.is_reaction_log, m.data_json FROM messages m ${cond.joinFts} ${cond.whereSql} ORDER BY m.seq_idx ASC LIMIT ? OFFSET ?`,
      [...cond.params, limit, offset]
    );
    return {
      messages: rows.map(hydrateMessageRow),
      total,
      offset,
      hasMoreBefore: offset > 0,
      hasMoreAfter: offset + rows.length < total,
    };
  }

  const extraClauses = [];
  const extraParams = [];
  if (cond.hideReactions) extraClauses.push('is_reaction_log = 0');
  const type = p.type || 'all';
  if (type === 'image') extraClauses.push('has_image = 1');
  else if (type === 'video_gif') extraClauses.push('has_video_gif = 1');
  else if (type === 'link') extraClauses.push('has_link = 1');
  else if (type === 'reply') extraClauses.push('has_reply = 1');
  if (p.sender) { extraClauses.push('sender_id = ?'); extraParams.push(String(p.sender)); }
  if (p.from) { extraClauses.push('ymd >= ?'); extraParams.push(String(p.from)); }
  if (p.to) { extraClauses.push('ymd <= ?'); extraParams.push(String(p.to)); }
  const baseWhere = extraClauses.length ? extraClauses.join(' AND ') : '1=1';

  const has = (k) => p[k] !== undefined && p[k] !== null && p[k] !== '';
  let rows = [];
  if (has('beforeSeq')) {
    rows = db.selectObjects(
      `SELECT seq_idx, mid, ts, ymd, sender_id, has_image, has_video_gif, has_link, has_reply, is_reaction_log, data_json FROM messages WHERE seq_idx < ? AND ${baseWhere} ORDER BY seq_idx DESC LIMIT ?`,
      [Number(p.beforeSeq), ...extraParams, limit]
    ).reverse();
  } else if (has('afterSeq')) {
    rows = db.selectObjects(
      `SELECT seq_idx, mid, ts, ymd, sender_id, has_image, has_video_gif, has_link, has_reply, is_reaction_log, data_json FROM messages WHERE seq_idx > ? AND ${baseWhere} ORDER BY seq_idx ASC LIMIT ?`,
      [Number(p.afterSeq), ...extraParams, limit]
    );
  } else if (has('aroundSeq')) {
    const aroundSeq = Number(p.aroundSeq);
    const half = Math.floor(limit / 2);
    const upper = db.selectObjects(
      `SELECT seq_idx, mid, ts, ymd, sender_id, has_image, has_video_gif, has_link, has_reply, is_reaction_log, data_json FROM messages WHERE seq_idx <= ? AND ${baseWhere} ORDER BY seq_idx DESC LIMIT ?`,
      [aroundSeq, ...extraParams, half]
    ).reverse();
    const lower = db.selectObjects(
      `SELECT seq_idx, mid, ts, ymd, sender_id, has_image, has_video_gif, has_link, has_reply, is_reaction_log, data_json FROM messages WHERE seq_idx > ? AND ${baseWhere} ORDER BY seq_idx ASC LIMIT ?`,
      [aroundSeq, ...extraParams, limit - upper.length]
    );
    rows = [...upper, ...lower];
  } else {
    rows = db.selectObjects(
      `SELECT seq_idx, mid, ts, ymd, sender_id, has_image, has_video_gif, has_link, has_reply, is_reaction_log, data_json FROM messages WHERE ${baseWhere} ORDER BY seq_idx DESC LIMIT ?`,
      [...extraParams, limit]
    ).reverse();
  }

  const firstSeq = rows.length ? rows[0].seq_idx : null;
  const lastSeq = rows.length ? rows[rows.length - 1].seq_idx : null;
  const hasMoreBefore = firstSeq !== null
    ? Boolean(db.selectValue(`SELECT 1 FROM messages WHERE seq_idx < ? AND ${baseWhere} LIMIT 1`, [firstSeq, ...extraParams]))
    : false;
  const hasMoreAfter = lastSeq !== null
    ? Boolean(db.selectValue(`SELECT 1 FROM messages WHERE seq_idx > ? AND ${baseWhere} LIMIT 1`, [lastSeq, ...extraParams]))
    : false;

  return {
    messages: rows.map(hydrateMessageRow),
    hasMoreBefore,
    hasMoreAfter,
  };
}

function querySearch(key, p) {
  const db = getThreadDb(key);
  const maxMatches = Math.max(100, Math.min(20000, Number(p.limit || 10000)));
  let cond;
  try {
    cond = parseQueryConditions(p);
  } catch (err) {
    throw new Error(`Regex không hợp lệ: ${err.message}`);
  }
  if (!cond.q) return { total: 0, capped: false, matches: [] };

  if (cond.regexFilter) {
    const stmt = db.prepare(`SELECT m.seq_idx, m.mid, m.ts, m.search_raw FROM messages m ${cond.whereSql} ORDER BY m.seq_idx ASC`);
    const matches = [];
    let total = 0;
    try {
      if (cond.params.length) stmt.bind(cond.params);
      while (stmt.step()) {
        const raw = stmt.get(3);
        if (cond.regexFilter.test(raw)) {
          total++;
          if (matches.length < maxMatches) {
            matches.push({ seq: stmt.get(0), mid: stmt.get(1), ts: stmt.get(2) });
          }
        }
      }
    } finally {
      stmt.finalize();
    }
    return { total, capped: total > maxMatches, matches };
  }

  const total = Number(db.selectValue(`SELECT COUNT(*) FROM messages m ${cond.joinFts} ${cond.whereSql}`, cond.params.length ? cond.params : undefined) || 0);
  const matches = db.selectObjects(
    `SELECT m.seq_idx AS seq, m.mid, m.ts FROM messages m ${cond.joinFts} ${cond.whereSql} ORDER BY m.seq_idx ASC LIMIT ?`,
    [...cond.params, maxMatches]
  );
  return { total, capped: total > maxMatches, matches };
}

function queryLocate(key, p) {
  const db = getThreadDb(key);
  if (p.mid) {
    const row = db.selectObject('SELECT seq_idx, mid, ts, ymd FROM messages WHERE mid = ?', [String(p.mid)]);
    if (!row) throw new Error('Message not found');
    return row;
  }
  if (p.ymd) {
    let row = db.selectObject('SELECT seq_idx, mid, ts, ymd FROM messages WHERE ymd >= ? ORDER BY seq_idx ASC LIMIT 1', [String(p.ymd)]);
    if (!row) row = db.selectObject('SELECT seq_idx, mid, ts, ymd FROM messages ORDER BY seq_idx DESC LIMIT 1');
    if (!row) throw new Error('No messages');
    return row;
  }
  throw new Error('Provide mid or ymd');
}

function queryMedia(key, p) {
  const db = getThreadDb(key);
  const kind = p.kind || 'all';
  const offset = Math.max(0, Number(p.offset || 0));
  const limit = Math.max(1, Math.min(120, Number(p.limit || 60)));

  let where = '';
  if (kind === 'image') where = `WHERE kind = 'image'`;
  else if (kind === 'video_gif') where = `WHERE kind IN ('video', 'gif', 'sticker')`;
  else if (kind === 'xma') where = `WHERE source = 'xma'`;

  const total = Number(db.selectValue(`SELECT COUNT(*) FROM media_items ${where}`) || 0);
  const items = db.selectObjects(
    `SELECT id, seq_idx, mid, ts, kind, source, url, thumb, target_url, alt FROM media_items ${where} ORDER BY seq_idx DESC, id DESC LIMIT ? OFFSET ?`,
    [limit, offset]
  );
  return { total, offset, items };
}

function queryStats(key) {
  const db = getThreadDb(key);
  const totals = db.selectObject(`
    SELECT
      COUNT(*) AS totalRecords,
      SUM(CASE WHEN is_reaction_log = 0 THEN 1 ELSE 0 END) AS totalNonLog,
      SUM(has_image) AS imageMsgs,
      SUM(has_video_gif) AS videoGifMsgs,
      SUM(has_link) AS linkMsgs,
      SUM(has_reply) AS replyMsgs
    FROM messages
  `);
  const totalDays = Number(db.selectValue('SELECT COUNT(*) FROM daily_stats') || 0);
  const senders = db.selectObjects('SELECT id, name, igid, profile_pic_url, msg_count FROM senders ORDER BY msg_count DESC');
  const topDays = db.selectObjects('SELECT ymd, cnt, first_seq FROM daily_stats ORDER BY cnt DESC LIMIT 6');
  const topReactions = db.selectObjects('SELECT emoji, cnt FROM reaction_stats ORDER BY cnt DESC LIMIT 10');
  return { totals, totalDays, senders, topDays, topReactions };
}

self.onmessage = async (ev) => {
  const { rpcId, method, payload } = ev.data || {};
  try {
    await ensureInit();
    let result;
    if (method === 'init') result = { storageMode };
    else if (method === 'listThreads') result = listThreads();
    else if (method === 'ingestFile') result = await ingestFile(payload);
    else if (method === 'openThread') {
      const db = getThreadDb(payload.key);
      result = { status: 'ready', summary: readThreadSummary(db, payload.key) };
    } else if (method === 'deleteThread') result = deleteThread(payload.key);
    else if (method === 'summary') result = readThreadSummary(getThreadDb(payload.key), payload.key);
    else if (method === 'messages') result = queryMessages(payload.key, payload.params || {});
    else if (method === 'search') result = querySearch(payload.key, payload.params || {});
    else if (method === 'locate') result = queryLocate(payload.key, payload.params || {});
    else if (method === 'media') result = queryMedia(payload.key, payload.params || {});
    else if (method === 'stats') result = queryStats(payload.key);
    else throw new Error(`Unknown worker method: ${method}`);

    self.postMessage({ rpcId, ok: true, result });
  } catch (err) {
    self.postMessage({ rpcId, ok: false, error: err?.message || String(err) });
  }
};
