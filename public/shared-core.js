// IG Archive Studio — Universal Shared Engine Core (Node.js + Browser Web Worker)
// Pure ES module with zero Node/DOM-specific dependencies.

export const SCHEMA_VERSION = '3';

const utf8FatalDecoder = new TextDecoder('utf-8', { fatal: true });

export function stripAccents(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

export function fixMetaMojibake(s) {
  if (typeof s !== 'string' || !s) return s;
  // Official Meta JSON exports encode UTF-8 bytes as Latin-1 codepoints
  if (/[\u00c2-\u00f4][\u0080-\u00bf]/.test(s)) {
    try {
      const bytes = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) {
        const code = s.charCodeAt(i);
        if (code > 255) return s;
        bytes[i] = code;
      }
      return utf8FatalDecoder.decode(bytes);
    } catch { /* ignore invalid sequence */ }
  }
  return s;
}

export function safeUrl(u) {
  return typeof u === 'string' && /^https?:\/\//i.test(u) ? u : '';
}

export function toYMD(ms) {
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return '1970-01-01';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function normalizeMetaExportMessage(m, idx) {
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

// Meta may put participants after messages, or omit the enclosing object entirely.
export function normalizeImportedMessage(raw, index, isMetaExport) {
  const hasMetaShape = typeof raw.sender_name === 'string' && !raw.sender
    && (!raw.content || typeof raw.content === 'string');
  return isMetaExport || hasMetaShape ? normalizeMetaExportMessage(raw, index) : raw;
}

export function extractMediaFromMessage(m) {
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
  if (audioUrl && /audio|voice/i.test(`${tn} ${m.content_type || ''}`)) {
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

export function extractSearchableText(m) {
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

export function compactReplyForStorage(r) {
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

export function compactMessageForStorage(m) {
  const clone = {};
  if (m.content_type && m.content_type !== 'TEXT') clone.content_type = m.content_type;
  if (m.text_body) clone.text_body = m.text_body;
  if (m.content && typeof m.content === 'object') {
    const c = { ...m.content };
    if (c.text_body && c.text_body === m.text_body) delete c.text_body;
    if (!(c.__typename === 'SlideMessageText' && Object.keys(c).length === 1) && Object.keys(c).length) {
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
 * Push-based O(N) streaming JSON parser with SIMD indexOf string skipping.
 * Works identically with Node.js streams and Web ReadableStreams.
 */
export function createStreamingJsonScanner(onMeta, onMessage) {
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
  let scanIdx = 0;

  return {
    pushChunk(rawChunk) {
      if (!rawChunk) return;
      let chunk = rawChunk;
      if (!started && buf.length === 0 && chunk.charCodeAt(0) === 0xFEFF) {
        chunk = chunk.slice(1);
      }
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
    },
  };
}

export const INIT_SCHEMA_SQL = `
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
`;

export const FINALIZE_TABLES_SQL = `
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
`;

export const CREATE_FTS_SQL = `
  CREATE VIRTUAL TABLE fts_norm USING fts5(
    search_norm,
    content='messages',
    content_rowid='seq_idx',
    tokenize='trigram'
  );
  INSERT INTO fts_norm(fts_norm) VALUES('rebuild');
`;

export function parseQueryConditions(input) {
  const get = (k) => (input instanceof URLSearchParams ? (input.get(k) || '') : String(input?.[k] ?? ''));
  const q = get('q').trim();
  const mode = get('mode') === 'norm' ? 'norm' : 'exact';
  const caseSensitive = get('caseSensitive') === '1' || input?.caseSensitive === true;
  const type = get('type') || 'all';
  const sender = get('sender');
  const from = get('from');
  const to = get('to');
  const hideReactions = get('hideReactions') !== '0' && input?.hideReactions !== false;

  const clauses = [];
  const params = [];

  if (hideReactions) clauses.push('m.is_reaction_log = 0');
  if (type === 'image') clauses.push('m.has_image = 1');
  else if (type === 'video_gif') clauses.push('m.has_video_gif = 1');
  else if (type === 'link') clauses.push('m.has_link = 1');
  else if (type === 'reply') clauses.push('m.has_reply = 1');

  if (sender) { clauses.push('m.sender_id = ?'); params.push(sender); }
  if (from) { clauses.push('m.ymd >= ?'); params.push(from); }
  if (to) { clauses.push('m.ymd <= ?'); params.push(to); }

  let joinFts = '';
  let regexFilter = null;

  if (q) {
    const rxMatch = q.match(/^\/(.+)\/([gimsuy]*)$/);
    if (rxMatch) {
      const rawFlags = (caseSensitive ? rxMatch[2] : rxMatch[2] + 'i').replace(/[gy]/g, '');
      const flags = [...new Set(rawFlags)].join('');
      regexFilter = new RegExp(rxMatch[1], flags);
    } else {
      const unwrapped = (q.startsWith('"') && q.endsWith('"') && q.length >= 2) ? q.slice(1, -1) : q;
      const needle = mode === 'norm'
        ? stripAccents(unwrapped).toLowerCase()
        : (caseSensitive ? unwrapped : unwrapped.toLowerCase());
      const ftsNeedle = stripAccents(unwrapped).toLowerCase();
      const col = mode === 'norm' ? 'm.search_norm' : (caseSensitive ? 'm.search_raw' : 'm.search_lower');

      if ([...ftsNeedle].length >= 3 && !caseSensitive && needle.length > 0) {
        joinFts = `JOIN fts_norm f ON f.rowid = m.seq_idx`;
        clauses.push(`f.fts_norm MATCH ?`);
        params.push('"' + ftsNeedle.replace(/"/g, '""') + '"');
        clauses.push(`instr(${col}, ?) > 0`);
        params.push(needle);
      } else if (needle.length > 0) {
        clauses.push(`instr(${col}, ?) > 0`);
        params.push(needle);
      }
    }
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return { whereSql, joinFts, params, regexFilter, q, mode, caseSensitive, hideReactions };
}

export function hydrateMessageRow(row) {
  let parsed = {};
  try { parsed = JSON.parse(row.data_json); } catch { /* ignore */ }
  return {
    id: row.mid,
    message_id: row.mid,
    sender_fbid: row.sender_id,
    timestamp_ms: row.ts,
    seq_idx: row.seq_idx,
    mid: row.mid,
    ts: row.ts,
    ymd: row.ymd,
    sender_id: row.sender_id,
    has_image: row.has_image,
    has_video_gif: row.has_video_gif,
    has_link: row.has_link,
    has_reply: row.has_reply,
    is_reaction_log: row.is_reaction_log,
    ...parsed,
  };
}
