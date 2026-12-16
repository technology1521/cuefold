/* A 36 second original instrumental, synthesized locally at a conservative level. */
(function (root) {
  'use strict'
  const rate = 16000
  const durationMs = 36000
  const chapters = [
    { startMs:0, title:'Salt in the air' }, { startMs:9000, title:'A buoy answers' },
    { startMs:18000, title:'Turning tide' }, { startMs:27000, title:'The last ferry' }
  ]
  function score() {
    const n = rate * durationMs / 1000
    const samples = new Float32Array(n)
    const tau = Math.PI * 2
    function note(start, midi, length, gain, tone) {
      const hz = 440 * Math.pow(2, (midi-69)/12)
      const offset = Math.round(start * rate)
      const count = Math.min(n-offset, Math.round(rate * length))
      for (let i = 0; i < count; ++i) {
        const t = i/rate, p = tau * hz * t
        const fade = Math.min(1, t / (tone ? 0.022 : 0.24), (count-i)/(rate*0.19))
        const env = fade * Math.exp(-t*(tone ? 2.75 : 0.41))
        const wave = tone ? Math.sin(p) + 0.24*Math.sin(2.003*p) + 0.09*Math.sin(3.51*p) :
          0.6*Math.sin(p) + 0.4*Math.sin(p*1.006)
        samples[offset+i] += gain * env * wave
      }
    }
    const harmony = [
      [50,57,64,66],[45,52,59,61],[47,54,61,62],[43,50,57,59],
      [42,49,57,62],[40,47,54,59],[43,50,57,62],[50,57,62,66]
    ]
    const patterns = [[0,2,-1,1,-1,3,-1,-1],[1,3,2,-1,3,2,-1,0],[3,1,2,3,1,-1,0,2],[1,-1,0,-1,2,-1,1,-1]]
    for (const [bar,chord] of harmony.entries()) {
      const start = bar*4.5
      chord.forEach((pitch,i) => note(start+i*0.045, pitch-12, 4.6, i ? 0.042 : 0.082, false))
      patterns[bar >> 1].forEach((key,i) => {
        if (key < 0) return
        note(start+i*0.5625,chord[key]+12,1.7, i % 3 ? 0.102 : 0.147,true)
        if (bar >= 2 && bar < 6) note(start+i*0.5625+0.25,chord[key]+24,0.9,0.027,true)
      })
    }
    const bytes = new Uint8Array(44+n*2), v = new DataView(bytes.buffer)
    function tag(index, value) {
      for (let i=0; i<value.length; ++i) bytes[index+i]=value.charCodeAt(i)
    }
    tag(0,'RIFF'); tag(8,'WAVEfmt '); tag(36,'data')
    for (const [at,num] of [[4,bytes.length-8],[16,16],[24,rate],[28,rate*2],[40,2*n]]) v.setUint32(at,num,true)
    for (const [at,num] of [[20,1],[22,1],[32,2],[34,16]]) v.setUint16(at,num,true)
    for (let i=0; i<n; i++) v.setInt16(44+i*2, Math.round(samples[i]*32767), true)
    return bytes
  }
  const api = { score, durationMs, chapters }
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.CueSound = api
})(globalThis)
