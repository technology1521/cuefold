(function () {
  'use strict'
  const $ = id => document.getElementById(id)
  const all = css => Array.from(document.querySelectorAll(css))
  const { Editor, parse, reviewNotes, clock, serialize, parseClock, ChapterError, MAX_FILE, DAY } = CueChapters
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
  const index = n => String(n + 1).padStart(2, '0')
  let zh = location.hash === '#zh' || (location.hash !== '#en' && navigator.language.startsWith('zh'))
  const t = key => CueWords[key][zh ? 1 : 0]
  let editor, media, audioURL, analysis, peaks, demoBlob
  let position = 0, duration = 0, zoom = 1, left = 0, maximum = 1
  let dirty = false, pending = false, dragging = false, selected = -1
  let format = 'txt', generation = 0, frame = 0, lastTime = 0, keyboardFocus = false
  let analysisKey = '', percent = '', messageKey = '', messageDetail = ''
  const span = () => Math.ceil(duration / zoom)
  const zoomLimit = () => Math.min(2048, Math.max(1, 2**Math.floor(Math.log2(duration/1200))))
  const label = (node, text) => {
    node.setAttribute('aria-label',text)
    node.title = text
  }
  function notice(key = '',detail = '',error = true) {
    messageKey = key
    messageDetail = detail
    $('status').hidden = !key
    $('status').classList.toggle('error',error)
    $('message').textContent = key ? t(key) + (detail ? ' · ' + detail : '') : ''
  }
  function fail(e) {
    if (e instanceof ChapterError) notice(e.code,e.at)
    else notice('badFile')
  }
  function progress(key = '', amount = '') {
    analysisKey = key
    percent = amount
    $('analysis').hidden = !key
    $('analysis').textContent = key ? t(key) + ' ' + amount : ''
  }
  function playButton() {
    const active = media && !media.paused
    const key = active ? 'pause' : 'play'
    $('play').querySelector('use').setAttribute('href','#i-'+key)
    label($('play'), t(key))
    $('play').setAttribute('aria-pressed', String(Boolean(active)))
  }
  function localize() {
    document.documentElement.lang = zh ? 'zh-CN' : 'en'
    document.title = 'Cuefold · ' + t('tagline')
    for (const el of all('[data-t]')) el.textContent = t(el.dataset.t)
    for (const el of all('[data-label]')) label(el,t(el.dataset.label))
    $('language').textContent = zh ? 'English' : '中文'
    $('import').title = t('import') + ' · TXT / VTT / JSON'
    notice(messageKey,messageDetail,$('status').classList.contains('error'))
    progress(analysisKey,percent)
    playButton()
    if (editor) render()
  }
  function report() {
    return serialize(format,editor.rows,duration,position)
  }
  function preview() {
    if (!editor) return
    const empty = !editor.rows.length && format !== 'json'
    $('preview').textContent = empty ? t('empty') : report()
    $('formatHelp').textContent = t({txt:'helpTxt',vtt:'helpVtt',json:'helpJson'}[format])
    $('save').disabled = empty
    $('save').querySelector('span').textContent = t('save') + ' .' + format
    for (const b of all('[data-format]')) b.setAttribute('aria-pressed', String(b.dataset.format===format))
  }
  function download() {
    if (!editor) return
    try {
      position = now()
      const type = {txt:'text/plain',vtt:'text/vtt',json:'application/json'}[format]
      const blob = new Blob([report()],{type:type+';charset=utf-8'})
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = 'cuefold.' + format
      document.body.append(a)
      a.click()
      a.remove()
      setTimeout(()=>URL.revokeObjectURL(a.href),30000)
      if (format==='json') dirty = false
    } catch { notice('failedSave') }
  }
  const canvas = $('chart')
  const ctx = canvas.getContext('2d')
  function draw() {
    if (!editor) return
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return
    const ratio = Math.min(3,window.devicePixelRatio || 1)
    const px = Math.round(w*ratio), py = Math.round(h*ratio)
    if (canvas.width!==px || canvas.height!==py) {
      canvas.width = px
      canvas.height = py
    }
    ctx.setTransform(px/w,0,0,py/h,0,0)
    ctx.clearRect(0,0,w,h)
    const seconds = span(), right = Math.min(duration,left+seconds)
    const xAt = val => (val-left)*w/(right-left)
    const head = xAt(position), center = Math.round((h-2)*0.5)
    const axis = h-18
    ctx.textBaseline = 'middle'
    ctx.font = '12px Consolas, monospace'
    const fine = seconds < 8000
    const gap = seconds > 3600000 || fine ? 89 : 63
    const step = [100,200,250,500,1000,2000,3000,5000,10000,15000,30000,60000,120000,300000,600000,900000,1800000,3600000,7200000,14400000,28800000]
      .find(val => val*w/seconds >= gap) || 86400000
    let endLabel = -1
    for (let i=Math.ceil(left/step)*step; i<=right; i+=step) {
      const x = xAt(i)
      ctx.fillStyle = '#335651'
      ctx.fillRect(Math.floor(x),21,1,axis-22)
      ctx.fillStyle = '#bed0c8'
      const str = clock(i,false,fine)
      const len = ctx.measureText(str).width
      const tx = clamp(x-len/2, 0, w-len)
      if (tx < endLabel) continue
      ctx.fillText(str,tx,h-6)
      endLabel = tx+8
    }
    ctx.fillStyle = '#6b9487'
    ctx.fillRect(0,center,w,1)
    if (peaks) {
      const spacing = w > 650 ? 4 : 3
      for (let x=0;x<w;x+=spacing) {
        const lo = Math.floor((left+(right-left)*x/w)*peaks.length/duration)
        const hi = Math.min(peaks.length, Math.ceil((left+(right-left)*(x+spacing)/w)*peaks.length/duration))
        let amp = 0
        for (let i=lo;i<hi;i++) amp=Math.max(amp,peaks[i])
        const height = Math.max(1,Math.round(Math.pow(amp/maximum,0.82)*(center-22)))
        ctx.fillStyle = x<head ? '#ffa16a' : '#89c4b0'
        ctx.fillRect(x,center-height,spacing-1,2*height)
      }
    }
    let prior = -60
    ctx.font = 'bold 11px Consolas, monospace'
    for (const [i,c] of editor.rows.entries()) {
      if (c.startMs < left || c.startMs >= right) continue
      const x = Math.round(xAt(c.startMs))
      ctx.fillStyle = '#cfe0cb78'
      ctx.fillRect(x,16,1,axis-16)
      const at = Math.min(w-28,x)
      if (at < prior+31) continue
      prior = at
      ctx.fillStyle = i===selected ? '#ff9b63' : '#d5e5d5'
      ctx.beginPath()
      ctx.roundRect(at,0,27,16,[3,3,3,0])
      ctx.fill()
      ctx.fillStyle = '#1e433e'
      const str = index(i)
      ctx.fillText(str, at+(27-ctx.measureText(str).width)/2,8.5)
    }
    const x = clamp(Math.round(head),1,w-1)
    ctx.fillStyle = '#fff7df'
    ctx.fillRect(x-1,11,2,axis-9)
    ctx.beginPath(); ctx.moveTo(x-5,6); ctx.lineTo(x+5,6); ctx.lineTo(x,14); ctx.fill()
  }
  function active(i) {
    if (selected === i) return
    $('rows').children[selected]?.classList.remove('current')
    selected = i
    $('rows').children[selected]?.classList.add('current')
  }
  function tick(force = false) {
    if (!editor) return
    if (!dragging && (position < left || position > left+span() || force)) {
      left = clamp(position-Math.floor(span()/2),0,Math.max(0,duration-span()))
    }
    active(editor.rows.findLastIndex(c=>c.startMs<=position))
    $('time').textContent = clock(position,false,true)
    const seek = $('seek')
    seek.min = left
    seek.max = Math.min(duration,left+span())
    seek.value = position
    seek.setAttribute('aria-valuetext',clock(position,false,true))
    $('less').disabled = zoom <= 1
    $('more').disabled = zoom>=zoomLimit()
    $('scale').textContent = zoom+'×'
    $('scale').classList.toggle('wide',zoom>=128)
    draw()
  }
  function seekTo(ms, center = false) {
    if (!media || !editor) return
    position = clamp(Math.round(ms),0,duration)
    media.currentTime = position / 1000
    tick(center)
    if (format==='json') preview()
  }
  function now() {
    return media && !media.paused ? clamp(Math.round(media.currentTime*1000),0,duration) : position
  }
  function monitor(timestamp) {
    if (!media || media.paused) return
    if (timestamp-lastTime >= 33 && !dragging) {
      lastTime = timestamp
      position = now()
      tick()
      if (format==='json') {
        const box = $('preview')
        box.textContent = box.textContent.replace(/"positionMs": \d+/, '"positionMs": '+position)
      }
    }
    frame = requestAnimationFrame(monitor)
  }
  function pauseSync() {
    cancelAnimationFrame(frame)
    position = clamp(Math.round(media.currentTime*1000),0,duration)
    if (media.ended) position = duration
    tick()
    playButton()
    if (format==='json') preview()
  }
  async function play() {
    if (!media || pending) return notice('wait')
    if (!media.paused) { media.pause(); return }
    if (position>=duration) seekTo(0)
    const track = media
    try { await track.play() }
    catch (error) { if (track===media && error.name!=='AbortError') notice('failed') }
  }
  function clearMedia() {
    analysis?.abort()
    cancelAnimationFrame(frame)
    if (!media) return
    media.onplay = media.onpause = media.onended = media.onerror = null
    media.pause()
    media.removeAttribute('src')
    media.load()
    URL.revokeObjectURL(audioURL)
  }
  async function waveform(file,signal) {
    progress('building')
    let result
    try {
      result = await CueWave.analyze(file,duration,signal,p=>{
        if (!signal.aborted && !pending) progress('building', Math.floor(p*100)+'%')
      })
    } catch { result=null }
    if (signal.aborted) return
    peaks = result
    maximum = peaks ? peaks.reduce((v,p)=>Math.max(v,p),0) || 1 : 1
    if (!pending) progress(peaks ? '' : 'noWave')
    draw()
  }
  function setTrack(file, track, url, demo) {
    const ms = Math.round(track.duration*1000)
    const model = new Editor(ms,demo ? CueSound.chapters : [])
    clearMedia()
    media = track
    audioURL = url
    duration = ms
    editor = model
    dirty = dragging = false
    peaks = null
    zoom = 1
    selected = -1
    position = demo ? 14250 : 0
    $('track').textContent = demo ? 'Low Tide Radio' : file.name
    $('track').title = $('track').textContent
    $('track').classList.toggle('file',!demo)
    $('badge').hidden = !demo
    $('codec').textContent = demo ? 'WAV' : ''
    $('duration').textContent = clock(ms)
    $('seekTime').hidden = true
    $('time').hidden = false
    $('speed').textContent = '1×'
    media.onplay = () => {
      playButton()
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(monitor)
    }
    media.onpause = media.onended = pauseSync
    media.onerror = () => notice('failed')
    $('rows').replaceChildren()
    render()
    seekTo(position,true)
    analysis = new AbortController()
    waveform(file,analysis.signal)
  }
  async function openAudio(input) {
    if (pending) return notice('wait')
    if (input && (!input.size || input.size > 1073741824)) return notice('tooBig')
    const demo = !input
    let file = input
    if (demo) {
      demoBlob ||= new Blob([CueSound.score()],{type:'audio/wav'})
      file = demoBlob
    }
    pending = true
    const id = ++generation
    media?.pause()
    notice()
    progress('reading')
    const track = new Audio()
    const url = URL.createObjectURL(file)
    let timer
    try {
      await new Promise((resolve,reject) => {
        timer = setTimeout(reject,20000)
        track.onloadedmetadata = resolve
        track.onerror = reject
        track.preload = 'auto'
        track.src = url
      })
      track.onloadedmetadata = track.onerror = null
      if (!Number.isFinite(track.duration) || track.duration<=0 || track.duration*1000>DAY) throw new ChapterError('badDuration')
      if (id !== generation || (dirty && !confirm(t('discard')))) return
      setTrack(file,track,url,demo)
    } catch (e) {
      notice(e instanceof ChapterError ? e.code : 'failed')
    } finally {
      pending = false
      clearTimeout(timer)
      if (track !== media) {
        track.onerror = track.onloadedmetadata = null
        track.removeAttribute('src')
        track.load()
        URL.revokeObjectURL(url)
        progress(media && !peaks ? 'noWave' : '')
      }
    }
  }
  function rowNode() {
    const row = document.createElement('div')
    row.className = 'row'
    row.innerHTML = '<button class="jump"></button><input type="text" class="stamp" spellcheck="false"><input type="text" class="name"><button class="remove"><svg><use href="#i-trash"/></svg></button>'
    const [jump,stamp,name,remove] = row.children
    const key = () => +row.dataset.at
    jump.onclick = () => seekTo(key(),true)
    remove.onclick = () => update(editor.rows.filter(c=>c.startMs!==key()))
    for (const box of [stamp,name]) {
      box.onfocus = () => box.select()
      box.onkeydown = e => {
        if (e.isComposing) return
        if (e.key==='Enter') { e.preventDefault(); box.blur() }
        if (e.key==='Escape') { e.preventDefault(); box.value = box.defaultValue; box.blur() }
      }
      box.onchange = () => {
        const old = key()
        try {
          const startMs = parseClock(stamp.value)
          const rows = editor.rows.map(c=>c.startMs===old ? {startMs,title:name.value} : c)
          if (update(rows) && startMs!==old) {
            if (media.paused) seekTo(startMs)
            reveal(startMs)
          }
        } catch (error) {
          box.value = box.defaultValue
          fail(error)
        }
      }
    }
    return row
  }
  function render() {
    const list = $('rows')
    const existing = new Map(Array.from(list.children,n=>[Number(n.dataset.at),n]))
    const needed = new Set(editor.rows.map(c=>c.startMs))
    for (const [id,node] of existing) if (!needed.has(id)) node.remove()
    selected = -1
    editor.rows.forEach((c,i) => {
      const row = existing.get(c.startMs) || rowNode()
      row.dataset.at = c.startMs
      row.classList.remove('current')
      const [jump,stamp,name,remove] = row.children
      jump.textContent = index(i)
      label(jump,t('jump')+' '+index(i))
      stamp.defaultValue = stamp.value = clock(c.startMs,false,true)
      name.defaultValue = name.value = c.title
      label(stamp,t('start')+' '+index(i))
      label(name,t('title')+' '+index(i))
      label(remove,t('remove')+' '+index(i))
      if (row!==list.children[i]) list.insertBefore(row,list.children[i] || null)
    })
    $('count').textContent = editor.rows.length
    $('empty').hidden = !!editor.rows.length
    $('undo').disabled = !editor.previous.length
    $('redo').disabled = !editor.next.length
    preview()
    tick()
  }
  function reveal(at) {
    const item = $('rows').querySelector('[data-at="'+at+'"]')
    if (!item) return
    const list = $('rows').getBoundingClientRect(), rect = item.getBoundingClientRect()
    if (rect.bottom>list.bottom) $('rows').scrollTop += rect.bottom-list.bottom
    if (rect.top<list.top) $('rows').scrollTop -= list.top-rect.top
  }
  function update(rows) {
    let success = false
    try {
      const before = editor.rows
      editor.replace(rows)
      if (before!==editor.rows) dirty = true
      success = true
      notice()
    } catch (error) { fail(error) }
    render()
    return success
  }
  function add(at) {
    if (!editor || pending) return notice('wait')
    let n = editor.rows.length+1
    const used = new Set(editor.rows.map(c=>c.title))
    while (used.has(t('newChapter')+' '+n)) n++
    const chapter = { startMs:at, title:t('newChapter')+' '+n }
    if (update([...editor.rows,chapter])) reveal(at)
  }
  function historyStep(dir) {
    if (!editor || pending) return
    const before = editor.rows
    editor[dir]()
    if (editor.rows!==before) dirty = true
    notice()
    render()
  }
  const review = $('review'), notes = $('notes'), list = $('checklist')
  let draft = null
  const message = (key, values) => t(key).replace(/\{(\w+)\}/g,(_,key)=>values[key])
  function selectLine(item) {
    notes.focus()
    notes.setSelectionRange(item.start,item.end)
  }
  function drawReview(items,summary,errors) {
    const fragment = document.createDocumentFragment()
    let firstIssue
    for (const item of items) {
      const row = document.createElement(draft.file ? 'div' : 'button')
      row.className = 'review-row'
      const number = document.createElement('span'), content = document.createElement('span')
      number.textContent = draft.file ? index(fragment.childElementCount) : message('line',{n:item.line})
      if (!draft.file) row.onclick = () => selectLine(item)
      if (item.startMs!==undefined) {
        const time = document.createElement('b')
        time.textContent = clock(item.startMs)
        content.append(time,document.createTextNode(item.title))
      } else {
        content.textContent = draft.source.slice(item.start,Math.min(item.start+180,item.end))
        if (item.end-item.start>180) content.append('…')
      }
      if (item.issues?.length) {
        firstIssue ||= item
        row.classList.add('problem')
        for (const issue of item.issues) {
          const detail = document.createElement('small')
          detail.textContent = message(issue.code,{n:issue.ref})
          content.append(detail)
        }
      }
      row.append(number,content)
      fragment.append(row)
    }
    list.replaceChildren(fragment)
    list.hidden = !items.length
    $('summary').textContent = summary
    $('summary').classList.toggle('problem',!!errors)
    $('fix').hidden = !firstIssue
    $('fix').onclick = firstIssue ? () => {
      list.querySelector('.problem').scrollIntoView({block:'nearest'})
      selectLine(firstIssue)
    } : null
    $('replace').disabled = !draft.chapters
    $('change').textContent = message('change',{from:draft.before.length,to:draft.chapters?.length ?? '–'})
  }
  function readNotes() {
    draft.source = notes.value
    $('sample').disabled = !!draft.source
    draft.chapters = null
    try {
      const data = reviewNotes(draft.source,duration)
      draft.chapters = data.chapters
      drawReview(data.entries,message('counts',{n:data.nonblank-data.errors,e:data.errors,b:data.blank}), data.errors)
    } catch (error) {
      if (!(error instanceof ChapterError)) throw error
      drawReview([],t(error.code==='badFile' ? 'pasteSize' : error.code),true)
    }
  }
  function showReview(file,data) {
    if (!editor || pending || review.open) return notice('wait')
    ++generation
    media.pause()
    notice()
    draft = {file,before:editor.rows,track:editor,...data}
    $('trackLength').textContent = clock(duration)
    $('reviewTitle').textContent = t(file ? 'fileTitle' : 'pasteTitle')
    $('draft').hidden = !!file
    if (file) {
      const details = [file.name]
      if (data.positionMs!==null) details.push(message('restore',{time:clock(data.positionMs)}))
      if (data.gaps) details.push(t('fileGap'))
      $('reviewInfo').textContent = details.join(' · ')
      drawReview(data.chapters,message('fileCount',{n:data.chapters.length}))
    } else {
      $('reviewInfo').textContent = t('instructions')
      notes.value = ''
      notes.placeholder = t('pasteSample')
      readNotes()
    }
    review.showModal()
    list.scrollTop = review.scrollTop = 0
    if (!file) notes.focus()
    else $('cancel').focus()
  }
  function closeReview() {
    review.close()
    notes.value = ''
    list.replaceChildren()
    $('reviewInfo').textContent = ''
    $('fix').onclick = null
    draft = null
  }
  $('paste').onclick = () => showReview()
  $('sample').onclick = () => {
    if (notes.value) return
    notes.value = t('pasteSample')
    readNotes()
    notes.focus()
  }
  notes.oninput = readNotes
  review.oncancel = e => { e.preventDefault(); closeReview() }
  $('cancel').onclick = closeReview
  $('replace').onclick = () => {
    if (!draft.file && draft.source!==notes.value) return readNotes()
    if (!draft.chapters) return
    const {before,track,chapters,positionMs,gaps} = draft
    closeReview()
    if (pending || editor!==track || editor.rows!==before) return notice('stale')
    if (!update(chapters)) return
    if (positionMs!=null) seekTo(positionMs,true)
    notice(gaps ? 'gap' : editor.rows===before ? 'unchanged' : 'importOk','',false)
  }
  async function loadFile(file) {
    if (!editor || pending) return notice('wait')
    if (!file || file.size>MAX_FILE) return notice('badFile')
    const id = ++generation
    try {
      const raw = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
      if (id!==generation) return
      showReview(file,parse(raw,duration))
    } catch (error) { if (id===generation) fail(error) }
  }
  $('file').onchange = e => { if (e.target.files.length) openAudio(e.target.files[0]) }
  $('chapterFile').onchange = e => { if (e.target.files.length) loadFile(e.target.files[0]) }
  $('open').onclick = () => { $('file').value = ''; $('file').click() }
  $('import').onclick = () => { $('chapterFile').value = ''; $('chapterFile').click() }
  $('language').onclick = () => { zh=!zh; localize() }
  $('close').onclick = () => notice()
  $('example').onclick = () => openAudio()
  $('play').onclick = play
  $('time').onclick = () => {
    if (!editor || pending) return notice('wait')
    media.pause()
    $('time').hidden = true
    const field = $('seekTime')
    field.hidden = false
    field.value = clock(position,false,true)
    field.focus()
    field.select()
  }
  $('seekTime').onkeydown = e => {
    if (e.isComposing || !['Escape','Enter'].includes(e.key)) return
    e.preventDefault()
    if (e.key==='Escape') $('seekTime').value = ''
    $('seekTime').blur()
  }
  $('seekTime').onblur = () => {
    const value = $('seekTime').value.trim()
    $('seekTime').hidden = true
    $('time').hidden = false
    if (!value) return
    try {
      const target = parseClock(value)
      if (target>duration) throw new ChapterError('outside')
      notice()
      seekTo(target,true)
    } catch (error) { fail(error) }
  }
  $('mark').onclick = () => add(now())
  $('zero').onclick = () => add(0)
  $('back').onclick = () => seekTo(now()-5000)
  $('forward').onclick = () => seekTo(now()+5000)
  $('speed').onclick = () => {
    if (!media) return
    const rates = [1,1.25,1.5,2,0.75]
    const rate = rates[(rates.indexOf(media.playbackRate)+1)%rates.length]
    media.playbackRate = rate
    $('speed').textContent = rate + '×'
  }
  $('more').onclick = () => { zoom = Math.min(zoomLimit(),zoom*2); tick(true) }
  $('less').onclick = () => { zoom = Math.max(1,zoom/2); tick(true) }
  $('scale').onclick = () => { zoom = 1; tick(true) }
  $('undo').onclick = () => historyStep('undo')
  $('redo').onclick = () => historyStep('redo')
  for (const b of all('[data-format]')) b.onclick = () => {
    format = b.dataset.format
    $('preview').scrollTop = 0
    preview()
  }
  $('save').onclick = download
  $('seek').oninput = e => seekTo(e.target.valueAsNumber)
  $('seek').onpointerdown = () => { dragging = true }
  for (const event of ['pointerup','pointercancel','blur']) window.addEventListener(event,()=>{ dragging = false })
  $('seek').onpointermove = e => {
    if (!editor || e.pointerType==='touch') return
    const rect = $('chart').getBoundingClientRect()
    const x = clamp(e.clientX-rect.left,0,rect.width)
    $('hover').textContent = clock(Math.round(left+x*span()/rect.width),false,true)
    $('hover').style.left = clamp(x,58,rect.width-58)+'px'
    $('hover').hidden = false
  }
  $('seek').onpointerleave = () => { $('hover').hidden = true }
  window.addEventListener('pointerdown',()=>{ keyboardFocus=false })
  window.addEventListener('keydown',e => {
    if (e.key==='Tab') keyboardFocus=true
    if (review.open || !editor || e.isComposing || e.altKey || e.target.matches('input[type=text], textarea, [contenteditable]')) return
    const key = e.key.toLowerCase()
    if (e.metaKey || e.ctrlKey) {
      if (key!=='z' && key!=='y') return
      e.preventDefault()
      historyStep(e.shiftKey || key==='y' ? 'redo' : 'undo')
    } else if (key==='m') {
      e.preventDefault()
      if (!e.repeat) add(now())
    } else if (key===' ') {
      if ((keyboardFocus && e.target.matches('button')) || e.target.matches('a, #preview')) return
      e.preventDefault()
      if (!e.repeat) play()
    } else if (key==='arrowleft' || key==='arrowright') {
      e.preventDefault()
      seekTo(now() + (key==='arrowleft' ? -1 : 1)*(e.shiftKey ? 100 : 5000))
    }
  })
  for (const event of ['dragover','drop']) window.addEventListener(event,e=>{
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    if (review.open) return
    if (event==='dragover') { document.body.classList.add('drop'); return }
    document.body.classList.remove('drop')
    if (e.dataTransfer.files.length!==1) return notice('one')
    const file = e.dataTransfer.files[0]
    if (/\.(txt|json|vtt)$/i.test(file.name)) loadFile(file)
    else openAudio(file)
  })
  window.addEventListener('dragleave',e=>{ if (!e.relatedTarget) document.body.classList.remove('drop') })
  new ResizeObserver(draw).observe(canvas)
  localize()
  openAudio()
})()
