// Render search results without depending on the DOM or application state.
import { stripAccents } from './shared-core.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function findMatchRanges(text, f) {
  const q = (f.q || '').trim();
  if (!q || !text) return [];

  const rxMatch = q.match(/^\/(.+)\/([gimsuy]*)$/);
  if (rxMatch) {
    try {
      const baseFlags = (f.caseSensitive ? rxMatch[2] : rxMatch[2] + 'i').replace(/[y]/g, '');
      const flags = [...new Set((baseFlags + 'g').split(''))].join('');
      const rx = new RegExp(rxMatch[1], flags);
      const ranges = [];
      let m;
      while ((m = rx.exec(text)) !== null) {
        if (m[0].length === 0) {
          rx.lastIndex++;
          continue;
        }
        ranges.push([m.index, m.index + m[0].length]);
        if (ranges.length >= 40) break;
      }
      return ranges;
    } catch {
      return [];
    }
  }

  const unwrapped = (q.startsWith('"') && q.endsWith('"') && q.length >= 2) ? q.slice(1, -1) : q;
  if (!unwrapped) return [];

  if (f.mode === 'norm') {
    const needle = stripAccents(unwrapped).toLowerCase();
    if (!needle) return [];
    let norm = '';
    const mapStart = [];
    for (let i = 0; i < text.length; i++) {
      const piece = stripAccents(text[i]).toLowerCase();
      for (let k = 0; k < piece.length; k++) {
        norm += piece[k];
        mapStart.push(i);
      }
    }
    const ranges = [];
    let pos = 0;
    while ((pos = norm.indexOf(needle, pos)) !== -1) {
      const sOrig = mapStart[pos];
      let eOrig = mapStart[pos + needle.length - 1] + 1;
      while (eOrig < text.length && /[\u0300-\u036f]/.test(text[eOrig])) eOrig++;
      ranges.push([sOrig, eOrig]);
      pos += needle.length;
      if (ranges.length >= 40) break;
    }
    return ranges;
  }

  const hay = f.caseSensitive ? text : text.toLowerCase();
  const needle = f.caseSensitive ? unwrapped : unwrapped.toLowerCase();
  if (!needle) return [];
  const ranges = [];
  let pos = 0;
  while ((pos = hay.indexOf(needle, pos)) !== -1) {
    ranges.push([pos, pos + needle.length]);
    pos += needle.length;
    if (ranges.length >= 40) break;
  }
  return ranges;
}

function renderSegmentWithMarks(segText, segOffset, ranges) {
  if (!ranges.length) return escapeHtml(segText);
  let out = '';
  let cursor = segOffset;
  const segEnd = segOffset + segText.length;

  for (const [rs, re] of ranges) {
    if (re <= cursor || rs >= segEnd) continue;
    const clampedStart = Math.max(rs, cursor);
    const clampedEnd = Math.min(re, segEnd);
    if (clampedStart > cursor) {
      out += escapeHtml(segText.slice(cursor - segOffset, clampedStart - segOffset));
    }
    out += `<mark>${escapeHtml(segText.slice(clampedStart - segOffset, clampedEnd - segOffset))}</mark>`;
    cursor = clampedEnd;
  }
  if (cursor < segEnd) {
    out += escapeHtml(segText.slice(cursor - segOffset));
  }
  return out;
}

export function formatMessageTextHtml(text, filters) {
  if (!text) return '';
  const hasQ = Boolean(filters.q.trim());
  const hasUrl = text.includes('http://') || text.includes('https://');
  if (!hasQ && !hasUrl) return escapeHtml(text);

  const ranges = hasQ ? findMatchRanges(text, filters) : [];
  if (!hasUrl) return renderSegmentWithMarks(text, 0, ranges);

  const urlRegex = /https?:\/\/[^\s<>"'`]+/gi;
  let out = '';
  let lastIdx = 0;
  let m;

  while ((m = urlRegex.exec(text)) !== null) {
    const start = m.index;
    const url = m[0];
    if (start > lastIdx) {
      out += renderSegmentWithMarks(text.slice(lastIdx, start), lastIdx, ranges);
    }
    const innerHtml = renderSegmentWithMarks(url, start, ranges);
    out += `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${innerHtml}</a>`;
    lastIdx = start + url.length;
  }
  if (lastIdx < text.length) {
    out += renderSegmentWithMarks(text.slice(lastIdx), lastIdx, ranges);
  }
  return out;
}
