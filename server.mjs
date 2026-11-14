import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const ARCHIVES_DIR = path.join(ROOT_DIR, 'archives');
const CACHE_DIR = path.join(ROOT_DIR, '.cache');
const PORT = Number(process.env.PORT || 3456);
const SCHEMA_VERSION = '3';

fs.mkdirSync(ARCHIVES_DIR, { recursive: true });
fs.mkdirSync(CACHE_DIR, { recursive: true });

// Remove interrupted .part uploads or .tmp index artifacts from prior runs
for (const [dir, suffix] of [[ARCHIVES_DIR, '.part'], [CACHE_DIR, '.tmp']]) {
  try {
    for (const f of fs.readdirSync(dir)) {
      if (f.includes(suffix) || f.endsWith(suffix)) {
        try { fs.unlinkSync(path.join(dir, f)); } catch { /* ignore */ }
      }
    }
  } catch { /* ignore */ }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const SKIP_JSON_NAMES = new Set(['package.json', 'package-lock.json', 'tsconfig.json']);

const dbCache = new Map();       // key -> { db, mtimeMs, size }
const fileRegistry = new Map();  // key -> item
const activeJobs = new Map();    // jobId -> { id, key, filename, status, phase, percent, count, error, listeners: Set }
const keyToJob = new Map();      // key -> jobId

function stripAccents(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function fileKeyFor(filePath) {
  const rel = path.relative(ROOT_DIR, filePath).replace(/\\/g, '/');
  return crypto.createHash('sha1').update(rel).digest('hex').slice(0, 12);
}

function discoverJsonFiles() {
  const results = [];
  const scanDirs = [ROOT_DIR, ARCHIVES_DIR];
  fileRegistry.clear();
  for (const dir of scanDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (!entry.name.toLowerCase().endsWith('.json')) continue;
      if (dir === ROOT_DIR && SKIP_JSON_NAMES.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      const stat = fs.statSync(fullPath);
      const key = fileKeyFor(fullPath);
      const dbPath = path.join(CACHE_DIR, `${key}.sqlite`);
      const item = { key, name: entry.name, relPath: path.relative(ROOT_DIR, fullPath).replace(/\\/g, '/'), fullPath, dbPath, stat };
      results.push(item);
      fileRegistry.set(key, item);
    }
  }
  results.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
  return results;
}

function closeDb(key) {
  const entry = dbCache.get(key);
  if (entry) {
    try { entry.db.close(); } catch { /* ignore */ }
    dbCache.delete(key);
  }
}

function isDbFresh(item) {
  if (!fs.existsSync(item.dbPath)) return false;
  let db = null;
  try {
    db = new DatabaseSync(item.dbPath, { readOnly: true });
    const rows = db.prepare('SELECT k, v FROM meta WHERE k IN (?, ?, ?)').all('schema_version', 'file_size', 'mtime_ms');
    const map = Object.fromEntries(rows.map((r) => [r.k, r.v]));
    return (
      map.schema_version === SCHEMA_VERSION &&
      map.file_size === String(item.stat.size) &&
      map.mtime_ms === String(Math.floor(item.stat.mtimeMs))
    );
  } catch {
    return false;
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

function getDb(key) {
  let item = fileRegistry.get(key);
  if (!item) {
    discoverJsonFiles();
    item = fileRegistry.get(key);
  }
  if (!item) return null;

  const cached = dbCache.get(key);
  if (cached && cached.mtimeMs === item.stat.mtimeMs && cached.size === item.stat.size) {
    return { db: cached.db, item };
  }
  closeDb(key);

  if (!isDbFresh(item)) return { db: null, item };

  const db = new DatabaseSync(item.dbPath, { readOnly: true });
  db.exec('PRAGMA temp_store = MEMORY; PRAGMA cache_size = -32000;');
  dbCache.set(key, { db, mtimeMs: item.stat.mtimeMs, size: item.stat.size });
  return { db, item };
}

function readThreadSummary(db, item) {
  const metaRows = db.prepare('SELECT k, v FROM meta').all();
  const meta = Object.fromEntries(metaRows.map((r) => [r.k, r.v]));
  const senders = db.prepare('SELECT id, name, igid, profile_pic_url, msg_count FROM senders ORDER BY msg_count DESC').all();
  const timeline = db.prepare('SELECT ym, cnt, first_seq FROM timeline_months ORDER BY ym ASC').all();

  let threadInfo = null;
  try { threadInfo = JSON.parse(meta.thread_info_json || 'null'); } catch { /* ignore */ }

  return {
    key: item.key,
    filename: item.name,
    fileSize: item.stat.size,
    title: meta.title || item.name,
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

function broadcastJob(job) {
  const payload = `data: ${JSON.stringify({
    id: job.id,
    key: job.key,
    filename: job.filename,
    status: job.status,
    phase: job.phase,
    percent: job.percent,
    count: job.count,
    totalMessages: job.totalMessages || 0,
    error: job.error || null,
  })}\n\n`;
  for (const res of job.listeners) {
    try { res.write(payload); } catch { job.listeners.delete(res); }
  }
}

function startIngestJob(item) {
  const existingId = keyToJob.get(item.key);
  if (existingId) {
    const existing = activeJobs.get(existingId);
    if (existing && (existing.status === 'running' || existing.status === 'queued')) {
      return existing;
    }
  }

  closeDb(item.key);
  const jobId = crypto.randomBytes(8).toString('hex');
  const job = {
    id: jobId,
    key: item.key,
    filename: item.name,
    status: 'running',
    phase: 'starting',
    percent: 0,
    count: 0,
    totalMessages: 0,
    error: null,
    listeners: new Set(),
  };
  activeJobs.set(jobId, job);
  keyToJob.set(item.key, jobId);

  const worker = new Worker(path.join(ROOT_DIR, 'ingest-worker.mjs'), {
    workerData: { filePath: item.fullPath, dbPath: item.dbPath },
    execArgv: ['--no-warnings'],
  });

  worker.on('message', (msg) => {
    if (msg.type === 'progress') {
      job.phase = msg.phase;
      job.percent = msg.percent ?? job.percent;
      job.count = msg.count ?? job.count;
      broadcastJob(job);
    } else if (msg.type === 'done') {
      job.status = 'done';
      job.phase = 'done';
      job.percent = 100;
      job.totalMessages = msg.totalMessages;
      job.count = msg.totalMessages;
      broadcastJob(job);
      for (const res of job.listeners) {
        try { res.end(); } catch { /* ignore */ }
      }
      job.listeners.clear();
    } else if (msg.type === 'error') {
      job.status = 'error';
      job.error = msg.message;
      broadcastJob(job);
      for (const res of job.listeners) {
        try { res.end(); } catch { /* ignore */ }
      }
      job.listeners.clear();
    }
  });

  worker.on('error', (err) => {
    job.status = 'error';
    job.error = err.message;
    broadcastJob(job);
    for (const res of job.listeners) {
      try { res.end(); } catch { /* ignore */ }
    }
    job.listeners.clear();
  });

  return job;
}

function sendJson(req, res, statusCode, data) {
  const raw = JSON.stringify(data);
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  if (raw.length > 1024 && acceptEnc.includes('gzip')) {
    const gz = zlib.gzipSync(raw, { level: 6 });
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Encoding': 'gzip',
      'Cache-Control': 'no-store',
    });
    res.end(gz);
  } else {
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(raw);
  }
}

function parseQueryConditions(urlObj) {
  const p = urlObj.searchParams;
  const q = (p.get('q') || '').trim();
  const mode = p.get('mode') === 'norm' ? 'norm' : 'exact';
  const caseSensitive = p.get('caseSensitive') === '1';
  const type = p.get('type') || 'all';
  const sender = p.get('sender') || '';
  const from = p.get('from') || '';
  const to = p.get('to') || '';
  const hideReactions = p.get('hideReactions') !== '0';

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

function hydrateRow(row) {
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

function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;

  // 1. List discovered archives
  if (req.method === 'GET' && pathname === '/api/threads') {
    const items = discoverJsonFiles().map((item) => {
      const fresh = isDbFresh(item);
      let metaSummary = null;
      if (fresh) {
        try {
          const got = getDb(item.key);
          if (got?.db) {
            const rows = got.db.prepare('SELECT k, v FROM meta WHERE k IN (?, ?, ?, ?, ?)').all('title', 'total_messages', 'total_media', 'min_ymd', 'max_ymd');
            metaSummary = Object.fromEntries(rows.map((r) => [r.k, r.v]));
          }
        } catch { /* ignore */ }
      }
      const jobId = keyToJob.get(item.key);
      const job = jobId ? activeJobs.get(jobId) : null;
      return {
        key: item.key,
        name: item.name,
        relPath: item.relPath,
        fileSize: item.stat.size,
        mtimeMs: item.stat.mtimeMs,
        status: fresh ? 'ready' : (job?.status === 'running' ? 'indexing' : 'unindexed'),
        jobId: job?.status === 'running' ? job.id : null,
        title: metaSummary?.title || item.name,
        totalMessages: metaSummary ? Number(metaSummary.total_messages || 0) : null,
        totalMedia: metaSummary ? Number(metaSummary.total_media || 0) : null,
        minYmd: metaSummary?.min_ymd || '',
        maxYmd: metaSummary?.max_ymd || '',
      };
    });
    return sendJson(req, res, 200, { threads: items });
  }

  // 2. Streaming JSON file upload -> saves into archives/ and starts ingestion
  if (req.method === 'POST' && pathname === '/api/upload') {
    const rawName = urlObj.searchParams.get('name') || `upload_${Date.now()}.json`;
    let safeName = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, '_');
    if (!safeName.toLowerCase().endsWith('.json')) safeName += '.json';
    const destPath = path.join(ARCHIVES_DIR, safeName);
    const tmpPath = `${destPath}.${Date.now()}.part`;

    const ws = fs.createWriteStream(tmpPath);
    req.pipe(ws);
    ws.on('finish', () => {
      fs.renameSync(tmpPath, destPath);
      const key = fileKeyFor(destPath);
      const items = discoverJsonFiles();
      const item = items.find((x) => x.key === key);
      if (!item) return sendJson(req, res, 500, { error: 'Upload saved but not discovered' });
      const job = startIngestJob(item);
      sendJson(req, res, 200, { key: item.key, jobId: job.id, status: job.status });
    });
    ws.on('error', (err) => {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      sendJson(req, res, 500, { error: err.message });
    });
    return;
  }

  // 3. SSE Job Progress
  const jobMatch = pathname.match(/^\/api\/jobs\/([a-f0-9]+)(?:\/events)?$/);
  if (req.method === 'GET' && jobMatch) {
    const job = activeJobs.get(jobMatch[1]);
    if (!job) return sendJson(req, res, 404, { error: 'Job not found' });
    if (pathname.endsWith('/events')) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(`data: ${JSON.stringify({
        id: job.id, key: job.key, filename: job.filename,
        status: job.status, phase: job.phase, percent: job.percent,
        count: job.count, totalMessages: job.totalMessages, error: job.error,
      })}\n\n`);
      if (job.status === 'done' || job.status === 'error') {
        res.end();
        return;
      }
      job.listeners.add(res);
      req.on('close', () => job.listeners.delete(res));
      return;
    }
    return sendJson(req, res, 200, {
      id: job.id, key: job.key, status: job.status, phase: job.phase,
      percent: job.percent, count: job.count, totalMessages: job.totalMessages, error: job.error,
    });
  }

  // 4. Thread-scoped APIs
  const tMatch = pathname.match(/^\/api\/threads\/([a-f0-9]+)\/(open|summary|messages|search|locate|media|stats)$/);
  if (!tMatch) return sendJson(req, res, 404, { error: 'Not found' });

  const [, key, action] = tMatch;

  if (req.method === 'POST' && action === 'open') {
    const items = discoverJsonFiles();
    const item = items.find((x) => x.key === key);
    if (!item) return sendJson(req, res, 404, { error: 'Archive not found' });

    if (isDbFresh(item)) {
      const got = getDb(key);
      return sendJson(req, res, 200, { status: 'ready', summary: readThreadSummary(got.db, got.item) });
    }
    const job = startIngestJob(item);
    return sendJson(req, res, 202, { status: 'indexing', jobId: job.id });
  }

  const got = getDb(key);
  if (!got) return sendJson(req, res, 404, { error: 'Archive not found' });
  if (!got.db) return sendJson(req, res, 409, { error: 'Archive not indexed yet', code: 'NOT_INDEXED' });
  const { db, item } = got;

  if (req.method === 'GET' && action === 'summary') {
    return sendJson(req, res, 200, readThreadSummary(db, item));
  }

  if (req.method === 'GET' && action === 'messages') {
    const p = urlObj.searchParams;
    const limit = Math.max(1, Math.min(200, Number(p.get('limit') || 80)));
    const filterOnly = p.get('filterOnly') === '1';

    let cond;
    try {
      cond = parseQueryConditions(urlObj);
    } catch (err) {
      return sendJson(req, res, 400, { error: `Regex không hợp lệ: ${err.message}` });
    }

    if (filterOnly) {
      const offset = Math.max(0, Number(p.get('offset') || 0));
      if (cond.regexFilter) {
        const stmt = db.prepare(`SELECT m.seq_idx, m.search_raw FROM messages m ${cond.whereSql} ORDER BY m.seq_idx ASC`);
        const pageSeqs = [];
        let total = 0;
        for (const r of stmt.iterate(...cond.params)) {
          if (cond.regexFilter.test(r.search_raw)) {
            if (total >= offset && pageSeqs.length < limit) pageSeqs.push(r.seq_idx);
            total++;
          }
        }
        const matched = pageSeqs.length
          ? db.prepare(`SELECT seq_idx, mid, ts, ymd, sender_id, has_image, has_video_gif, has_link, has_reply, is_reaction_log, data_json FROM messages WHERE seq_idx IN (${pageSeqs.map(() => '?').join(',')}) ORDER BY seq_idx ASC`).all(...pageSeqs).map(hydrateRow)
          : [];
        return sendJson(req, res, 200, {
          messages: matched,
          total,
          offset,
          hasMoreBefore: offset > 0,
          hasMoreAfter: offset + matched.length < total,
        });
      }

      const sqlCount = `SELECT COUNT(*) AS cnt FROM messages m ${cond.joinFts} ${cond.whereSql}`;
      const total = Number(db.prepare(sqlCount).get(...cond.params)?.cnt || 0);
      const sqlRows = `SELECT m.seq_idx, m.mid, m.ts, m.ymd, m.sender_id, m.has_image, m.has_video_gif, m.has_link, m.has_reply, m.is_reaction_log, m.data_json FROM messages m ${cond.joinFts} ${cond.whereSql} ORDER BY m.seq_idx ASC LIMIT ? OFFSET ?`;
      const rows = db.prepare(sqlRows).all(...cond.params, limit, offset);
      return sendJson(req, res, 200, {
        messages: rows.map(hydrateRow),
        total,
        offset,
        hasMoreBefore: offset > 0,
        hasMoreAfter: offset + rows.length < total,
      });
    }

    // Standard chronological / filtered windowing by seq_idx (O(1) keyset seek)
    const nonTextClause = cond.hideReactions ? 'is_reaction_log = 0' : '1=1';
    const extraClauses = [];
    const extraParams = [];
    if (cond.hideReactions) extraClauses.push('is_reaction_log = 0');
    const type = p.get('type') || 'all';
    if (type === 'image') extraClauses.push('has_image = 1');
    else if (type === 'video_gif') extraClauses.push('has_video_gif = 1');
    else if (type === 'link') extraClauses.push('has_link = 1');
    else if (type === 'reply') extraClauses.push('has_reply = 1');
    if (p.get('sender')) { extraClauses.push('sender_id = ?'); extraParams.push(p.get('sender')); }
    if (p.get('from')) { extraClauses.push('ymd >= ?'); extraParams.push(p.get('from')); }
    if (p.get('to')) { extraClauses.push('ymd <= ?'); extraParams.push(p.get('to')); }
    const baseWhere = extraClauses.length ? extraClauses.join(' AND ') : '1=1';

    const beforeSeq = p.has('beforeSeq') ? Number(p.get('beforeSeq')) : null;
    const afterSeq = p.has('afterSeq') ? Number(p.get('afterSeq')) : null;
    const aroundSeq = p.has('aroundSeq') ? Number(p.get('aroundSeq')) : null;

    let rows = [];
    if (beforeSeq !== null) {
      rows = db.prepare(`SELECT seq_idx, mid, ts, ymd, sender_id, has_image, has_video_gif, has_link, has_reply, is_reaction_log, data_json FROM messages WHERE seq_idx < ? AND ${baseWhere} ORDER BY seq_idx DESC LIMIT ?`)
        .all(beforeSeq, ...extraParams, limit).reverse();
    } else if (afterSeq !== null) {
      rows = db.prepare(`SELECT seq_idx, mid, ts, ymd, sender_id, has_image, has_video_gif, has_link, has_reply, is_reaction_log, data_json FROM messages WHERE seq_idx > ? AND ${baseWhere} ORDER BY seq_idx ASC LIMIT ?`)
        .all(afterSeq, ...extraParams, limit);
    } else if (aroundSeq !== null) {
      const half = Math.floor(limit / 2);
      const upper = db.prepare(`SELECT seq_idx, mid, ts, ymd, sender_id, has_image, has_video_gif, has_link, has_reply, is_reaction_log, data_json FROM messages WHERE seq_idx <= ? AND ${baseWhere} ORDER BY seq_idx DESC LIMIT ?`)
        .all(aroundSeq, ...extraParams, half).reverse();
      const lower = db.prepare(`SELECT seq_idx, mid, ts, ymd, sender_id, has_image, has_video_gif, has_link, has_reply, is_reaction_log, data_json FROM messages WHERE seq_idx > ? AND ${baseWhere} ORDER BY seq_idx ASC LIMIT ?`)
        .all(aroundSeq, ...extraParams, limit - upper.length);
      rows = [...upper, ...lower];
    } else {
      // Latest messages (end of thread)
      rows = db.prepare(`SELECT seq_idx, mid, ts, ymd, sender_id, has_image, has_video_gif, has_link, has_reply, is_reaction_log, data_json FROM messages WHERE ${baseWhere} ORDER BY seq_idx DESC LIMIT ?`)
        .all(...extraParams, limit).reverse();
    }

    const firstSeq = rows.length ? rows[0].seq_idx : null;
    const lastSeq = rows.length ? rows[rows.length - 1].seq_idx : null;
    const hasMoreBefore = firstSeq !== null
      ? Boolean(db.prepare(`SELECT 1 FROM messages WHERE seq_idx < ? AND ${baseWhere} LIMIT 1`).get(firstSeq, ...extraParams))
      : false;
    const hasMoreAfter = lastSeq !== null
      ? Boolean(db.prepare(`SELECT 1 FROM messages WHERE seq_idx > ? AND ${baseWhere} LIMIT 1`).get(lastSeq, ...extraParams))
      : false;

    return sendJson(req, res, 200, {
      messages: rows.map(hydrateRow),
      hasMoreBefore,
      hasMoreAfter,
      nonTextClause,
    });
  }

  if (req.method === 'GET' && action === 'search') {
    const maxMatches = Math.max(100, Math.min(20000, Number(urlObj.searchParams.get('limit') || 10000)));
    let cond;
    try {
      cond = parseQueryConditions(urlObj);
    } catch (err) {
      return sendJson(req, res, 400, { error: `Regex không hợp lệ: ${err.message}` });
    }

    if (!cond.q) return sendJson(req, res, 200, { total: 0, capped: false, matches: [] });

    if (cond.regexFilter) {
      const stmt = db.prepare(`SELECT m.seq_idx, m.mid, m.ts, m.search_raw FROM messages m ${cond.whereSql} ORDER BY m.seq_idx ASC`);
      const matches = [];
      let total = 0;
      for (const r of stmt.iterate(...cond.params)) {
        if (cond.regexFilter.test(r.search_raw)) {
          total++;
          if (matches.length < maxMatches) matches.push({ seq: r.seq_idx, mid: r.mid, ts: r.ts });
        }
      }
      return sendJson(req, res, 200, { total, capped: total > maxMatches, matches });
    }

    const total = Number(db.prepare(`SELECT COUNT(*) AS cnt FROM messages m ${cond.joinFts} ${cond.whereSql}`).get(...cond.params)?.cnt || 0);
    const matches = db.prepare(`SELECT m.seq_idx AS seq, m.mid, m.ts FROM messages m ${cond.joinFts} ${cond.whereSql} ORDER BY m.seq_idx ASC LIMIT ?`)
      .all(...cond.params, maxMatches);
    return sendJson(req, res, 200, { total, capped: total > maxMatches, matches });
  }

  if (req.method === 'GET' && action === 'locate') {
    const mid = urlObj.searchParams.get('mid');
    const ymd = urlObj.searchParams.get('ymd');
    if (mid) {
      const row = db.prepare('SELECT seq_idx, mid, ts, ymd FROM messages WHERE mid = ?').get(mid);
      if (!row) return sendJson(req, res, 404, { error: 'Message not found' });
      return sendJson(req, res, 200, row);
    }
    if (ymd) {
      let row = db.prepare('SELECT seq_idx, mid, ts, ymd FROM messages WHERE ymd >= ? ORDER BY seq_idx ASC LIMIT 1').get(ymd);
      if (!row) row = db.prepare('SELECT seq_idx, mid, ts, ymd FROM messages ORDER BY seq_idx DESC LIMIT 1').get();
      if (!row) return sendJson(req, res, 404, { error: 'No messages' });
      return sendJson(req, res, 200, row);
    }
    return sendJson(req, res, 400, { error: 'Provide mid or ymd' });
  }

  if (req.method === 'GET' && action === 'media') {
    const kind = urlObj.searchParams.get('kind') || 'all';
    const offset = Math.max(0, Number(urlObj.searchParams.get('offset') || 0));
    const limit = Math.max(1, Math.min(120, Number(urlObj.searchParams.get('limit') || 60)));

    let where = '';
    if (kind === 'image') where = `WHERE kind = 'image'`;
    else if (kind === 'video_gif') where = `WHERE kind IN ('video', 'gif', 'sticker')`;
    else if (kind === 'xma') where = `WHERE source = 'xma'`;

    const total = Number(db.prepare(`SELECT COUNT(*) AS cnt FROM media_items ${where}`).get()?.cnt || 0);
    const items = db.prepare(`SELECT id, seq_idx, mid, ts, kind, source, url, thumb, target_url, alt FROM media_items ${where} ORDER BY seq_idx DESC, id DESC LIMIT ? OFFSET ?`)
      .all(limit, offset);
    return sendJson(req, res, 200, { total, offset, items });
  }

  if (req.method === 'GET' && action === 'stats') {
    const totals = db.prepare(`
      SELECT
        COUNT(*) AS totalRecords,
        SUM(CASE WHEN is_reaction_log = 0 THEN 1 ELSE 0 END) AS totalNonLog,
        SUM(has_image) AS imageMsgs,
        SUM(has_video_gif) AS videoGifMsgs,
        SUM(has_link) AS linkMsgs,
        SUM(has_reply) AS replyMsgs
      FROM messages
    `).get();
    const totalDays = Number(db.prepare('SELECT COUNT(*) AS cnt FROM daily_stats').get()?.cnt || 0);
    const senders = db.prepare('SELECT id, name, igid, profile_pic_url, msg_count FROM senders ORDER BY msg_count DESC').all();
    const topDays = db.prepare('SELECT ymd, cnt, first_seq FROM daily_stats ORDER BY cnt DESC LIMIT 6').all();
    const topReactions = db.prepare('SELECT emoji, cnt FROM reaction_stats ORDER BY cnt DESC LIMIT 10').all();
    return sendJson(req, res, 200, { totals, totalDays, senders, topDays, topReactions });
  }

  return sendJson(req, res, 404, { error: 'Unknown action' });
}

function serveStatic(req, res, urlObj) {
  let reqPath = urlObj.pathname === '/' ? '/index.html' : urlObj.pathname;
  const resolved = path.resolve(PUBLIC_DIR, `.${reqPath}`);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== PUBLIC_DIR) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404);
    return res.end('Not found');
  }
  const ext = path.extname(resolved).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const raw = fs.readFileSync(resolved);
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  if (raw.length > 1024 && acceptEnc.includes('gzip')) {
    res.writeHead(200, { 'Content-Type': mime, 'Content-Encoding': 'gzip', 'Cache-Control': 'no-cache' });
    res.end(zlib.gzipSync(raw));
  } else {
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-cache' });
    res.end(raw);
  }
}

const server = http.createServer((req, res) => {
  try {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (urlObj.pathname.startsWith('/api/')) {
      return handleApi(req, res, urlObj);
    }
    return serveStatic(req, res, urlObj);
  } catch (err) {
    console.error('Server error:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message }));
    }
  }
});

function shutdown() {
  for (const entry of dbCache.values()) {
    try { entry.db.close(); } catch { /* ignore */ }
  }
  dbCache.clear();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n✨ IG Archive Studio đang chạy!`);
  console.log(`   ➜ Máy tính (Local): http://localhost:${PORT}`);
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`   ➜ Điện thoại (LAN): http://${net.address}:${PORT}`);
      }
    }
  }
  console.log(`\n📁 Thư mục lưu trữ JSON: ${ROOT_DIR} & ${ARCHIVES_DIR}\n`);
});
