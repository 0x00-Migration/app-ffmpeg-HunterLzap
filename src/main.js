import { registerAppActions } from './actions.js'

const MODE_META = {
  convert: { label: '格式转换', action: '开始转换', showTimeline: false },
  trim: { label: '视频剪切', action: '开始剪切', showTimeline: true },
  mp3: { label: '提取 MP3', action: '提取 MP3', showTimeline: true },
  compress: { label: '压缩缩放', action: '开始压缩', showTimeline: false },
  gif: { label: 'GIF 与截图', action: '生成 GIF', showTimeline: true },
  mute: { label: '去除音轨', action: '去除音轨', showTimeline: false },
}

const JOB_TAG_MAP = {
  transcode: '格式转换',
  trim: '视频剪切',
  extract_audio: '提取 MP3',
  compress: '压缩缩放',
  gif: 'GIF',
  snapshot: '截图',
  mute: '去除音轨',
}

const SVG_EYE =
  '<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>'
const SVG_DOWNLOAD =
  '<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>'
const SVG_TRASH =
  '<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>'

const state = {
  settings: {
    defaultFormat: 'mp4',
    defaultQuality: 'medium',
  },
  settingsInitialized: false,
  mediaFiles: [],
  jobs: [],
  selectedMediaId: '',
  loadedVideoKey: '',
  mode: 'convert',
  gifSubMode: 'gif',
  isPlaying: false,
  currentTime: 0,
  trimStart: 0,
  trimEnd: 18,
  activeJobId: '',
  activeCompareId: null,
  confirmAction: null,
  batch: {
    running: false,
    cancelled: false,
    currentJobId: '',
    items: [],
    selected: new Set(),
  },
}

let activeEventSource = null
let toastTimer = null
let activeHandle = null

const el = (id) => document.getElementById(id)
const fileInput = el('fileInput')
const mainStage = el('mainStage')
const realVideo = el('realVideo')
const compareAudio = el('compareAudio')
const compareImage = el('compareImage')
const waveformCanvas = el('waveformCanvas')
const waveCtx = waveformCanvas.getContext('2d')

function toUiQuality(q) {
  if (q === 'high') return 'high'
  if (q === 'low' || q === 'small') return 'small'
  return 'balanced'
}

function toApiQuality(q) {
  if (q === 'high') return 'high'
  if (q === 'small' || q === 'low') return 'low'
  if (q === 'copy') return 'copy'
  return 'medium'
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function formatTimecode(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  const cs = Math.floor((sec % 1) * 100)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

function parseTimecode(str) {
  const parts = String(str || '').trim().split(':')
  if (parts.length === 2) {
    return Math.max(0, (parseFloat(parts[0]) || 0) * 60 + (parseFloat(parts[1]) || 0))
  }
  const val = parseFloat(str)
  return Number.isFinite(val) ? Math.max(0, val) : 0
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function showToast(msg) {
  const toast = el('toast')
  el('toastText').textContent = msg
  toast.classList.add('is-visible')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toast.classList.remove('is-visible')
  }, 2400)
}

function getSelectedMedia() {
  return state.mediaFiles.find((m) => m.id === state.selectedMediaId) || null
}

function getMediaDuration(media) {
  if (!media) return 15
  if (Number.isFinite(media.duration) && media.duration > 0) return media.duration
  if (Number.isFinite(realVideo.duration) && realVideo.duration > 0) return realVideo.duration
  return 15
}

function drawTimelineTrack() {
  const parent = waveformCanvas.parentElement
  if (!parent) return
  const rect = parent.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const dpr = window.devicePixelRatio || 1
  waveformCanvas.width = Math.floor(rect.width * dpr)
  waveformCanvas.height = Math.floor(rect.height * dpr)
  waveCtx.setTransform(dpr, 0, 0, dpr, 0, 0)

  const w = rect.width
  const h = rect.height
  waveCtx.clearRect(0, 0, w, h)

  const media = getSelectedMedia()
  const seedBase = media ? (media.size % 97) / 40 + 1.1 : 1.2
  const count = Math.max(48, Math.floor(w / 5))
  const step = w / count
  for (let i = 0; i < count; i++) {
    const n = Math.abs(
      Math.sin(i * 0.35 * seedBase) * Math.cos(i * 0.14 + seedBase) + Math.sin(i * 0.7) * 0.3,
    )
    const bh = Math.max(4, Math.min(h - 14, n * (h * 0.65)))
    waveCtx.fillStyle = 'rgba(85, 107, 47, 0.35)'
    waveCtx.fillRect(i * step + 1, (h - bh) / 2, Math.max(1.5, step - 3), bh)
  }
}

function setPlayState(playing) {
  const media = getSelectedMedia()
  if (!media) return
  if (state.activeCompareId) {
    const job = state.jobs.find((j) => j.id === state.activeCompareId)
    if (job && !job.outputMime.startsWith('video/')) return
  }
  state.isPlaying = playing
  el('playIconSvg').classList.toggle('hidden', playing)
  el('pauseIconSvg').classList.toggle('hidden', !playing)
  el('btnCenterPlay').classList.toggle('is-hidden-play', playing)

  if (playing) {
    realVideo.muted = state.mode === 'mute' && !state.activeCompareId
    realVideo.play().catch(() => {
      state.isPlaying = false
      el('playIconSvg').classList.remove('hidden')
      el('pauseIconSvg').classList.add('hidden')
      el('btnCenterPlay').classList.remove('is-hidden-play')
    })
  } else {
    realVideo.pause()
  }
}

function stopPlayback() {
  state.isPlaying = false
  el('playIconSvg').classList.remove('hidden')
  el('pauseIconSvg').classList.add('hidden')
  el('btnCenterPlay').classList.remove('is-hidden-play')
  if (!realVideo.paused) realVideo.pause()
  if (!compareAudio.paused) compareAudio.pause()
}

function syncPlayheadUI() {
  const media = getSelectedMedia()
  const dur = getMediaDuration(media)
  const pct = dur > 0 ? Math.max(0, Math.min(100, (state.currentTime / dur) * 100)) : 0
  el('hudTimecode').textContent = formatTimecode(state.currentTime)
  el('seekBar').value = String(Math.round(pct * 10))
  el('playheadLine').style.left = `${pct}%`
}

function seekTo(sec) {
  const media = getSelectedMedia()
  if (!media) return
  const dur = getMediaDuration(media)
  state.currentTime = Math.max(0, Math.min(dur, sec))
  try {
    realVideo.currentTime = state.currentTime
  } catch {}
  syncPlayheadUI()
}

function restoreSourceVideoElement(media) {
  compareAudio.classList.add('hidden')
  compareAudio.removeAttribute('src')
  compareImage.classList.add('hidden')
  compareImage.removeAttribute('src')

  if (!media) {
    realVideo.classList.add('hidden')
    realVideo.removeAttribute('src')
    state.loadedVideoKey = ''
    return
  }

  const isAudioOnly = !media.videoCodec && Boolean(media.audioCodec)
  if (isAudioOnly) {
    realVideo.classList.add('hidden')
    el('btnCenterPlay').classList.add('hidden')
    compareAudio.classList.remove('hidden')
    compareAudio.src = `/api/files/media/${encodeURIComponent(media.id)}`
    state.loadedVideoKey = `${media.id}:${media.createdAt}`
    return
  }

  realVideo.classList.remove('hidden')
  el('btnCenterPlay').classList.remove('hidden')
  const key = `${media.id}:${media.createdAt}`
  const expectedPath = `/api/files/media/${encodeURIComponent(media.id)}`
  if (state.loadedVideoKey !== key || !realVideo.src.endsWith(expectedPath)) {
    realVideo.src = expectedPath
    realVideo.currentTime = 0
    state.loadedVideoKey = key
  }
}

function enterCompareMode(job) {
  if (!job || job.status !== 'done') return
  stopPlayback()
  state.activeCompareId = job.id
  const media = getSelectedMedia()
  const baseSize = media?.size || 0
  const deltaPct = baseSize > 0 ? Math.round(((job.outputSize - baseSize) / baseSize) * 100) : 0

  el('compareBanner').classList.remove('hidden')
  el('compareName').textContent = `${job.outputName} · ${formatBytes(job.outputSize)}`
  el('compareDelta').textContent =
    baseSize > 0 ? (deltaPct <= 0 ? `节省 ${Math.abs(deltaPct)}%` : `+${deltaPct}%`) : formatBytes(job.outputSize)

  const src = `/api/files/job/${encodeURIComponent(job.id)}?t=${job.updatedAt}`
  if (job.outputMime.startsWith('video/')) {
    compareAudio.classList.add('hidden')
    compareImage.classList.add('hidden')
    realVideo.classList.remove('hidden')
    el('btnCenterPlay').classList.remove('hidden')
    realVideo.src = src
    realVideo.currentTime = 0
    state.loadedVideoKey = `job:${job.id}:${job.updatedAt}`
  } else if (job.outputMime.startsWith('audio/')) {
    realVideo.classList.add('hidden')
    compareImage.classList.add('hidden')
    el('btnCenterPlay').classList.add('hidden')
    compareAudio.classList.remove('hidden')
    compareAudio.src = src
  } else {
    realVideo.classList.add('hidden')
    compareAudio.classList.add('hidden')
    el('btnCenterPlay').classList.add('hidden')
    compareImage.classList.remove('hidden')
    compareImage.src = src
    compareImage.alt = job.outputName
  }

  renderHistory()
}

function exitCompareMode() {
  stopPlayback()
  state.activeCompareId = null
  el('compareBanner').classList.add('hidden')
  const media = getSelectedMedia()
  state.loadedVideoKey = ''
  restoreSourceVideoElement(media)
  renderHistory()
}

function renderLoadedMedia() {
  const media = getSelectedMedia()
  if (!media) {
    stopPlayback()
    state.activeCompareId = null
    state.loadedVideoKey = ''
    el('playerStage').classList.add('hidden')
    el('emptyStage').classList.remove('hidden')
    el('headerFileMeta').classList.add('hidden')
    el('btnHeaderSelect').classList.add('hidden')
    el('compareBanner').classList.add('hidden')

    el('metaDuration').textContent = '-'
    el('metaResolution').textContent = '-'
    el('metaVCodec').textContent = '-'
    el('metaACodec').textContent = '-'
    el('estimateRow').classList.add('hidden')

    updateExecuteButton()
    updateCommandPreview()
    return
  }

  el('emptyStage').classList.add('hidden')
  el('playerStage').classList.remove('hidden')
  el('headerFileMeta').classList.remove('hidden')
  el('btnHeaderSelect').classList.remove('hidden')

  if (state.mediaFiles.length > 1) {
    el('headerFileName').classList.add('hidden')
    el('mediaSelect').classList.remove('hidden')
    el('mediaSelect').innerHTML = ''
    for (const m of state.mediaFiles) {
      const opt = document.createElement('option')
      opt.value = m.id
      opt.textContent = m.name
      opt.selected = m.id === media.id
      el('mediaSelect').appendChild(opt)
    }
  } else {
    el('mediaSelect').classList.add('hidden')
    el('headerFileName').classList.remove('hidden')
    el('headerFileName').textContent = media.name
    el('headerFileName').title = media.name
  }

  el('headerFileSize').textContent = formatBytes(media.size)

  const dur = getMediaDuration(media)
  el('metaDuration').textContent = formatTimecode(dur)
  el('metaResolution').textContent = media.width > 0 ? `${media.width}×${media.height}` : '-'
  el('metaVCodec').textContent = media.videoCodec ? media.videoCodec.toUpperCase() : '-'
  el('metaACodec').textContent = media.audioCodec ? media.audioCodec.toUpperCase() : '无音轨'
  el('hudDuration').textContent = formatTimecode(dur)

  if (!state.activeCompareId) {
    restoreSourceVideoElement(media)
  }

  updateTrimUI()
  updateModeUI()
  updateExecuteButton()
  updateCommandPreview()
  requestAnimationFrame(drawTimelineTrack)
}

function updateModeUI() {
  document.querySelectorAll('.mode-tab[data-mode]').forEach((btn) => {
    const active = btn.dataset.mode === state.mode
    btn.classList.toggle('active', active)
    btn.setAttribute('aria-selected', active ? 'true' : 'false')
  })
  document.querySelectorAll('.param-panel').forEach((panel) => {
    panel.classList.toggle('hidden', panel.dataset.panel !== state.mode)
  })

  el('hudMuteBadge').classList.toggle('hidden', state.mode !== 'mute')
  const media = getSelectedMedia()
  if (media && !state.activeCompareId) {
    realVideo.muted = state.mode === 'mute'
  }

  const showTl = MODE_META[state.mode].showTimeline && Boolean(media)
  el('timelineDrawer').classList.toggle('hidden', !showTl)
  if (showTl && media) requestAnimationFrame(drawTimelineTrack)

  updateExecuteButton()
  updateEstimateUI()
  updateCommandPreview()
}

function updateTrimUI() {
  const media = getSelectedMedia()
  if (!media) return
  const dur = getMediaDuration(media) || 1
  const l = Math.max(0, Math.min(100, (state.trimStart / dur) * 100))
  const r = Math.max(l, Math.min(100, (state.trimEnd / dur) * 100))

  el('handleIn').style.left = `${l}%`
  el('handleOut').style.left = `${r}%`
  el('handleIn').setAttribute('aria-valuenow', String(Math.round(l)))
  el('handleOut').setAttribute('aria-valuenow', String(Math.round(r)))
  el('trimMaskLeft').style.width = `${l}%`
  el('trimMaskRight').style.width = `${100 - r}%`
  el('trimSelection').style.left = `${l}%`
  el('trimSelection').style.right = `${100 - r}%`

  const span = Math.max(0.1, state.trimEnd - state.trimStart)
  el('timelineRangeBadge').textContent = `${formatTimecode(state.trimStart)} — ${formatTimecode(state.trimEnd)} · ${span.toFixed(1)}s`
  el('paramTrimStart').value = formatTimecode(state.trimStart)
  el('paramTrimEnd').value = formatTimecode(state.trimEnd)

  updateEstimateUI()
  updateCommandPreview()
}

function getEstimatedOutputBytes() {
  const media = getSelectedMedia()
  if (!media) return 0
  const orig = media.size || 0
  const dur = getMediaDuration(media) || 1
  const ratio = Math.max(0.05, (state.trimEnd - state.trimStart) / dur)

  if (state.mode === 'convert') {
    const q = el('paramConvertQuality').value
    return orig * (q === 'high' ? 0.92 : q === 'balanced' ? 0.62 : q === 'small' ? 0.36 : 1.0)
  }
  if (state.mode === 'trim') return orig * ratio
  if (state.mode === 'mp3') {
    const kbps = parseInt(el('paramMp3Bitrate').value, 10) || 192
    return ((kbps * 1000) / 8) * Math.max(0.5, state.trimEnd - state.trimStart)
  }
  if (state.mode === 'compress') {
    const crf = parseInt(el('paramCompressCrf').value, 10) || 26
    const sc = el('paramCompressScale').value
    const sf = sc === '480' ? 0.32 : sc === '720' ? 0.52 : sc === '1080' ? 0.72 : 1.0
    return orig * sf * Math.max(0.18, 1 - (crf - 16) * 0.048)
  }
  if (state.mode === 'gif') {
    if (state.gifSubMode === 'png') return 420 * 1024
    const fps = parseInt(el('paramGifFps').value, 10) || 15
    const width = parseInt(el('paramGifWidth').value, 10) || 480
    return Math.min(15, Math.max(1, state.trimEnd - state.trimStart)) * fps * (width / 480) * 32 * 1024
  }
  if (state.mode === 'mute') return orig * 0.94
  return orig
}

function updateEstimateUI() {
  el('crfValueLabel').textContent = el('paramCompressCrf').value
  const row = el('estimateRow')
  const media = getSelectedMedia()
  if (!media) {
    row.classList.add('hidden')
    return
  }
  row.classList.remove('hidden')
  const est = getEstimatedOutputBytes()
  const diff = Math.round(((est - media.size) / (media.size || 1)) * 100)
  const tag =
    diff <= 0
      ? `<span class="estimate-tag-save">${diff}%</span>`
      : `<span class="estimate-tag-grow">+${diff}%</span>`
  el('estimateValue').innerHTML = `~${formatBytes(est)}${tag}`
}

function updateExecuteButton() {
  if (state.activeJobId) return
  const btn = el('btnExecute')
  btn.disabled = !getSelectedMedia()
  let label = MODE_META[state.mode].action
  if (state.mode === 'gif' && state.gifSubMode === 'png') label = '截取当前帧'
  el('btnExecuteText').textContent = label
}

function buildFFmpegCommand() {
  const media = getSelectedMedia()
  const inName = media ? media.name : 'input.mp4'
  const base = inName.replace(/\.[^.]+$/, '')

  if (state.mode === 'convert') {
    const fmt = el('paramConvertFormat').value
    const q = el('paramConvertQuality').value
    if (q === 'copy') return `ffmpeg -i "${inName}" -c copy "${base}.${fmt}"`
    const crf = q === 'high' ? 18 : q === 'balanced' ? 23 : 28
    return `ffmpeg -i "${inName}" -c:v ${fmt === 'webm' ? 'libvpx-vp9' : 'libx264'} -crf ${crf} -c:a ${fmt === 'webm' ? 'libopus' : 'aac'} "${base}.${fmt}"`
  }
  if (state.mode === 'trim') {
    const ss = formatTimecode(state.trimStart)
    const to = formatTimecode(state.trimEnd)
    return el('paramTrimMode').value === 'fast'
      ? `ffmpeg -ss ${ss} -to ${to} -i "${inName}" -c copy "${base}_cut.mp4"`
      : `ffmpeg -i "${inName}" -ss ${ss} -to ${to} -c:v libx264 -crf 20 -c:a aac "${base}_cut.mp4"`
  }
  if (state.mode === 'mp3') {
    return `ffmpeg -i "${inName}" -ss ${formatTimecode(state.trimStart)} -to ${formatTimecode(state.trimEnd)} -vn -b:a ${el('paramMp3Bitrate').value} -ar ${el('paramMp3Rate').value} "${base}.mp3"`
  }
  if (state.mode === 'compress') {
    const sc = el('paramCompressScale').value
    const vf = sc === 'orig' ? '' : ` -vf "scale=-2:${sc}"`
    return `ffmpeg -i "${inName}"${vf} -c:v libx264 -crf ${el('paramCompressCrf').value} -c:a aac "${base}_compressed.mp4"`
  }
  if (state.mode === 'gif') {
    if (state.gifSubMode === 'png') {
      return `ffmpeg -ss ${formatTimecode(state.currentTime)} -i "${inName}" -frames:v 1 "${base}_frame.png"`
    }
    return `ffmpeg -ss ${formatTimecode(state.trimStart)} -to ${formatTimecode(state.trimEnd)} -i "${inName}" -vf "fps=${el('paramGifFps').value},scale=${el('paramGifWidth').value}:-1" "${base}.gif"`
  }
  const ext = el('paramMuteFormat').value === 'same' ? inName.split('.').pop() || 'mp4' : 'mp4'
  return `ffmpeg -i "${inName}" -an -c:v copy "${base}_muted.${ext}"`
}

function updateCommandPreview() {
  el('ffmpegCmdPreview').textContent = buildFFmpegCommand()
}

function renderHistory() {
  const items = state.jobs.filter((j) => j.status === 'done' || j.status === 'failed')
  el('btnClearHistory').classList.toggle('hidden', items.length === 0)

  if (items.length === 0) {
    el('historyEmpty').classList.remove('hidden')
    el('historyList').classList.add('hidden')
    el('historyList').innerHTML = ''
    return
  }

  el('historyEmpty').classList.add('hidden')
  el('historyList').classList.remove('hidden')

  const mediaMap = new Map(state.mediaFiles.map((m) => [m.id, m]))

  el('historyList').innerHTML = items
    .map((job) => {
      const tag = JOB_TAG_MAP[job.type] || job.type
      const active = state.activeCompareId === job.id

      if (job.status !== 'done') {
        return `
          <div class="history-item">
            <div class="history-item-info">
              <div class="history-item-name" title="${escapeHtml(job.outputName)}">${escapeHtml(job.outputName)}</div>
              <div class="history-item-meta">
                <span>${escapeHtml(tag)}</span>
                <span>·</span>
                <span class="history-delta-err">失败</span>
              </div>
            </div>
            <div class="history-item-actions">
              <button type="button" data-action="delete" data-id="${escapeHtml(job.id)}" title="删除" aria-label="删除 ${escapeHtml(job.outputName)}" class="btn-hist-icon btn-hist-delete">
                ${SVG_TRASH}
              </button>
            </div>
          </div>
        `
      }

      let baseSize = mediaMap.get(job.mediaId)?.size || 0
      try {
        const params = JSON.parse(job.paramsJson || '{}')
        if (Number(params.originalSize) > 0) baseSize = Number(params.originalSize)
      } catch {}

      const deltaPct = baseSize > 0 ? Math.round(((job.outputSize - baseSize) / baseSize) * 100) : 0
      const deltaStr = baseSize > 0 ? (deltaPct <= 0 ? `${deltaPct}%` : `+${deltaPct}%`) : ''
      const deltaHtml = deltaStr
        ? `<span class="${deltaPct <= 0 ? 'history-delta-save' : ''}">${deltaStr}</span>`
        : ''

      return `
        <div class="history-item ${active ? 'is-active' : ''}">
          <div class="history-item-info">
            <div class="history-item-name" title="${escapeHtml(job.outputName)}">${escapeHtml(job.outputName)}</div>
            <div class="history-item-meta tabular-nums">
              <span>${escapeHtml(tag)}</span>
              <span>·</span>
              <span>${formatBytes(job.outputSize)}</span>
              ${deltaHtml}
            </div>
          </div>
          <div class="history-item-actions">
            <button type="button" data-action="preview" data-id="${escapeHtml(job.id)}" title="对比预览" aria-label="对比预览 ${escapeHtml(job.outputName)}" class="btn-hist-icon">
              ${SVG_EYE}
            </button>
            <a href="/api/files/job/${encodeURIComponent(job.id)}?download=1" download="${escapeHtml(job.outputName)}" data-action="download" data-id="${escapeHtml(job.id)}" title="下载" aria-label="下载 ${escapeHtml(job.outputName)}" class="btn-hist-icon btn-hist-download">
              ${SVG_DOWNLOAD}
            </a>
            <button type="button" data-action="delete" data-id="${escapeHtml(job.id)}" title="删除" aria-label="删除 ${escapeHtml(job.outputName)}" class="btn-hist-icon btn-hist-delete">
              ${SVG_TRASH}
            </button>
          </div>
        </div>
      `
    })
    .join('')
}

async function refreshState({ applySettings = false } = {}) {
  const res = await fetch('/api/state')
  const data = await res.json()
  if (!res.ok || !data.ok) return

  const prevSelected = state.selectedMediaId
  state.settings = data.settings
  state.mediaFiles = data.mediaFiles || []
  state.jobs = data.jobs || []

  if (state.mediaFiles.some((m) => m.id === state.settings.lastSelectedMediaId)) {
    state.selectedMediaId = state.settings.lastSelectedMediaId
  } else if (!state.mediaFiles.some((m) => m.id === state.selectedMediaId)) {
    state.selectedMediaId = state.mediaFiles[0]?.id || ''
  }

  if (!state.settingsInitialized || applySettings) {
    state.settingsInitialized = true
    el('settingDefaultFormat').value = state.settings.defaultFormat || 'mp4'
    el('settingDefaultQuality').value = toUiQuality(state.settings.defaultQuality)
    el('paramConvertFormat').value = state.settings.defaultFormat || 'mp4'
    el('paramConvertQuality').value = toUiQuality(state.settings.defaultQuality)
  }

  if (state.selectedMediaId !== prevSelected) {
    const media = getSelectedMedia()
    state.currentTime = 0
    state.trimStart = 0
    state.trimEnd = getMediaDuration(media)
    state.activeCompareId = null
    state.loadedVideoKey = ''
  }

  if (state.activeCompareId && !state.jobs.some((j) => j.id === state.activeCompareId && j.status === 'done')) {
    state.activeCompareId = null
    el('compareBanner').classList.add('hidden')
  }

  renderLoadedMedia()
  renderBatchMediaList()
  renderHistory()
}

function setProgressUI(pct) {
  const bar = el('btnProgressBar')
  const clamped = Math.max(0, Math.min(100, Math.round(pct || 0)))
  bar.classList.remove('hidden')
  bar.style.width = `${clamped}%`
  bar.setAttribute('aria-valuenow', String(clamped))
  el('btnExecuteText').textContent = `处理中 ${clamped}%`
}

function resetProgressUI() {
  state.activeJobId = ''
  const bar = el('btnProgressBar')
  bar.classList.add('hidden')
  bar.style.width = '0%'
  bar.setAttribute('aria-valuenow', '0')
  updateExecuteButton()
}

function followJobEvents(job) {
  if (activeEventSource) {
    activeEventSource.close()
    activeEventSource = null
  }
  state.activeJobId = job.id
  el('btnExecute').disabled = false
  setProgressUI(job.progress || 0)

  const es = new EventSource(`/api/jobs/${encodeURIComponent(job.id)}/events`)
  activeEventSource = es

  let finished = false

  es.onmessage = async (event) => {
    try {
      const updated = JSON.parse(event.data)
      if (updated.status === 'running') {
        setProgressUI(updated.progress || 0)
      } else {
        // Terminal: do NOT close here. The server sends this final event then ends
        // the response, so the SSE request completes as a normal 200 instead of
        // being recorded as aborted; onerror then closes to stop reconnection.
        finished = true
        resetProgressUI()
        await refreshState()

        if (updated.status === 'done') {
          showToast(`已生成 ${updated.outputName}`)
        } else if (updated.status === 'cancelled') {
          showToast('已取消')
        } else if (updated.status === 'failed') {
          showToast(`处理失败：${updated.error || '未知错误'}`)
        }
      }
    } catch {}
  }

  es.onerror = () => {
    if (activeEventSource === es) {
      es.close()
      activeEventSource = null
      if (!finished) resetProgressUI()
    }
  }
}

async function startJob(endpoint, body) {
  const media = getSelectedMedia()
  if (!media) {
    showToast('请先选择视频文件')
    return
  }
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mediaId: media.id, ...body }),
  })
  const data = await res.json()
  if (!res.ok || !data.ok) {
    showToast(data.error || '任务启动失败')
    return
  }
  followJobEvents(data.job)
}

async function startProcessing() {
  const media = getSelectedMedia()
  if (!media) return

  if (state.activeJobId) {
    await fetch(`/api/jobs/${encodeURIComponent(state.activeJobId)}/cancel`, { method: 'POST' })
    return
  }

  if (state.mode === 'convert') {
    await startJob('/api/jobs/transcode', {
      format: el('paramConvertFormat').value,
      quality: toApiQuality(el('paramConvertQuality').value),
    })
  } else if (state.mode === 'trim') {
    if (state.trimEnd <= state.trimStart) {
      showToast('结束时间必须大于开始时间')
      return
    }
    await startJob('/api/jobs/trim', {
      startSec: Number(state.trimStart.toFixed(2)),
      endSec: Number(state.trimEnd.toFixed(2)),
      mode: el('paramTrimMode').value,
    })
  } else if (state.mode === 'mp3') {
    await startJob('/api/jobs/extract-audio', {
      bitrateKbps: parseInt(el('paramMp3Bitrate').value, 10) || 192,
      sampleRate: parseInt(el('paramMp3Rate').value, 10) || 44100,
      startSec: Number(state.trimStart.toFixed(2)),
      endSec: Number(state.trimEnd.toFixed(2)),
    })
  } else if (state.mode === 'compress') {
    await startJob('/api/jobs/compress', {
      scale: el('paramCompressScale').value,
      crf: parseInt(el('paramCompressCrf').value, 10) || 26,
    })
  } else if (state.mode === 'gif') {
    if (state.gifSubMode === 'png') {
      await startJob('/api/jobs/snapshot', {
        timeSec: Number(state.currentTime.toFixed(2)),
      })
    } else {
      await startJob('/api/jobs/gif', {
        startSec: Number(state.trimStart.toFixed(2)),
        endSec: Number(state.trimEnd.toFixed(2)),
        fps: parseInt(el('paramGifFps').value, 10) || 15,
        width: parseInt(el('paramGifWidth').value, 10) || 480,
      })
    }
  } else if (state.mode === 'mute') {
    await startJob('/api/jobs/mute', {
      format: el('paramMuteFormat').value,
    })
  }
}

async function uploadFile(file) {
  if (!file) return
  showToast('正在导入并解析媒体信息…')
  try {
    const res = await fetch('/api/media/upload', {
      method: 'POST',
      headers: {
        'X-File-Name': encodeURIComponent(file.name || 'video.mp4'),
      },
      body: file,
    })
    const data = await res.json()
    if (!res.ok || !data.ok) {
      showToast(data.error || '导入失败，请确认文件为有效音视频')
      return
    }
    state.selectedMediaId = data.media.id
    state.activeCompareId = null
    state.loadedVideoKey = ''
    await refreshState()
    showToast(`已加载 ${data.media.name}`)
  } catch (err) {
    showToast(err instanceof Error ? err.message : '导入失败')
  }
}

function openConfirmModal(title, message, onConfirm) {
  state.confirmAction = onConfirm
  el('confirmModalTitle').textContent = title
  el('confirmModalMessage').textContent = message
  el('confirmModal').classList.remove('hidden')
}

function closeConfirmModal() {
  state.confirmAction = null
  el('confirmModal').classList.add('hidden')
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea')
  ta.value = text
  document.body.appendChild(ta)
  ta.select()
  try {
    document.execCommand('copy')
    showToast('已复制命令')
  } catch {}
  document.body.removeChild(ta)
}

/* ── Batch Transcode Queue ── */
const BATCH_STATUS_TEXT = { waiting: '等待', running: '处理中', done: '完成', failed: '失败', cancelled: '已取消' }

function batchSelectedIds() {
  return state.mediaFiles.map((m) => m.id).filter((id) => state.batch.selected.has(id))
}

function updateBatchSectionVisibility() {
  const section = el('batchSection')
  if (!section) return
  section.classList.toggle('hidden', (state.mediaFiles || []).length === 0)
}

function renderBatchMediaList() {
  const list = el('batchMediaList')
  if (!list) return
  const media = state.mediaFiles || []
  // Drop selections for media that no longer exist.
  for (const id of [...state.batch.selected]) {
    if (!media.some((m) => m.id === id)) state.batch.selected.delete(id)
  }
  if (media.length === 0) {
    list.innerHTML = '<div class="batch-empty">暂无已导入媒体</div>'
  } else {
    list.innerHTML = media
      .map((m) => {
        const checked = state.batch.selected.has(m.id)
        return `<label class="batch-media-item">
          <input type="checkbox" data-media-id="${escapeHtml(m.id)}" aria-label="选择媒体 ${escapeHtml(m.name)}" ${checked ? 'checked' : ''} />
          <span class="bm-name" title="${escapeHtml(m.name)}">${escapeHtml(m.name)}</span>
          <span class="bm-meta">${formatTimecode(getMediaDuration(m))}</span>
        </label>`
      })
      .join('')
  }
  updateBatchSectionVisibility()
}

function renderBatchQueue() {
  const queue = el('batchQueue')
  if (!queue) return
  const items = state.batch.items || []
  queue.innerHTML = items
    .map((it) => {
      const st = it.status
      const statusText = st === 'running' ? `处理中 ${Math.round(it.progress || 0)}%` : BATCH_STATUS_TEXT[st] || st
      const statusCls = st === 'done' ? 'is-done' : st === 'failed' ? 'is-failed' : st === 'cancelled' ? 'is-cancelled' : ''
      const progressHtml =
        st === 'running'
          ? `<div class="batch-progress" role="progressbar" aria-label="批量任务进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(it.progress || 0)}"><div class="batch-progress-fill" style="width:${Math.round(it.progress || 0)}%"></div></div>`
          : ''
      const metaHtml =
        st === 'done' && it.outputSize
          ? `<div class="batch-item-meta tabular-nums">${formatBytes(it.outputSize)}</div>`
          : st === 'failed' && it.error
            ? `<div class="batch-item-meta">${escapeHtml(it.error)}</div>`
            : ''
      const actionsHtml =
        st === 'done' && it.jobId
          ? `<div class="batch-item-actions">
               <a href="/api/files/job/${encodeURIComponent(it.jobId)}?download=1" download="${escapeHtml(it.outputName)}" aria-label="下载 ${escapeHtml(it.outputName)}">下载</a>
               <button type="button" data-batch-delete="${escapeHtml(it.jobId)}" aria-label="删除 ${escapeHtml(it.outputName)}">删除</button>
             </div>`
          : ''
      return `<div class="batch-item" role="listitem">
        <div class="batch-item-top">
          <span class="batch-item-name" title="${escapeHtml(it.name)}">${escapeHtml(it.name)}</span>
          <span class="batch-item-status ${statusCls}">${escapeHtml(statusText)}</span>
        </div>
        ${progressHtml}${metaHtml}${actionsHtml}
      </div>`
    })
    .join('')
}

function updateBatchControls() {
  const running = state.batch.running
  el('btnBatchStart').disabled = running
  el('btnBatchStart').textContent = running ? '批量处理中…' : '开始批量转码'
  el('btnBatchCancel').classList.toggle('hidden', !running)
}

function watchJobProgress(jobId, onProgress) {
  return new Promise((resolve, reject) => {
    const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`)
    let settled = false
    es.onmessage = (ev) => {
      try {
        const job = JSON.parse(ev.data)
        if (job.status === 'running') {
          onProgress?.(job.progress || 0)
        } else if (job.status === 'done') {
          if (!settled) {
            settled = true
            resolve(job)
          }
        } else if (job.status === 'failed' || job.status === 'cancelled') {
          if (!settled) {
            settled = true
            const err = new Error(job.error || `Job ${job.status}`)
            err.status = job.status
            reject(err)
          }
        }
      } catch {}
    }
    es.onerror = () => {
      // The server ends the stream after the terminal event; close here so the SSE
      // request completes as a normal 200 (keeps acdev network --failed at zero).
      try {
        es.close()
      } catch {}
      if (!settled) {
        settled = true
        reject(new Error('Lost progress stream'))
      }
    }
  })
}

async function startBatchTranscode() {
  if (state.batch.running) return
  const ids = batchSelectedIds()
  if (ids.length === 0) {
    showToast('请至少选择一个媒体')
    return
  }
  const format = el('paramBatchFormat').value
  const quality = toApiQuality(el('paramBatchQuality').value)
  const items = ids.map((id) => {
    const m = state.mediaFiles.find((x) => x.id === id)
    return { mediaId: id, name: m ? m.name : id, status: 'waiting', progress: 0, outputName: '', outputSize: 0, jobId: '', error: '' }
  })
  state.batch = { running: true, cancelled: false, currentJobId: '', items, selected: state.batch.selected }
  renderBatchQueue()
  updateBatchControls()

  for (let i = 0; i < items.length; i++) {
    if (state.batch.cancelled) {
      for (let j = i; j < items.length; j++) if (items[j].status === 'waiting') items[j].status = 'cancelled'
      renderBatchQueue()
      break
    }
    const item = items[i]
    item.status = 'running'
    item.progress = 0
    renderBatchQueue()
    try {
      const res = await fetch('/api/jobs/transcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaId: item.mediaId, format, quality }),
      })
      const data = await res.json()
      if (!res.ok || !data.ok) throw new Error(data.error || '任务启动失败')
      state.batch.currentJobId = data.job.id
      item.jobId = data.job.id
      const done = await watchJobProgress(data.job.id, (pct) => {
        item.progress = pct
        renderBatchQueue()
      })
      item.status = 'done'
      item.progress = 100
      item.outputName = done.outputName
      item.outputSize = done.outputSize
    } catch (err) {
      if (state.batch.cancelled || err?.status === 'cancelled') item.status = 'cancelled'
      else {
        item.status = 'failed'
        item.error = err instanceof Error ? err.message : String(err)
      }
    }
    state.batch.currentJobId = ''
    renderBatchQueue()
    await refreshState()
  }

  state.batch.running = false
  updateBatchControls()
  renderBatchQueue()
  if (state.batch.cancelled) {
    showToast('已取消批量转码')
  } else {
    const ok = items.filter((x) => x.status === 'done').length
    showToast(`批量转码完成：${ok}/${items.length}`)
  }
}

function cancelBatchTranscode() {
  if (!state.batch.running) return
  state.batch.cancelled = true
  if (state.batch.currentJobId) {
    fetch(`/api/jobs/${encodeURIComponent(state.batch.currentJobId)}/cancel`, { method: 'POST' }).catch(() => {})
  }
  for (const it of state.batch.items) if (it.status === 'waiting') it.status = 'cancelled'
  renderBatchQueue()
  updateBatchControls()
}

function bindEvents() {
  el('btnMainSelect').addEventListener('click', () => fileInput.click())
  el('btnHeaderSelect').addEventListener('click', () => fileInput.click())
  el('emptyDropzone').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === el('emptyDropzone')) {
      e.preventDefault()
      fileInput.click()
    }
  })

  fileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (file) await uploadFile(file)
  })

  for (const ev of ['dragenter', 'dragover']) {
    mainStage.addEventListener(ev, (e) => {
      e.preventDefault()
      mainStage.classList.add('stage-drag-active')
    })
  }
  for (const ev of ['dragleave', 'drop']) {
    mainStage.addEventListener(ev, (e) => {
      e.preventDefault()
      mainStage.classList.remove('stage-drag-active')
    })
  }
  mainStage.addEventListener('drop', async (e) => {
    let file = e.dataTransfer?.files?.[0] || null
    if (!file && e.dataTransfer?.items?.length) {
      for (const item of e.dataTransfer.items) {
        if (item.kind === 'file' && typeof item.getAsFileSystemHandle === 'function') {
          const handle = await item.getAsFileSystemHandle()
          if (handle?.kind === 'file') {
            file = await handle.getFile()
            break
          }
        }
      }
    }
    if (file) await uploadFile(file)
  })

  el('mediaSelect').addEventListener('change', async () => {
    state.selectedMediaId = el('mediaSelect').value
    state.activeCompareId = null
    state.loadedVideoKey = ''
    await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lastSelectedMediaId: state.selectedMediaId }),
    })
    const media = getSelectedMedia()
    state.currentTime = 0
    state.trimStart = 0
    state.trimEnd = getMediaDuration(media)
    renderLoadedMedia()
  })

  el('btnClearVideo').addEventListener('click', () => {
    const media = getSelectedMedia()
    if (!media) return
    openConfirmModal('移除当前视频', `确定要移除「${media.name}」吗？`, async () => {
      await fetch(`/api/media/${encodeURIComponent(media.id)}`, { method: 'DELETE' })
      state.loadedVideoKey = ''
      await refreshState()
      showToast('已移除视频')
    })
  })

  el('btnPlayPause').addEventListener('click', () => setPlayState(!state.isPlaying))
  el('btnCenterPlay').addEventListener('click', () => setPlayState(true))
  realVideo.addEventListener('click', () => setPlayState(!state.isPlaying))

  realVideo.addEventListener('timeupdate', () => {
    state.currentTime = realVideo.currentTime || 0
    syncPlayheadUI()
  })
  realVideo.addEventListener('ended', () => setPlayState(false))
  realVideo.addEventListener('loadedmetadata', () => {
    const media = getSelectedMedia()
    if (media && !state.activeCompareId) {
      const dur = getMediaDuration(media)
      el('hudDuration').textContent = formatTimecode(dur)
      if (state.trimEnd <= 0 || state.trimEnd > dur) {
        state.trimEnd = dur
        updateTrimUI()
      }
    }
  })

  el('seekBar').addEventListener('input', (e) => {
    const media = getSelectedMedia()
    if (!media) return
    const dur = getMediaDuration(media)
    seekTo((parseFloat(e.target.value) / 1000) * dur)
  })

  el('btnSetIn').addEventListener('click', () => {
    const media = getSelectedMedia()
    if (!media) return
    state.trimStart = Math.max(0, Math.min(state.currentTime, state.trimEnd - 0.5))
    updateTrimUI()
  })
  el('btnSetOut').addEventListener('click', () => {
    const media = getSelectedMedia()
    if (!media) return
    const dur = getMediaDuration(media)
    state.trimEnd = Math.min(dur, Math.max(state.currentTime, state.trimStart + 0.5))
    updateTrimUI()
  })
  el('btnResetTrim').addEventListener('click', () => {
    const media = getSelectedMedia()
    if (!media) return
    state.trimStart = 0
    state.trimEnd = getMediaDuration(media)
    updateTrimUI()
  })

  el('btnSnapshotQuick').addEventListener('click', async () => {
    const media = getSelectedMedia()
    if (!media || state.activeJobId) return
    await startJob('/api/jobs/snapshot', {
      timeSec: Number(state.currentTime.toFixed(2)),
    })
  })

  function trackTime(clientX) {
    const rect = el('timelineTrack').getBoundingClientRect()
    const dur = getMediaDuration(getSelectedMedia())
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * dur
  }

  el('handleIn').addEventListener('pointerdown', (e) => {
    e.stopPropagation()
    activeHandle = 'in'
    e.target.setPointerCapture?.(e.pointerId)
  })
  el('handleOut').addEventListener('pointerdown', (e) => {
    e.stopPropagation()
    activeHandle = 'out'
    e.target.setPointerCapture?.(e.pointerId)
  })
  el('timelineTrack').addEventListener('pointerdown', (e) => {
    if (!activeHandle && getSelectedMedia()) {
      seekTo(trackTime(e.clientX))
    }
  })
  window.addEventListener('pointermove', (e) => {
    const media = getSelectedMedia()
    if (!activeHandle || !media) return
    const dur = getMediaDuration(media)
    const t = trackTime(e.clientX)
    if (activeHandle === 'in') {
      state.trimStart = Math.max(0, Math.min(t, state.trimEnd - 0.5))
      seekTo(state.trimStart)
    } else {
      state.trimEnd = Math.min(dur, Math.max(t, state.trimStart + 0.5))
      seekTo(state.trimEnd)
    }
    updateTrimUI()
  })
  window.addEventListener('pointerup', () => {
    activeHandle = null
  })

  for (const [handleId, which] of [
    ['handleIn', 'in'],
    ['handleOut', 'out'],
  ]) {
    el(handleId).addEventListener('keydown', (e) => {
      const media = getSelectedMedia()
      if (!media) return
      const dur = getMediaDuration(media)
      const step = e.shiftKey ? 1 : 0.2
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        const delta = e.key === 'ArrowRight' ? step : -step
        if (which === 'in') {
          state.trimStart = Math.max(0, Math.min(state.trimEnd - 0.5, state.trimStart + delta))
          seekTo(state.trimStart)
        } else {
          state.trimEnd = Math.min(dur, Math.max(state.trimStart + 0.5, state.trimEnd + delta))
          seekTo(state.trimEnd)
        }
        updateTrimUI()
      }
    })
  }

  document.querySelectorAll('.mode-tab[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mode = btn.dataset.mode
      updateModeUI()
    })
  })

  document.querySelectorAll('.gif-sub-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.gifSubMode = btn.dataset.giftype
      document.querySelectorAll('.gif-sub-btn').forEach((b) => {
        const active = b.dataset.giftype === state.gifSubMode
        b.classList.toggle('active', active)
        b.setAttribute('aria-pressed', active ? 'true' : 'false')
      })
      el('gifExtraParams').classList.toggle('hidden', state.gifSubMode === 'png')
      updateExecuteButton()
      updateEstimateUI()
      updateCommandPreview()
    })
  })

  for (const id of [
    'paramConvertFormat',
    'paramConvertQuality',
    'paramTrimMode',
    'paramMp3Bitrate',
    'paramMp3Rate',
    'paramCompressScale',
    'paramCompressCrf',
    'paramGifFps',
    'paramGifWidth',
    'paramMuteFormat',
  ]) {
    el(id).addEventListener('input', () => {
      updateEstimateUI()
      updateCommandPreview()
    })
    el(id).addEventListener('change', () => {
      updateEstimateUI()
      updateCommandPreview()
    })
  }

  el('paramTrimStart').addEventListener('change', (e) => {
    const media = getSelectedMedia()
    if (!media) return
    state.trimStart = Math.max(0, Math.min(parseTimecode(e.target.value), state.trimEnd - 0.5))
    updateTrimUI()
  })
  el('paramTrimEnd').addEventListener('change', (e) => {
    const media = getSelectedMedia()
    if (!media) return
    const dur = getMediaDuration(media)
    state.trimEnd = Math.min(dur, Math.max(parseTimecode(e.target.value), state.trimStart + 0.5))
    updateTrimUI()
  })

  // Batch transcode queue
  el('btnBatchToggle').addEventListener('click', () => {
    const body = el('batchBody')
    const expand = body.classList.contains('hidden')
    body.classList.toggle('hidden', !expand)
    el('btnBatchToggle').setAttribute('aria-expanded', expand ? 'true' : 'false')
    el('btnBatchToggle').textContent = expand ? '收起' : '展开'
    if (expand) {
      renderBatchMediaList()
      renderBatchQueue()
    }
  })
  el('btnBatchSelectAll').addEventListener('click', () => {
    for (const m of state.mediaFiles) state.batch.selected.add(m.id)
    renderBatchMediaList()
  })
  el('btnBatchSelectNone').addEventListener('click', () => {
    state.batch.selected.clear()
    renderBatchMediaList()
  })
  el('batchMediaList').addEventListener('change', (e) => {
    const cb = e.target.closest('input[type="checkbox"][data-media-id]')
    if (!cb) return
    if (cb.checked) state.batch.selected.add(cb.dataset.mediaId)
    else state.batch.selected.delete(cb.dataset.mediaId)
  })
  el('btnBatchStart').addEventListener('click', startBatchTranscode)
  el('btnBatchCancel').addEventListener('click', cancelBatchTranscode)
  el('batchQueue').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-batch-delete]')
    if (!btn) return
    const jobId = btn.dataset.batchDelete
    await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' })
    state.batch.items = state.batch.items.filter((it) => it.jobId !== jobId)
    renderBatchQueue()
    await refreshState()
    showToast('已删除产物')
  })

  el('btnExecute').addEventListener('click', startProcessing)

  el('historyList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]')
    if (!btn) return
    const job = state.jobs.find((j) => j.id === btn.dataset.id)
    if (!job) return
    const action = btn.dataset.action

    if (action === 'preview') {
      enterCompareMode(job)
    } else if (action === 'download') {
      showToast(`已导出 ${job.outputName}`)
    } else if (action === 'delete') {
      openConfirmModal('删除历史产物', `确定要删除产物「${job.outputName}」吗？`, async () => {
        await fetch(`/api/jobs/${encodeURIComponent(job.id)}`, { method: 'DELETE' })
        if (state.activeCompareId === job.id) {
          exitCompareMode()
        }
        await refreshState()
        showToast('已删除产物')
      })
    }
  })

  el('btnExitCompare').addEventListener('click', exitCompareMode)

  el('btnClearHistory').addEventListener('click', () => {
    openConfirmModal('清空历史产物', '确定要清空全部历史产物吗？', async () => {
      await fetch('/api/jobs', { method: 'DELETE' })
      if (state.activeCompareId) {
        exitCompareMode()
      }
      await refreshState()
      showToast('已清空历史记录')
    })
  })

  // Modals (Settings & CLI & Confirm)
  el('btnOpenSettings').addEventListener('click', () => {
    el('settingDefaultFormat').value = state.settings.defaultFormat || 'mp4'
    el('settingDefaultQuality').value = toUiQuality(state.settings.defaultQuality)
    el('settingsModal').classList.remove('hidden')
  })
  el('btnCloseSettings').addEventListener('click', () => el('settingsModal').classList.add('hidden'))
  el('btnCancelSettings').addEventListener('click', () => el('settingsModal').classList.add('hidden'))
  el('settingsModal').addEventListener('click', (e) => {
    if (e.target === el('settingsModal')) el('settingsModal').classList.add('hidden')
  })
  el('btnSaveSettings').addEventListener('click', async () => {
    const defaultFormat = el('settingDefaultFormat').value
    const defaultQuality = toApiQuality(el('settingDefaultQuality').value)
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ defaultFormat, defaultQuality }),
    })
    if (res.ok) {
      await refreshState({ applySettings: true })
      updateEstimateUI()
      updateCommandPreview()
      el('settingsModal').classList.add('hidden')
      showToast('已保存默认设置')
    } else {
      showToast('保存设置失败')
    }
  })

  el('btnToggleCli').addEventListener('click', () => {
    updateCommandPreview()
    el('cliModal').classList.remove('hidden')
  })
  el('btnCloseCli').addEventListener('click', () => el('cliModal').classList.add('hidden'))
  el('cliModal').addEventListener('click', (e) => {
    if (e.target === el('cliModal')) el('cliModal').classList.add('hidden')
  })
  el('btnCopyCmd').addEventListener('click', () => {
    const cmd = el('ffmpegCmdPreview').textContent
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(cmd).then(() => showToast('已复制命令')).catch(() => fallbackCopy(cmd))
    } else {
      fallbackCopy(cmd)
    }
  })

  el('btnCloseConfirm').addEventListener('click', closeConfirmModal)
  el('btnCancelConfirm').addEventListener('click', closeConfirmModal)
  el('confirmModal').addEventListener('click', (e) => {
    if (e.target === el('confirmModal')) closeConfirmModal()
  })
  el('btnOkConfirm').addEventListener('click', async () => {
    const fn = state.confirmAction
    closeConfirmModal()
    if (fn) await fn()
  })

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      el('settingsModal').classList.add('hidden')
      el('cliModal').classList.add('hidden')
      closeConfirmModal()
      return
    }
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) || !getSelectedMedia()) return
    if (e.code === 'Space') {
      e.preventDefault()
      setPlayState(!state.isPlaying)
    }
  })

  window.addEventListener('resize', () => {
    if (getSelectedMedia() && MODE_META[state.mode].showTimeline) drawTimelineTrack()
  })
}

bindEvents()
await refreshState({ applySettings: true })
registerAppActions({
  getSelectedMediaId: () => state.selectedMediaId,
  refreshState,
  showJobResult: (job) => enterCompareMode(job),
})
