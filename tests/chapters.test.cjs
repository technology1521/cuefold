'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { parseClock, clock, parse, serialize, Editor, validate, DAY } = require('../chapters.js')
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
