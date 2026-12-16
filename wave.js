/* Playback always uses a local media URL. Analysis is optional and bounded. */
(function (root) {
  'use strict'
  const MiB = 1048576, BLOCK = MiB, SHORT = 600000, MAX_SHORT = 24 * MiB
  const bins = ms => new Float32Array(Math.min(65536, Math.max(2048, Math.ceil(ms/16))))
  const check = signal => { if (signal?.aborted) throw new Error('Stopped') }
  function merge(peaks, data, channelCount, offset, total, stride = 1) {
    const step = Math.max(1, stride) * channelCount
    for (let i=0; i<data.length; i+=step) {
      let peak = 0
      for (let k=0; k<channelCount; ++k) peak = Math.max(peak, Math.abs(data[i+k]))
      const at = Math.floor((offset + i / channelCount) * peaks.length / total)
      if (peak > peaks[at]) peaks[at] = peak
    }
  }
  function pcmHeader(buf, size) {
    const v = new DataView(buf)
    if (buf.byteLength < 44 || v.getUint32(0) !== 0x52494646 || v.getUint32(8) !== 0x57415645) return null
    let channels, rate
    for (let i=12; i+8 <= buf.byteLength;) {
      const tag = v.getUint32(i), bytes = v.getUint32(i+4,true)
      i += 8
      if (tag === 0x666d7420) {
        if (bytes < 16 || i+16 > buf.byteLength || v.getUint16(i,true) !== 1 || v.getUint16(i+14,true) !== 16) return null
        channels = v.getUint16(i+2,true)
        rate = v.getUint32(i+4,true)
        if (channels < 1 || channels > 8 || !rate) return null
      }
      if (tag === 0x64617461 && channels && bytes && i+bytes <= size && !(bytes%(channels*2))) {
        return { channels, rate, start:i, frames:bytes/(channels*2) }
      }
      i += bytes + (bytes%2)
    }
    return null
  }
  async function pcm(file, desc, durationMs, signal, progress) {
    const { channels, start, frames } = desc
    const peaks = bins(durationMs)
    const bytes = channels*2
    const step = Math.floor(BLOCK / bytes)
    for (let n=0; n<frames; n+=step) {
      check(signal)
      const next = Math.min(n+step,frames)
      const slice = await file.slice(start+n*bytes,start+next*bytes).arrayBuffer()
      if (slice.byteLength !== (next-n)*bytes) throw new Error('Short read')
      merge(peaks, new Int16Array(slice), channels, n, frames, Math.max(1, Math.floor(frames/24000000)))
      progress(next/frames)
    }
    return peaks
  }
  function decodedPeaks(audio, durationMs) {
    const peaks = bins(durationMs)
    for (let k=0; k<audio.numberOfChannels; ++k) merge(peaks, audio.getChannelData(k),1,0,audio.length)
    return peaks
  }
  // Read actual Layer III frame sizes. Byte positions alone do not track time in VBR files.
  function mp3Frame(b, i) {
    if (i+4 > b.length || b[i] !== 255 || (b[i+1]&230) !== 226) return null
    const ver = (b[i+1]>>3)&3, br = b[i+2]>>4, sr = (b[i+2]>>2)&3
    if (ver===1 || !br || br===15 || sr===3) return null
    const v1 = ver===3, rate = [44100,48000,32000][sr] / (v1 ? 1 : ver===2 ? 2 : 4)
    const kb = (v1 ? [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320] :
      [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160])[br]
    const samples = v1 ? 1152 : 576
    const bytes = Math.floor(samples*125*kb/rate) + ((b[i+2]>>1)&1)
    return { bytes, seconds:samples/rate, rate }
  }
  function mp3Start(head) {
    if (head.length >= 10 && head[0]===73 && head[1]===68 && head[2]===51) {
      if (head.slice(6,10).some(x => x>=128)) return null
      return 10 + head.slice(6,10).reduce((a,b) => a*128+b,0) + (head[5]&16 ? 10 : 0)
    }
    return 0
  }
  async function mp3(file, durationMs, head, signal, progress) {
    let offset = mp3Start(head), elapsed = 0, hz
    if (offset === null || offset >= file.size) return null
    const peaks = bins(durationMs), ctx = new OfflineAudioContext(1,1,8000)
    while (offset < file.size) {
      check(signal)
      const bytes = new Uint8Array(await file.slice(offset,offset+256*1024).arrayBuffer())
      let p=0, span=0
      while (p<bytes.length) {
        const f = mp3Frame(bytes,p)
        if (!f || p+f.bytes>bytes.length) break
        if (hz && hz !== f.rate) return null
        hz = f.rate
        p += f.bytes
        span += f.seconds
        if (span>=20) break
      }
      if (!p) {
        if (file.size-offset>8192) return null
        break
      }
      const audio = await ctx.decodeAudioData(bytes.slice(0,p).buffer)
      if (Math.abs(audio.duration - span) > 0.4) return null
      for (let k=0; k<audio.numberOfChannels; k++) {
        const data = audio.getChannelData(k)
        // Each independently decoded piece may have a small delay at its boundaries.
        const scale = peaks.length * 1000 / durationMs
        for (let i=0; i<data.length; i++) {
          const j = Math.floor((elapsed + i*span/data.length)*scale)
          if (Math.abs(data[i]) > peaks[j]) peaks[j] = Math.abs(data[i])
        }
      }
      elapsed += span
      offset += p
      progress(offset/file.size)
    }
    return Math.abs(elapsed - durationMs/1000) <= 0.5 ? peaks : null
  }
  async function analyze(file, durationMs, signal, progress=()=>{}) {
    const head = await file.slice(0,65536).arrayBuffer()
    check(signal)
    const desc = pcmHeader(head, file.size)
    if (desc && Math.abs(desc.frames/desc.rate*1000-durationMs)<100) {
      return pcm(file, desc, durationMs, signal, progress)
    }
    if (durationMs <= SHORT && file.size <= MAX_SHORT) {
      const ctx = new OfflineAudioContext(1,1,8000)
      const data = await file.arrayBuffer()
      check(signal)
      return decodedPeaks(await ctx.decodeAudioData(data), durationMs)
    }
    if ((file.type==='audio/mpeg' || /\.mp3$/i.test(file.name || '')) &&
        file.size <= 384*MiB && durationMs<=14400000) {
      return mp3(file,durationMs,new Uint8Array(head),signal,progress)
    }
    return null
  }
  const api = { analyze, pcmHeader, mp3Frame, mp3Start }
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.CueWave = api
})(globalThis)
