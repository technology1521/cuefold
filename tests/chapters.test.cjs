'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { parseClock, clock, parse, reviewNotes, serialize, Editor, validate, DAY } = require('../chapters.js')
const { chapters, durationMs } = require('../sound.js')
const row = (startMs,title='A') => ({ startMs,title })

test('hour rolls and fractional seconds remain integer milliseconds', () => {
  for (const ms of [0,9,999,1000,59999,60000,3599999,3600000,DAY-1,DAY]) {
    assert.equal(parseClock(clock(ms)),ms)
    assert.equal(parseClock(clock(ms,true,true)),ms)
  }
  assert.equal(parseClock('90:12.2'),5412200)
  assert.equal(parseClock('2:01:04.05'),7264050)
  for (const input of ['00:60','1:60:00','02:03.1234','-1:00','1:2','9','1:32:3']) {
    assert.throws(()=>parseClock(input),{code:'badTime'})
  }
})

test('plain text with BOM and CRLF sorts by start and retains punctuation',()=>{
  const actual = parse('\ufeff11:00.081 歌曲 <三>\r\n\r\n0:00 01 - Intro -- sample\r\n',690000)
  assert.deepEqual(actual.chapters,[row(0,'01 - Intro -- sample'),row(660081,'歌曲 <三>')])
  assert.equal(actual.positionMs,null)
  assert.equal(actual.gaps,false)
})

test('the three distributed examples match the opening session exactly',()=>{
  for (const format of ['txt','vtt','json']) {
    const bytes = fs.readFileSync(path.join(__dirname,'../examples/low-tide.'+format),'utf8').replaceAll('\r\n','\n')
    assert.equal(bytes,serialize(format,chapters,durationMs,14250))
    const result = parse(bytes,durationMs)
    assert.deepEqual(result.chapters,chapters)
    assert.equal(result.positionMs,format==='json'?14250:null)
    assert.equal(result.gaps,false)
  }
})

test('WebVTT is contiguous, escapes text once and ends at the track boundary',()=>{
  const rows = [row(1000,'开场 &amp; 🎧'),row(2015,'<cue> A --> B & C')]
  const vtt = serialize('vtt',rows,5000)
  assert.equal(vtt,'WEBVTT\n\n00:00:01.000 --> 00:00:02.015\n开场 &amp;amp; 🎧\n\n00:00:02.015 --> 00:00:05.000\n&lt;cue&gt; A --&gt; B &amp; C\n')
  assert.deepEqual(parse(vtt,5000).chapters,rows)
  const gap = 'WEBVTT\n\nfirst\n00:01.000 --> 00:02.000\nPart A\n\n00:03.000 --> 00:04.000\nPart B'
  assert.equal(parse(gap,5000).gaps,true)
  assert.throws(()=>parse(gap.replace('03.000','01.001'),5000),{code:'badVtt'})
  assert.throws(()=>parse(gap.replace('04.000','06.000'),5000),{code:'outside'})
})

test('recovery checks format, duration, position and title without serializing a local path',()=>{
  const project = serialize('json',[{startMs:1,title:'Welcome',file:'hidden.wav'}],500,500)
  assert.doesNotMatch(project,/hidden|file/)
  assert.equal(parse(project,500).positionMs,500)
  assert.throws(()=>parse(project,501),{code:'mismatch'})
  const data = JSON.parse(project)
  for (const bad of [{version:3},{positionMs:501},{positionMs:1.01},{chapters:'fake'},{chapters:[row(1,'')]}]) {
    assert.throws(()=>parse(JSON.stringify({...data,...bad}),500))
  }
  assert.deepEqual(parse(serialize('json',[],200),200).chapters,[])
  assert.throws(()=>serialize('txt',[],200),{code:'empty'})
})

test('duplicate, out-of-bounds and invalid edits leave the undo branch intact',()=>{
  const model = new Editor(100,[row(1)])
  model.replace([row(31),row(1)])
  model.undo()
  assert.throws(()=>model.replace([row(1),row(1)]),{code:'duplicate'})
  assert.throws(()=>model.replace([row(100)]),{code:'outside'})
  assert.throws(()=>model.replace([row(-3)]),{code:'outside'})
  assert.throws(()=>model.replace([row(4,'a\nb')]),{code:'badTitle'})
  assert.throws(()=>model.replace([row(3,' ')]),{code:'badTitle'})
  assert.deepEqual(model.rows,[row(1)])
  model.redo()
  assert.deepEqual(model.rows,[row(1),row(31)])
  model.undo()
  model.replace([row(9)])
  model.redo()
  assert.deepEqual(model.rows,[row(9)])
  for (let i=0;i<65;i++) model.replace([row(i)])
  assert.equal(model.previous.length,50)
})

test('maximum list, long titles, duration and export sizes are bounded',()=>{
  assert.throws(()=>validate([],DAY+1),{code:'badDuration'})
  const rows=Array.from({length:500},(_,i)=>row(i,'昨'.repeat(160)))
  assert.throws(()=>validate([...rows,row(501)],DAY),{code:'tooMany'})
  assert.throws(()=>validate([row(0,'昨'.repeat(161))],DAY),{code:'badTitle'})
  for (const type of ['json','vtt','txt']) {
    const text = serialize(type,rows,DAY)
    assert.ok(Buffer.byteLength(text)<2097152)
    assert.deepEqual(parse(text,DAY).chapters,rows)
  }
})

test('pasted running orders accept bullets, brackets, separators and trailing times',()=>{
  const notes = '\uFEFF- [00:00] Opening theme\r\n• A call from the pier — 00:09\r\n\r\n00:15.250 – Harbor lights\r\n节目鸣谢（00:27）\r\n'
  const review = reviewNotes(notes,36000)
  const rows = [row(0,'Opening theme'), row(9000,'A call from the pier'), row(15250,'Harbor lights'), row(27000,'节目鸣谢')]
  assert.deepEqual(review.chapters,rows)
  assert.deepEqual(review.entries.map(e=>e.line),[1,2,4,5])
  assert.equal(review.blank,1)
  for (const {start,end,line} of review.entries) {
    assert.equal(notes.replaceAll('\r\n','\n').slice(start,end),notes.split('\r\n')[line-1])
  }
  for (const format of ['txt','vtt','json']) {
    assert.deepEqual(parse(serialize(format,rows,36000),36000).chapters,rows)
  }
  assert.deepEqual(reviewNotes('1. (00:01) Opening\n【01:09】访谈\n• 1:01:25.01 | End',DAY).chapters,
    [row(1000,'Opening'),row(69000,'访谈'),row(3685010,'End')])
})

test('all invalid lines are reported in source order without editing or sorting',()=>{
  const raw = '00:03 Opening\n\n0:03.0 Same\n00:01 Earlier\n00:36 End\n00:60 Invalid\nNo time\n00:12 to 0:14\n00:19'
  const {entries,chapters,errors,nonblank,blank}=reviewNotes(raw,36000)
  assert.equal(chapters,null)
  assert.deepEqual([errors,nonblank,blank],[7,8,1])
  assert.deepEqual(entries.map(e=>[e.line,...e.issues.map(i=>i.code)]), [
    [1],[3,'repeatTime'],[4,'backward'],[5,'outside'],[6,'badTime'],[7,'badLine'],[8,'ambiguous'],[9,'badTitle']
  ])
  assert.equal(entries[1].issues[0].ref,1)
  assert.equal(entries[2].issues[0].ref,3)
  for (const s of ['00:25:999 Title','00:25.9999 Title','-00:20 impossible','0:04 a 0:05 b','[0:03) no','0:03:9 title','0:05 '+ 'a'.repeat(161),'00:00\t\t','  ','']) {
    assert.equal(reviewNotes(s,36000).chapters,null,s)
  }
  const original=[row(10000,'Title ends at 00:20'),row(11000,'- Starting dash')]
  assert.deepEqual(parse(serialize('txt',original,36000),36000).chapters,original)
})

test('paste limits count UTF-8 bytes and nonempty lines, with no partial import',()=>{
  const source = Array.from({length:500},(_,i)=>clock(i)+' 🎧').join('\n\n')
  assert.equal(reviewNotes(source,1000).chapters.length,500)
  const limit = reviewNotes(source+'\n00:00.501 more\n00:00.502 last',1000)
  assert.equal(limit.chapters,null)
  assert.equal(limit.errors,2)
  assert.equal(limit.entries.at(-1).line,1000)
  assert.equal(limit.entries.at(-1).issues[0].code,'tooMany')
  assert.throws(()=>reviewNotes('音'.repeat(700000),1000),{code:'badFile'})
  assert.equal(reviewNotes('00:00 '+'a'.repeat(4096),1000).entries[0].issues[0].code,'longLine')
})
