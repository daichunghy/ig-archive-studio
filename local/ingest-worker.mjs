import fs from 'node:fs';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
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
} from '../public/shared-core.js';

function emit(msg) {
  if (parentPort) parentPort.postMessage(msg);
}

export async function runIngest({ filePath, dbPath }) {
  const stat = fs.statSync(filePath);
  const totalBytes = stat.size || 1;
  const tmpDbPath = `${dbPath}.${process.pid}.${Date.now()}.tmp`;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  if (fs.existsSync(tmpDbPath)) fs.unlinkSync(tmpDbPath);

  const db = new DatabaseSync(tmpDbPath);
  const tempStore = stat.size > 250 * 1024 * 1024 ? 'FILE' : 'MEMORY';
  db.exec(`
    PRAGMA journal_mode = OFF;
    PRAGMA synchronous = OFF;
    PRAGMA temp_store = ${tempStore};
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
  const BATCH_SIZE = 5000;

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
        insMedia.run(mid, ts, item.kind, item.source, item.url, item.thumb, item.targetUrl, item.alt);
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

      insStaging.run(
        mid, ts, ymd, sId, m.content_type || '', tn,
        rawText, lowerText, normText,
        hasImage, hasVideoGif, hasLink, hasReply, isReactionLog,
        compactMessageForStorage(m)
      );

      count++;
      if (count % BATCH_SIZE === 0) {
        db.exec('COMMIT; BEGIN IMMEDIATE;');
      }
    }
  );

  try {
    const stream = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 512 * 1024 });
    for await (const chunk of stream) {
      bytesRead += Buffer.byteLength(chunk, 'utf8');
      scanner.pushChunk(chunk);
      if (bytesRead - lastReportBytes >= 2 * 1024 * 1024) {
        lastReportBytes = bytesRead;
        emit({
          type: 'progress',
          phase: 'reading',
          bytesRead,
          totalBytes,
          count,
          percent: Math.min(70, Math.round((bytesRead / totalBytes) * 70)),
        });
      }
    }
    scanner.finish();
  } catch (err) {
    // Never publish a partial rebuild or leave its temporary database behind.
    try { db.close(); } catch { /* keep the original import error */ }
    try { fs.rmSync(tmpDbPath, { force: true }); } catch { /* keep the original import error */ }
    throw err;
  }

  db.exec('COMMIT');

  emit({ type: 'progress', phase: 'indexing', count, percent: 75 });

  db.exec('BEGIN IMMEDIATE');
  const insSender = db.prepare('INSERT INTO senders (id, name, igid, profile_pic_url, msg_count) VALUES (?, ?, ?, ?, ?)');
  for (const s of senderMap.values()) {
    insSender.run(s.id, s.name, s.igid, s.profile_pic_url, s.msg_count);
  }
  const insReact = db.prepare('INSERT INTO reaction_stats (emoji, cnt) VALUES (?, ?)');
  for (const [emo, cnt] of reactionMap.entries()) {
    insReact.run(emo, cnt);
  }
  db.exec('COMMIT');

  emit({ type: 'progress', phase: 'sorting', count, percent: 82 });
  db.exec(FINALIZE_TABLES_SQL);

  emit({ type: 'progress', phase: 'fts5', count, percent: 90 });
  db.exec(CREATE_FTS_SQL);

  const statsRow = db.prepare(`SELECT COUNT(*) AS total, MIN(ymd) AS min_ymd, MAX(ymd) AS max_ymd FROM messages`).get();
  const mediaRow = db.prepare(`SELECT COUNT(*) AS total FROM media_items`).get();

  const ti = rootMeta.thread_info || null;
  let title = ti?.thread_title || ti?.users?.[0]?.full_name || ti?.users?.[0]?.username || fixMetaMojibake(rootMeta.title || '') || '';
  if (!title && rootMeta.thread_fbid) title = `Thread ${rootMeta.thread_fbid}`;
  if (!title) title = path.basename(filePath, '.json');

  const insMeta = db.prepare('INSERT INTO meta (k, v) VALUES (?, ?)');
  db.exec('BEGIN IMMEDIATE');
  insMeta.run('schema_version', SCHEMA_VERSION);
  insMeta.run('file_size', String(stat.size));
  insMeta.run('mtime_ms', String(Math.floor(stat.mtimeMs)));
  insMeta.run('thread_fbid', String(rootMeta.thread_fbid || ''));
  insMeta.run('thread_url', String(rootMeta.thread_url || ''));
  insMeta.run('fetched_at', String(rootMeta.fetched_at || ''));
  insMeta.run('title', title);
  insMeta.run('thread_info_json', JSON.stringify(ti));
  insMeta.run('viewer_igid', String(ti?.viewer_id || ti?.viewer?.id || ''));
  insMeta.run('viewer_fbid', String(ti?.viewer?.interop_messaging_user_fbid || ''));
  insMeta.run('total_messages', String(statsRow.total || 0));
  insMeta.run('total_media', String(mediaRow.total || 0));
  insMeta.run('min_ymd', String(statsRow.min_ymd || ''));
  insMeta.run('max_ymd', String(statsRow.max_ymd || ''));
  db.exec('COMMIT');

  db.exec('PRAGMA journal_mode = DELETE;');
  db.close();

  for (const suffix of ['-wal', '-shm']) {
    const side = `${dbPath}${suffix}`;
    if (fs.existsSync(side)) {
      try { fs.unlinkSync(side); } catch { /* ignore */ }
    }
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmpDbPath, dbPath);
      break;
    } catch (err) {
      if (attempt === 4) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 80);
    }
  }

  emit({
    type: 'done',
    percent: 100,
    totalMessages: Number(statsRow.total || 0),
    totalMedia: Number(mediaRow.total || 0),
  });
}

if (parentPort && workerData?.filePath && workerData?.dbPath) {
  runIngest(workerData).catch((err) => {
    emit({ type: 'error', message: err.message, stack: err.stack });
    process.exitCode = 1;
  });
}
