/* Integer milliseconds throughout. Files are parsed before replacing the current edit. */
(function (root) {
  'use strict'
  const MAX = 500, MAX_TITLE = 160, MAX_FILE = 2 * 1024 * 1024, DAY = 86400000
  class ChapterError extends Error {
    constructor(code, at = '') { super(code); this.code = code; this.at = at }
  }
  const check = (ok, code, at) => { if (!ok) throw new ChapterError(code, at) }
  const int = Number.isSafeInteger
  const two = x => String(x).padStart(2, '0')
  function clock(ms, full = false, fraction = false) {
    const h = Math.floor(ms / 3600000)
    const m = Math.floor(ms / 60000) % 60
    const s = Math.floor(ms / 1000) % 60
    return (full || h ? two(h) + ':' : '') + two(m) + ':' + two(s) +
      (fraction || ms % 1000 ? '.' + String(ms % 1000).padStart(3,'0') : '')
  }
  function parseClock(value, at) {
    const m = /^(?:(\d{1,2}):)?(\d{1,4}):([0-5]\d)(?:\.(\d{1,3}))?$/.exec(value.trim())
    check(m && (!m[1] || (m[2].length === 2 && +m[2] < 60)), 'badTime', at)
    return ((Number(m[1] || 0) * 60 + +m[2]) * 60 + +m[3]) * 1000 + Number((m[4] || '').padEnd(3,'0'))
  }
  function validTitle(t) {
    return typeof t === 'string' && t.trim().length>0 && t.length<=MAX_TITLE &&
      !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(t) && !/[\ud800-\udfff]/u.test(t)
  }
  function validate(rows, durationMs) {
    check(int(durationMs) && durationMs > 0 && durationMs <= DAY, 'badDuration')
    check(Array.isArray(rows), 'badFile')
    check(rows.length <= MAX, 'tooMany')
    const used = new Set()
    return rows.map((row, i) => {
      check(row && int(row.startMs) && row.startMs >= 0 && row.startMs < durationMs, 'outside', i+1)
      check(!used.has(row.startMs), 'duplicate', clock(row.startMs))
      used.add(row.startMs)
      const t = row.title
      check(validTitle(t), 'badTitle', i+1)
      return { startMs: row.startMs, title: t.trim() }
    }).sort((a,b) => a.startMs-b.startMs)
  }
  // A pasted running order is deliberately checked in source order. File
  // imports retain the existing grammar so a saved title like "Intro 9:05"
  // always comes back intact, even if it happens to end in a timestamp.
  const pairs = { '[':']', '(':')', '（':'）', '【':'】' }
  const timeToken = String.raw`(?:\d{1,2}:)?\d{1,4}:\d{2}(?:\.\d{1,3})?`
  const wrapped = '([\\[(（【]?)(' + timeToken + ')([\\])）】]?)'
  const leading = new RegExp('^' + wrapped + '(?=$|[\\s\\-–—|｜：]|:(?![0-9:])|(?<=[\\])）】]))')
  const trailing = new RegExp('(?:^|[\\s\\-–—|｜]|(?=[\\[(（【]))' + wrapped + '$')
  function noteParts(line) {
    const value = line.trim().replace(/^(?:[•●▪◦‣·]|[-–—*+](?=\s)|\d{1,3}[.)、](?=\s))\s*/u,'')
    const first = leading.exec(value)
    const last = trailing.exec(value)
    const match = first || last
    if (!match) throw new ChapterError('badLine')
    const [,open,stamp,close] = match
    if ((pairs[open] || '') !== close) throw new ChapterError('badLine')
    const title = first
      ? value.slice(first[0].length).trim().replace(/^[–—|｜:：-]\s*/u,'').trim()
      : value.slice(0,last.index).trim().replace(/[–—|｜-]$/u,'').trim()
    if (/\d:\d{2}/.test(title)) throw new ChapterError('ambiguous')
    return { startMs:parseClock(stamp), title }
  }
  function reviewNotes(raw,durationMs) {
    check(typeof raw === 'string' && raw.length <= MAX_FILE && new TextEncoder().encode(raw).length <= MAX_FILE,'badFile')
    check(int(durationMs) && durationMs>0 && durationMs<=DAY,'badDuration')
    const source = raw.replace(/\r\n?/g,'\n')
    const entries = [], seen = new Map()
    let last = null, row = 0, nonblank = 0, blank = 0, errors = 0
    for (let start=0; start<source.length;) {
      let end = source.indexOf('\n',start)
      if (end===-1) end=source.length
      const line = source.slice(start,end)
      const item = { line:++row, start, end, issues:[] }
      start = end+1
      if (!line.trim()) { blank++; continue }
      nonblank++
      if (nonblank>MAX) {
        if (nonblank===MAX+1) {
          item.issues.push({ code:'tooMany' })
          entries.push(item)
        }
        errors++
        continue
      }
      try {
        // Reject oversized lines before attempting a timestamp search.
        check(line.length<=4096,'longLine')
        const parts = noteParts(line)
        const { startMs, title } = parts
        Object.assign(item,parts)
        const issue = (code,ref) => item.issues.push({code,ref})
        if (startMs>=durationMs) issue('outside')
        if (seen.has(startMs)) issue('repeatTime',seen.get(startMs))
        else seen.set(startMs,item.line)
        if (last && startMs<last.startMs) issue('backward',last.line)
        if (startMs<durationMs) last = item
        if (!validTitle(title)) issue('badTitle')
      } catch (error) {
        if (!(error instanceof ChapterError)) throw error
        item.issues.push({code:error.code})
      }
      if (item.issues.length) errors++
      entries.push(item)
    }
    const ready = nonblank>0 && errors===0
    return { entries, nonblank, blank, errors, chapters:ready ? validate(entries,durationMs) : null }
  }
  function esc(s) {
    return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  }
  function unesc(s) {
    return s.replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&nbsp;','\u00a0').replaceAll('&amp;','&')
  }
  function serialize(format, rows, durationMs, positionMs = 0) {
    const chapters = validate(rows, durationMs)
    if (format === 'json') {
      check(int(positionMs) && positionMs >= 0 && positionMs <= durationMs, 'outside')
      return JSON.stringify({ format:'cuefold', version:1, durationMs, positionMs, chapters }, null, 2) + '\n'
    }
    check(chapters.length, 'empty')
    if (format === 'txt') return chapters.map(c => clock(c.startMs) + ' ' + c.title).join('\n') + '\n'
    check(format === 'vtt','badFile')
    const stamp = ms => clock(ms, true, true)
    return 'WEBVTT\n\n' + chapters.map((c,i) =>
      stamp(c.startMs) + ' --> ' + stamp(chapters[i+1]?.startMs ?? durationMs) + '\n' + esc(c.title)
    ).join('\n\n') + '\n'
  }
  function parse(raw, durationMs) {
    check(typeof raw === 'string' && raw.length <= MAX_FILE, 'badFile')
    const input = raw.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim()
    check(input, 'empty')
    let rows, positionMs = null, gaps = false
    if (input[0] === '{') {
      let data
      try { data = JSON.parse(input) } catch { throw new ChapterError('badFile') }
      check(data && data.format === 'cuefold' && data.version === 1,'badFile')
      check(data.durationMs === durationMs, 'mismatch')
      check(int(data.positionMs) && data.positionMs >= 0 && data.positionMs <= durationMs, 'outside')
      positionMs = data.positionMs
      rows = data.chapters
    } else if (input.startsWith('WEBVTT')) {
      const blocks = input.split(/\n(?:[ \t]*\n)+/)
      check(/^WEBVTT(?:[ \t]+[^\n]*)?$/.test(blocks.shift()) && blocks.length, 'badVtt')
      let lastEnd = 0
      rows = blocks.map((block, i) => {
        const lines = block.split('\n')
        if (lines.length === 3 && !lines[0].includes('-->')) lines.shift()
        const cue = /^((?:\d{2}:)?\d{2}:\d{2}\.\d{3})[ \t]+-->[ \t]+((?:\d{2}:)?\d{2}:\d{2}\.\d{3})$/.exec(lines[0])
        check(cue && lines.length === 2 && !lines[1].includes('-->'), 'badVtt', i+1)
        const startMs = parseClock(cue[1], i+1), end = parseClock(cue[2], i+1)
        check(startMs >= lastEnd && end > startMs, 'badVtt', i+1)
        check(end <= durationMs, 'outside', i+1)
        if (i && startMs > lastEnd) gaps = true
        lastEnd = end
        return { startMs, title: unesc(lines[1]) }
      })
      gaps ||= lastEnd !== durationMs
    } else {
      rows = input.split('\n').filter(s => s.trim()).map((line,i) => {
        const parts = /^\s*(\S+)[ \t]+(.+)$/.exec(line)
        check(parts, 'badFile', i+1)
        return { startMs: parseClock(parts[1], i+1), title: parts[2] }
      })
    }
    return { chapters: validate(rows, durationMs), positionMs, gaps }
  }
  class Editor {
    constructor(durationMs, rows = []) {
      this.durationMs = durationMs
      this.rows = validate(rows, durationMs)
      this.previous = []
      this.next = []
    }
    replace(rows) {
      const changed = validate(rows, this.durationMs)
      if (JSON.stringify(this.rows) === JSON.stringify(changed)) return
      this.previous.push(this.rows)
      if (this.previous.length > 50) this.previous.shift()
      this.next.length = 0
      this.rows = changed
    }
    undo() {
      if (!this.previous.length) return
      this.next.push(this.rows)
      this.rows = this.previous.pop()
    }
    redo() {
      if (!this.next.length) return
      this.previous.push(this.rows)
      this.rows = this.next.pop()
    }
  }
  const api = { Editor, reviewNotes, parseClock, clock, parse, serialize, validate, ChapterError, MAX_FILE, MAX, MAX_TITLE, DAY }
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.CueChapters = api
})(globalThis)
