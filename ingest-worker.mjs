import fs from 'node:fs';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA_VERSION = '3';

function emit(msg) {
  if (parentPort) parentPort.postMessage(msg);
}

function stripAccents(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function fixMetaMojibake(s) {
  if (typeof s !== 'string' || !s) return s;
  // Official Meta JSON exports sometimes encode UTF-8 bytes as Latin-1 codepoints
  if (/[\u00c2-\u00f4][\u0080-\u00bf]/.test(s)) {
    try {
      const decoded = Buffer.from(s, 'latin1').toString('utf8');
      if (!decoded.includes('\uFFFD')) return decoded;
    } catch { /* ignore */ }
  }
  return s;
}

function safeUrl(u) {
  return typeof u === 'string' && /^https?:\/\//i.test(u) ? u : '';
}

function toYMD(ms) {
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return '1970-01-01';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function normalizeMetaExportMessage(m, idx) {
  // Convert Meta Accounts Center JSON message into SlideMessage-compatible shape
  const contentText = fixMetaMojibake(m.content || '');
  const senderName = fixMetaMojibake(m.sender_name || 'User');
  const ts = Number(m.timestamp_ms || 0);
  const mid = `meta_${ts}_${idx}`;
  const out = {
    id: mid,
    message_id: mid,
    sender_fbid: senderName,
    sender: { name: senderName, id: senderName },
    timestamp_ms: String(ts),
    text_body: contentText || null,
    content_type: 'TEXT',
    content: { __typename: 'SlideMessageText', text_body: contentText || '' },
  };
  if (Array.isArray(m.photos) && m.photos.length) {
    out.content_type = 'IMAGES';
    out.content = {
      __typename: 'SlideMessageImageContent',
      attachments: m.photos.map((p, i) => ({
        attachment_fbid: `${mid}_p${i}`,
        preview_cdn_url: p.uri,
        attachment_cdn_url: p.uri,
      })),
    };
  } else if (Array.isArray(m.videos) && m.videos.length) {
    out.content_type = 'VIDEO';
    out.content = {
      __typename: 'SlideMessageImageContent',
      attachments: m.videos.map((v, i) => ({
        attachment_fbid: `${mid}_v${i}`,
        attachment_type: 4,
        playable_url: v.uri,
        preview_cdn_url: v.thumbnail?.uri || '',
      })),
    };
  } else if (Array.isArray(m.audio_files) && m.audio_files.length) {
    out.content_type = 'AUDIO';
    out.content = {
      __typename: 'SlideMessageAudioContent',
      playable_url: m.audio_files[0].uri,
    };
  } else if (m.share?.link) {
    out.content_type = 'MESSAGE_INLINE_SHARE';
    out.content = {
      __typename: 'SlideMessageXMAContent',
      xma_text_body: contentText,
      xma: {
        __typename: 'SlideMessageStandardXMA',
        title_text: fixMetaMojibake(m.share.share_text || ''),
        target_url: m.share.link,
      },
    };
  }
  if (Array.isArray(m.reactions) && m.reactions.length) {
    out.reactions = m.reactions.map((r) => ({
      reaction: fixMetaMojibake(r.reaction || ''),
      sender_fbid: fixMetaMojibake(r.actor || ''),
    }));
  }
  return out;
}

function extractMediaFromMessage(m) {
  const c = m.content || {};
  const tn = c.__typename || '';
  const list = [];

  if (Array.isArray(c.attachments)) {
    for (const a of c.attachments) {
      const videoUrl = safeUrl(a.playable_url || a.video_url || a.dash_manifest_url);
      const cdnUrl = safeUrl(a.attachment_cdn_url || a.preview_cdn_url);
      const thumb = safeUrl(a.preview_cdn_url || a.attachment_cdn_url);
      const isVid = Boolean(videoUrl) || /\.mp4(\?|$)/i.test(cdnUrl) || a.attachment_type === 4;
      if (isVid && (videoUrl || cdnUrl)) {
        list.push({ kind: 'video', source: 'attachment', url: videoUrl || cdnUrl, thumb, targetUrl: '', alt: '' });
      } else if (cdnUrl) {
        list.push({ kind: 'image', source: 'attachment', url: cdnUrl, thumb: thumb || cdnUrl, targetUrl: '', alt: '' });
      }
    }
  }

  if (c.attachment && typeof c.attachment === 'object') {
    const a = c.attachment;
    const v = safeUrl(a.playable_url || a.video_url);
    const u = safeUrl(a.attachment_cdn_url || a.preview_cdn_url || a.url);
    if (v) list.push({ kind: 'video', source: 'raven', url: v, thumb: u, targetUrl: '', alt: '' });
    else if (u) list.push({ kind: 'image', source: 'raven', url: u, thumb: u, targetUrl: '', alt: '' });
  }

  if (tn === 'SlideMessageStoreStickerContent' && safeUrl(c.preview_url)) {
    list.push({ kind: 'sticker', source: 'sticker', url: safeUrl(c.preview_url), thumb: safeUrl(c.preview_url), targetUrl: '', alt: c.alt_text || '' });
  }

  if (Array.isArray(c.animated_media)) {
    for (const am of c.animated_media) {
      const u = safeUrl(am.attachment_webp_url || am.url);
      if (u) list.push({ kind: 'gif', source: 'gif', url: u, thumb: u, targetUrl: '', alt: am.alt_text || '' });
    }
  }

  const audioUrl = safeUrl(c.playable_url || c.audio_url);
  if (audioUrl && /audio|voice/i.test(tn + ' ' + (m.content_type || ''))) {
    list.push({ kind: 'audio', source: 'audio', url: audioUrl, thumb: '', targetUrl: '', alt: '' });
  }

  if (c.xma && typeof c.xma === 'object') {
    const x = c.xma;
    const xVid = safeUrl(x.playable_url || x.video_url);
    const xImg = safeUrl(x.preview_image?.url || x.xmaPreviewImage?.url);
    const tUrl = safeUrl(x.target_url);
    if (xVid) list.push({ kind: 'video', source: 'xma', url: xVid, thumb: xImg, targetUrl: tUrl, alt: x.title_text || '' });
    else if (xImg) list.push({ kind: 'xma_image', source: 'xma', url: xImg, thumb: xImg, targetUrl: tUrl, alt: x.title_text || '' });
  }

  return list;
}

function extractSearchableText(m) {
  const c = m.content || {};
  const parts = [];
  if (m.text_body) parts.push(m.text_body);
  if (c.text_body && c.text_body !== m.text_body) parts.push(c.text_body);
  if (c.xma_text_body) parts.push(c.xma_text_body);
  if (c.unified_response) parts.push(c.unified_response);
  if (c.alt_text) parts.push(c.alt_text);
  if (Array.isArray(c.text_fragments)) {
    parts.push(c.text_fragments.map((f) => f.plaintext || '').join(''));
  }
  if (c.xma && typeof c.xma === 'object') {
    if (c.xma.header_title_text) parts.push(c.xma.header_title_text);
    if (c.xma.title_text) parts.push(c.xma.title_text);
    if (c.xma.caption_body_text) parts.push(c.xma.caption_body_text);
    if (c.xma.eyebrow_text) parts.push(c.xma.eyebrow_text);
    if (c.xma.target_url) parts.push(c.xma.target_url);
  }
  return parts.join('\n').trim();
}

function compactReplyForStorage(r) {
  if (!r || typeof r !== 'object') return undefined;
  const out = {
    id: r.id,
    message_id: r.message_id,
    text_body: r.text_body,
  };
  if (r.sender) out.sender = { id: r.sender.id, name: r.sender.name };
  if (r.content && typeof r.content === 'object') {
    const c = {};
    if (r.content.__typename) c.__typename = r.content.__typename;
    if (r.content.text_body && r.content.text_body !== r.text_body) c.text_body = r.content.text_body;
    if (r.content.xma?.title_text) c.xma = { title_text: r.content.xma.title_text };
    if (Object.keys(c).length) out.content = c;
  }
  return out;
}

function compactMessageForStorage(m) {
  const clone = {};
  if (m.content_type && m.content_type !== 'TEXT') clone.content_type = m.content_type;
  if (m.text_body) clone.text_body = m.text_body;
  if (m.content && typeof m.content === 'object') {
    const c = { ...m.content };
    if (c.text_body && c.text_body === m.text_body) delete c.text_body;
    if (c.__typename === 'SlideMessageText' && Object.keys(c).length === 1) {
      // Omit trivial { __typename: 'SlideMessageText' } wrapper when text_body is preserved
    } else if (Object.keys(c).length) {
      clone.content = c;
    }
  }
  if (m.replied_to_message) clone.replied_to_message = compactReplyForStorage(m.replied_to_message);
  if (m.replied_to_message_id) clone.replied_to_message_id = m.replied_to_message_id;
  if (Array.isArray(m.reactions) && m.reactions.length) {
    clone.reactions = m.reactions.map((r) => ({
      reaction: r.reaction,
      ...(r.sender_fbid ? { sender_fbid: r.sender_fbid } : {}),
      ...(r.sender ? { sender: { id: r.sender.id, name: r.sender.name } } : {}),
    }));
  }
  if (m.is_pinned) clone.is_pinned = true;
  if (m.igd_is_forwarded) clone.igd_is_forwarded = true;
  if (m.is_ai_generated) clone.is_ai_generated = true;
  if (Array.isArray(m.slide_edit_history) && m.slide_edit_history.length) clone.slide_edit_history = m.slide_edit_history;
  return JSON.stringify(clone);
}

/**
 * Streaming JSON scanner: parses root metadata keys + streams each object inside
 * "messages": [ ... ] (or a top-level array [ ... ]) one message at a time.
 */
async function streamParseMessages(filePath, onMeta, onMessage, onProgressBytes) {
  const stat = fs.statSync(filePath);
  const totalBytes = stat.size || 1;
  const stream = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 512 * 1024 });

  let buf = '';
  let started = false;
  let isRootArray = false;
  let depth = 0;
  let inString = false;
  let escape = false;
  let strStart = -1;

  let expectKey = false;
  let expectVal = false;
  let currentKey = null;
  let valStart = -1;
  let valDepth = 0;

  let inMessagesArray = false;
  let msgArrayDepth = 0;
  let msgStart = -1;
  let bytesRead = 0;
  let lastReportBytes = 0;
  let scanIdx = 0;

  for await (const rawChunk of stream) {
    let chunk = rawChunk;
    if (!started && buf.length === 0 && chunk.charCodeAt(0) === 0xFEFF) {
      chunk = chunk.slice(1);
    }
    bytesRead += Buffer.byteLength(chunk, 'utf8');
    buf += chunk;

    let i = scanIdx;
    const len = buf.length;
    let nextBackslash = -1;

    while (i < len) {
      if (inString) {
        if (escape) {
          escape = false;
          i++;
          continue;
        }
        const qIdx = buf.indexOf('"', i);
        if (nextBackslash < i) {
          nextBackslash = buf.indexOf('\\', i);
          if (nextBackslash === -1) nextBackslash = len;
        }
        if (qIdx === -1 && nextBackslash >= len) {
          i = len;
          continue;
        }
        if (nextBackslash < len && (qIdx === -1 || nextBackslash < qIdx)) {
          escape = true;
          i = nextBackslash + 1;
          continue;
        }
        inString = false;
        if (!inMessagesArray && depth === 1 && !isRootArray) {
          if (expectKey) {
            currentKey = JSON.parse(buf.slice(strStart, qIdx + 1));
            expectKey = false;
          } else if (expectVal) {
            onMeta(currentKey, JSON.parse(buf.slice(strStart, qIdx + 1)));
            currentKey = null;
            expectVal = false;
          }
        }
        strStart = -1;
        i = qIdx + 1;
        continue;
      }

      const code = buf.charCodeAt(i);

      if (code === 34) { // '"'
        inString = true;
        strStart = i;
        i++;
        continue;
      }

      if (code === 123 || code === 91) { // '{' or '['
        if (!started) {
          started = true;
          if (code === 91) {
            isRootArray = true;
            inMessagesArray = true;
            msgArrayDepth = 1;
            depth = 1;
          } else {
            depth = 1;
            expectKey = true;
          }
          i++;
          continue;
        }

        if (inMessagesArray) {
          if (code === 123 && depth === msgArrayDepth) {
            msgStart = i;
          }
        } else if (depth === 1 && expectVal) {
          if (currentKey === 'messages' && code === 91) {
            inMessagesArray = true;
            msgArrayDepth = 2;
            expectVal = false;
          } else {
            valStart = i;
            valDepth = depth;
            expectVal = false;
          }
        }
        depth++;
        i++;
        continue;
      }

      if (code === 125 || code === 93) { // '}' or ']'
        depth--;
        if (inMessagesArray) {
          if (code === 125 && depth === msgArrayDepth && msgStart !== -1) {
            const objStr = buf.slice(msgStart, i + 1);
            msgStart = -1;
            onMessage(JSON.parse(objStr));
          } else if (code === 93 && depth < msgArrayDepth) {
            inMessagesArray = false;
            currentKey = null;
          }
        } else if (valStart !== -1 && depth === valDepth) {
          const valStr = buf.slice(valStart, i + 1);
          valStart = -1;
          onMeta(currentKey, JSON.parse(valStr));
          currentKey = null;
        } else if (valStart !== -1 && depth === 0 && !isRootArray) {
          const primStr = buf.slice(valStart, i).trim();
          valStart = -1;
          if (primStr) onMeta(currentKey, JSON.parse(primStr));
          currentKey = null;
        }
        if (depth === 1 && !isRootArray && !inMessagesArray) {
          expectKey = false;
        }
        i++;
        continue;
      }

      if (!inMessagesArray && depth === 1 && !isRootArray) {
        if (code === 58) { // ':'
          if (currentKey !== null) {
            expectVal = true;
            expectKey = false;
          }
        } else if (code === 44) { // ','
          if (valStart !== -1) {
            const primStr = buf.slice(valStart, i).trim();
            valStart = -1;
            if (primStr) onMeta(currentKey, JSON.parse(primStr));
          }
          currentKey = null;
          expectVal = false;
          expectKey = true;
        } else if (expectVal && valStart === -1 && code !== 32 && code !== 10 && code !== 13 && code !== 9) {
          valStart = i;
          valDepth = 1;
          expectVal = false;
        }
      }

      i++;
    }

    // Keep only active incomplete slice in buf
    let keepFrom = len;
    if (inString && strStart !== -1 && strStart < keepFrom) keepFrom = strStart;
    if (msgStart !== -1 && msgStart < keepFrom) keepFrom = msgStart;
    if (valStart !== -1 && valStart < keepFrom) keepFrom = valStart;

    if (keepFrom > 0) {
      buf = buf.slice(keepFrom);
      if (strStart !== -1) strStart -= keepFrom;
      if (msgStart !== -1) msgStart -= keepFrom;
      if (valStart !== -1) valStart -= keepFrom;
    }
    scanIdx = len - keepFrom;

    if (bytesRead - lastReportBytes >= 2 * 1024 * 1024) {
      lastReportBytes = bytesRead;
      onProgressBytes(bytesRead, totalBytes);
    }
  }

  onProgressBytes(totalBytes, totalBytes);
}

export async function runIngest({ filePath, dbPath }) {
  const stat = fs.statSync(filePath);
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

    CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE senders (
      id TEXT PRIMARY KEY,
      name TEXT,
      igid TEXT,
      profile_pic_url TEXT,
      msg_count INTEGER DEFAULT 0
    );
    CREATE TEMP TABLE staging (
      row_order INTEGER PRIMARY KEY AUTOINCREMENT,
      mid TEXT UNIQUE,
      ts INTEGER,
      ymd TEXT,
      sender_id TEXT,
      content_type TEXT,
      typename TEXT,
      search_raw TEXT,
      search_lower TEXT,
      search_norm TEXT,
      has_image INTEGER,
      has_video_gif INTEGER,
      has_link INTEGER,
      has_reply INTEGER,
      is_reaction_log INTEGER,
      data_json TEXT
    );
    CREATE TEMP TABLE staging_media (
      mid TEXT,
      ts INTEGER,
      kind TEXT,
      source TEXT,
      url TEXT,
      thumb TEXT,
      target_url TEXT,
      alt TEXT
    );
    CREATE TABLE reaction_stats (
      emoji TEXT PRIMARY KEY,
      cnt INTEGER DEFAULT 0
    );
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
  let inTx = false;
  const BATCH_SIZE = 5000;

  db.exec('BEGIN IMMEDIATE');
  inTx = true;

  await streamParseMessages(
    filePath,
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
        db.exec('COMMIT');
        db.exec('BEGIN IMMEDIATE');
      }
    },
    (bytesRead, totalBytes) => {
      emit({
        type: 'progress',
        phase: 'reading',
        bytesRead,
        totalBytes,
        count,
        percent: Math.min(70, Math.round((bytesRead / totalBytes) * 70)),
      });
    }
  );

  if (inTx) {
    db.exec('COMMIT');
    inTx = false;
  }

  emit({ type: 'progress', phase: 'indexing', count, percent: 75 });

  // Persist senders & reaction stats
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

  // Sort chronologically into dense seq_idx 0..N-1 & build FTS5 trigram index
  emit({ type: 'progress', phase: 'sorting', count, percent: 82 });
  db.exec(`
    CREATE TABLE messages (
      seq_idx INTEGER PRIMARY KEY,
      mid TEXT UNIQUE,
      ts INTEGER,
      ymd TEXT,
      sender_id TEXT,
      content_type TEXT,
      typename TEXT,
      search_raw TEXT,
      search_lower TEXT,
      search_norm TEXT,
      has_image INTEGER,
      has_video_gif INTEGER,
      has_link INTEGER,
      has_reply INTEGER,
      is_reaction_log INTEGER,
      data_json TEXT
    );

    INSERT INTO messages
    SELECT
      ROW_NUMBER() OVER (ORDER BY ts ASC, row_order DESC) - 1 AS seq_idx,
      mid, ts, ymd, sender_id, content_type, typename,
      search_raw, search_lower, search_norm,
      has_image, has_video_gif, has_link, has_reply, is_reaction_log, data_json
    FROM staging
    ORDER BY ts ASC, row_order DESC;

    DROP TABLE staging;

    CREATE INDEX idx_messages_ymd_seq ON messages(ymd, seq_idx);
    CREATE INDEX idx_messages_sender_seq ON messages(sender_id, seq_idx);
    CREATE INDEX idx_messages_mid ON messages(mid);

    CREATE TABLE media_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      seq_idx INTEGER,
      mid TEXT,
      ts INTEGER,
      kind TEXT,
      source TEXT,
      url TEXT,
      thumb TEXT,
      target_url TEXT,
      alt TEXT
    );

    INSERT INTO media_items (seq_idx, mid, ts, kind, source, url, thumb, target_url, alt)
    SELECT m.seq_idx, s.mid, s.ts, s.kind, s.source, s.url, s.thumb, s.target_url, s.alt
    FROM staging_media s
    JOIN messages m ON m.mid = s.mid
    ORDER BY m.seq_idx ASC;

    DROP TABLE staging_media;

    CREATE INDEX idx_media_seq ON media_items(seq_idx);
    CREATE INDEX idx_media_kind_seq ON media_items(kind, seq_idx);

    CREATE TABLE daily_stats (
      ymd TEXT PRIMARY KEY,
      cnt INTEGER,
      first_seq INTEGER
    );
    INSERT INTO daily_stats (ymd, cnt, first_seq)
    SELECT ymd, COUNT(*), MIN(seq_idx) FROM messages GROUP BY ymd ORDER BY ymd ASC;

    CREATE TABLE timeline_months (
      ym TEXT PRIMARY KEY,
      cnt INTEGER,
      first_seq INTEGER
    );
    INSERT INTO timeline_months (ym, cnt, first_seq)
    SELECT substr(ymd, 1, 7) AS ym, COUNT(*), MIN(seq_idx) FROM messages GROUP BY ym ORDER BY ym ASC;
  `);

  emit({ type: 'progress', phase: 'fts5', count, percent: 90 });

  db.exec(`
    CREATE VIRTUAL TABLE fts_norm USING fts5(
      search_norm,
      content='messages',
      content_rowid='seq_idx',
      tokenize='trigram'
    );
    INSERT INTO fts_norm(fts_norm) VALUES('rebuild');
  `);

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
