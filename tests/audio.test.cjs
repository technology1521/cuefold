'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {score, durationMs} = require('../sound.js')
const {analyze, pcmHeader, mp3Frame, mp3Start} = require('../wave.js')
const audio = score()

test('the original demo is audible in all four quarters and stays below one quarter full scale',async()=>{
  assert.deepEqual(pcmHeader(audio.buffer,audio.length),{rate:16000,channels:1,start:44,frames:576000})
  const data = new Int16Array(audio.buffer,44)
  for (let i=0;i<4;i++) {
    const part = data.subarray(i*144000,(i+1)*144000)
    assert.ok(Math.sqrt(part.reduce((sum,n)=>sum+n*n,0)/part.length)>850)
    assert.ok(part.reduce((peak,n)=>Math.max(peak,Math.abs(n)),0)<8192)
  }
  const peaks = await analyze(new Blob([audio]),durationMs)
  assert.ok(Math.max(...peaks)>5500)
  assert.ok(peaks.length>2000)
})

test('a synthetic 30-minute WAV uses bounded slices and detects a peak at the correct end',async()=>{
  const frames = 8000 * 1800
  const header = new Uint8Array(audio.slice(0,44))
  const d = new DataView(header.buffer)
  d.setUint32(4,frames*2+36,true)
  d.setUint32(24,8000,true)
  d.setUint32(28,16000,true)
  d.setUint32(40,frames*2,true)
  const sizes = []
  const large = {
    size:frames*2+44,
    slice(from,to) {
      sizes.push(to-from)
      const data = new Uint8Array(to-from)
      if (!from) data.set(header)
      if (to===this.size) new DataView(data.buffer).setInt16(data.length-2,32000,true)
      return new Blob([data])
    }
  }
  const peaks = await analyze(large,1800000)
  assert.ok(sizes.length>20)
  assert.ok(Math.max(...sizes)<=1048576)
  assert.equal(peaks.length,65536)
  assert.equal(peaks.at(-1),32000)
  assert.equal(peaks[0],0)
  const stop = new AbortController()
  await assert.rejects(analyze(large,1800000,stop.signal,()=>stop.abort()),/Stopped/)
})

test('larger compressed sources fall back to the time ruler without a full read',async()=>{
  const sizes = []
  const other = {
    name:'recording.m4a', size:200000000,
    slice(start,end){ sizes.push(end-start); return new Blob([new Uint8Array(end-start)]) }
  }
  assert.equal(await analyze(other,7200000),null)
  assert.deepEqual(sizes,[65536])
  assert.equal(await analyze({...other,name:'extra.mp3'},14400001),null)
})

test('MP3 frame sizes follow sample rate, padding and variable bit rate',()=>{
  const bytes = (...raw)=>new Uint8Array(raw)
  const a = mp3Frame(bytes(255,251,144,0),0)
  const b = mp3Frame(bytes(255,251,146,0),0)
  const c = mp3Frame(bytes(255,251,160,0),0)
  assert.equal(a.bytes,417)
  assert.equal(b.bytes,418)
  assert.equal(c.bytes,522)
  assert.equal(c.seconds,a.seconds)
  assert.equal(mp3Frame(bytes(255,251,0,0),0),null)
  assert.equal(mp3Start(bytes(73,68,51,4,0,0,0,0,1,5)),143)
  assert.equal(mp3Start(bytes(73,68,51,4,0,0,128,0,1,5)),null)
})
