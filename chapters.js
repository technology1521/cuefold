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
      check(typeof t === 'string' && t.trim() && t.length <= MAX_TITLE &&
        !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(t) && !/[\ud800-\udfff]/u.test(t), 'badTitle', i+1)
      return { startMs: row.startMs, title: t.trim() }
    }).sort((a,b) => a.startMs-b.startMs)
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
  const api = { Editor, parseClock, clock, parse, serialize, validate, ChapterError, MAX_FILE, MAX, MAX_TITLE, DAY }
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.CueChapters = api
})(globalThis)
