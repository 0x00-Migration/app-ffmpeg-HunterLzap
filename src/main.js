import { registerAppActions } from './actions.js'
import { t, translate } from './i18n.js'

translate()

const state = {
  settings: {
    defaultFormat: 'mp4',
    defaultQuality: 'medium',
    defaultAudioBitrate: 192,
    defaultScale: 'original',
    lastSelectedMediaId: '',
  },
  mediaFiles: [],
  jobs: [],
  selectedMediaId: '',
  activeJobId: '',
  displayedJobId: '',
  confirmAction: null,
}

let activeEventSource = null

const $ = (sel) => document.querySelector(sel)
const els = {
  fileInput: $('#file-input'),
  btnPickFile: $('#btn-pick-file'),
  btnPickEmpty: $('#btn-pick-empty'),
  emptyDropzone: $('#empty-dropzone'),
  mediaLoaded: $('#media-loaded'),
  mediaSelect: $('#media-select'),
  btnDeleteMedia: $('#btn-delete-media'),
  metaDuration: $('#meta-duration'),
  metaResolution: $('#meta-resolution'),
  metaVideoCodec: $('#meta-video-codec'),
  metaAudioCodec: $('#meta-audio-codec'),
  tabs: [...document.querySelectorAll('[role="tab"]')],
  panels: [...document.querySelectorAll('[role="tabpanel"]')],
  transcodeFormat: $('#transcode-format'),
  transcodeQuality: $('#transcode-quality'),
  trimStart: $('#trim-start'),
  trimEnd: $('#trim-end'),
  audioBitrate: $('#audio-bitrate'),
  compressScale: $('#compress-scale'),
  compressQuality: $('#compress-quality'),
  gifMode: $('#gif-mode'),
  gifOptions: $('#gif-options'),
  snapshotOptions: $('#snapshot-options'),
  gifStart: $('#gif-start'),
  gifDuration: $('#gif-duration'),
  gifFps: $('#gif-fps'),
  gifWidth: $('#gif-width'),
  snapshotTime: $('#snapshot-time'),
  statusBanner: $('#status-banner'),
  progressBox: $('#progress-box'),
  progressLabel: $('#progress-label'),
  progressBar: $('#progress-bar'),
  progressFill: $('#progress-fill'),
  btnCancelJob: $('#btn-cancel-job'),
  playerBox: $('#player-box'),
  playerStage: $('#player-stage'),
  playerFilename: $('#player-filename'),
  playerFilesize: $('#player-filesize'),
  btnDownloadOutput: $('#btn-download-output'),
  btnReuseOutput: $('#btn-reuse-output'),
  emptyResult: $('#empty-result'),
  historySection: $('#history-section'),
  historyList: $('#history-list'),
  btnOpenSettings: $('#btn-open-settings'),
  dialogSettings: $('#dialog-settings'),
  settingsForm: $('#settings-form'),
  settingFormat: $('#setting-format'),
  settingQuality: $('#setting-quality'),
  settingBitrate: $('#setting-bitrate'),
  settingScale: $('#setting-scale'),
  btnCloseSettings: $('#btn-close-settings'),
  dialogConfirm: $('#dialog-confirm'),
  confirmMessage: $('#dialog-confirm-message'),
  btnConfirmCancel: $('#btn-confirm-cancel'),
  btnConfirmOk: $('#btn-confirm-ok'),
}

function formatDuration(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '0s'
  const m = Math.floor(sec / 60)
  const s = (sec % 60).toFixed(1)
  return m > 0 ? `${m}m ${s}s` : `${s}s`
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function showStatus(text, isError = false) {
  if (!text) {
    els.statusBanner.classList.add('hidden')
    els.statusBanner.textContent = ''
    return
  }
  els.statusBanner.textContent = text
  els.statusBanner.classList.toggle('error', Boolean(isError))
  els.statusBanner.classList.remove('hidden')
}

function getSelectedMedia() {
  return state.mediaFiles.find((m) => m.id === state.selectedMediaId) || null
}

function applySettingsToControls() {
  els.transcodeFormat.value = state.settings.defaultFormat
  els.transcodeQuality.value = state.settings.defaultQuality
  els.audioBitrate.value = String(state.settings.defaultAudioBitrate)
  els.compressScale.value = state.settings.defaultScale
  els.compressQuality.value = state.settings.defaultQuality

  els.settingFormat.value = state.settings.defaultFormat
  els.settingQuality.value = state.settings.defaultQuality
  els.settingBitrate.value = String(state.settings.defaultAudioBitrate)
  els.settingScale.value = state.settings.defaultScale
}

function renderMediaSection() {
  if (state.mediaFiles.length === 0) {
    els.emptyDropzone.classList.remove('hidden')
    els.mediaLoaded.classList.add('hidden')
    return
  }

  els.emptyDropzone.classList.add('hidden')
  els.mediaLoaded.classList.remove('hidden')

  els.mediaSelect.innerHTML = ''
  for (const media of state.mediaFiles) {
    const opt = document.createElement('option')
    opt.value = media.id
    opt.textContent = `${media.name} (${formatBytes(media.size)})`
    opt.selected = media.id === state.selectedMediaId
    els.mediaSelect.appendChild(opt)
  }

  const current = getSelectedMedia()
  if (!current) return
  els.metaDuration.textContent = formatDuration(current.duration)
  els.metaResolution.textContent = current.width > 0 ? `${current.width} × ${current.height}` : '-'
  els.metaVideoCodec.textContent = current.videoCodec || '-'
  els.metaAudioCodec.textContent = current.audioCodec || t('noneAudio')

  const defaultEnd = current.duration > 0 ? Math.max(0.1, Number(current.duration.toFixed(1))) : 5
  els.trimStart.value = '0'
  els.trimEnd.value = String(defaultEnd)
  els.trimEnd.max = String(defaultEnd)
  els.snapshotTime.max = String(defaultEnd)
  els.snapshotTime.value = String(Math.min(1, Number((defaultEnd / 2).toFixed(1))))
}

function renderJobPlayer(job) {
  if (!job || job.status !== 'done') {
    els.playerBox.classList.add('hidden')
    if (!state.activeJobId) els.emptyResult.classList.remove('hidden')
    return
  }

  state.displayedJobId = job.id
  els.emptyResult.classList.add('hidden')
  els.playerBox.classList.remove('hidden')

  const src = `/api/files/job/${encodeURIComponent(job.id)}?t=${job.updatedAt}`
  els.playerStage.innerHTML = ''

  if (job.outputMime.startsWith('video/')) {
    const video = document.createElement('video')
    video.controls = true
    video.preload = 'metadata'
    video.src = src
    video.setAttribute('aria-label', job.outputName)
    els.playerStage.appendChild(video)
    els.btnReuseOutput.classList.remove('hidden')
  } else if (job.outputMime.startsWith('audio/')) {
    const audio = document.createElement('audio')
    audio.controls = true
    audio.preload = 'metadata'
    audio.src = src
    audio.setAttribute('aria-label', job.outputName)
    els.playerStage.appendChild(audio)
    els.btnReuseOutput.classList.add('hidden')
  } else {
    const img = document.createElement('img')
    img.src = src
    img.alt = job.outputName
    els.playerStage.appendChild(img)
    els.btnReuseOutput.classList.add('hidden')
  }

  let sizeText = formatBytes(job.outputSize)
  try {
    const params = JSON.parse(job.paramsJson || '{}')
    if (job.type === 'compress' && Number(params.originalSize) > 0) {
      const ratio = Math.round(((params.originalSize - job.outputSize) / params.originalSize) * 100)
      sizeText = `${formatBytes(params.originalSize)} → ${formatBytes(job.outputSize)} (${ratio >= 0 ? `-${ratio}%` : `+${Math.abs(ratio)}%`})`
    }
  } catch {}

  els.playerFilename.textContent = job.outputName
  els.playerFilesize.textContent = sizeText
  els.btnDownloadOutput.href = `/api/files/job/${encodeURIComponent(job.id)}?download=1`
  els.btnDownloadOutput.download = job.outputName
}

function renderHistory() {
  const finished = state.jobs.filter((j) => j.status === 'done' || j.status === 'failed')
  if (finished.length === 0) {
    els.historySection.classList.add('hidden')
    els.historyList.innerHTML = ''
    return
  }

  els.historySection.classList.remove('hidden')
  els.historyList.innerHTML = ''

  for (const job of finished) {
    const li = document.createElement('li')
    li.className = 'history-item'

    const info = document.createElement('div')
    info.className = 'history-item-info'

    const name = document.createElement('span')
    name.className = 'history-item-name'
    name.textContent = job.outputName

    const meta = document.createElement('span')
    meta.className = 'history-item-meta'
    const typeLabel = t(`jobType_${job.type}`)
    meta.textContent = job.status === 'done' ? `${typeLabel} · ${formatBytes(job.outputSize)}` : `${typeLabel} · ${job.error}`

    info.append(name, meta)

    const btns = document.createElement('div')
    btns.className = 'history-item-btns'

    if (job.status === 'done') {
      const viewBtn = document.createElement('button')
      viewBtn.type = 'button'
      viewBtn.className = 'btn btn-secondary btn-sm'
      viewBtn.textContent = t('viewBtn')
      viewBtn.setAttribute('aria-label', `${t('viewBtn')} ${job.outputName}`)
      viewBtn.addEventListener('click', () => renderJobPlayer(job))
      btns.appendChild(viewBtn)
    }

    const delBtn = document.createElement('button')
    delBtn.type = 'button'
    delBtn.className = 'btn btn-danger-ghost btn-sm'
    delBtn.textContent = t('deleteBtn')
    delBtn.setAttribute('aria-label', `${t('deleteBtn')} ${job.outputName}`)
    delBtn.addEventListener('click', () => {
      openConfirmDialog(t('confirmDeleteJob', { name: job.outputName }), async () => {
        await fetch(`/api/jobs/${encodeURIComponent(job.id)}`, { method: 'DELETE' })
        if (state.displayedJobId === job.id) {
          state.displayedJobId = ''
          els.playerBox.classList.add('hidden')
        }
        await refreshState()
      })
    })
    btns.appendChild(delBtn)

    li.append(info, btns)
    els.historyList.appendChild(li)
  }
}

async function refreshState() {
  const res = await fetch('/api/state')
  const data = await res.json()
  if (!res.ok || !data.ok) return

  state.settings = data.settings
  state.mediaFiles = data.mediaFiles || []
  state.jobs = data.jobs || []

  if (state.mediaFiles.some((m) => m.id === state.settings.lastSelectedMediaId)) {
    state.selectedMediaId = state.settings.lastSelectedMediaId
  } else if (!state.mediaFiles.some((m) => m.id === state.selectedMediaId)) {
    state.selectedMediaId = state.mediaFiles[0]?.id || ''
  }

  applySettingsToControls()
  renderMediaSection()
  renderHistory()

  const displayed = state.jobs.find((j) => j.id === state.displayedJobId && j.status === 'done')
  const latestDone = displayed || state.jobs.find((j) => j.status === 'done')
  if (latestDone) {
    renderJobPlayer(latestDone)
  } else {
    renderJobPlayer(null)
  }
}

function updateProgressUI(job) {
  const pct = Math.max(0, Math.min(100, Math.round(job.progress || 0)))
  els.progressBox.classList.remove('hidden')
  els.emptyResult.classList.add('hidden')
  const speedText = job.speed ? ` (${job.speed})` : ''
  els.progressLabel.textContent = `${t('processing', { pct })}${speedText}`
  els.progressBar.setAttribute('aria-valuenow', String(pct))
  els.progressFill.style.width = `${pct}%`
}

function followJobEvents(job) {
  if (activeEventSource) {
    activeEventSource.close()
    activeEventSource = null
  }
  state.activeJobId = job.id
  updateProgressUI(job)
  showStatus('')

  const es = new EventSource(`/api/jobs/${encodeURIComponent(job.id)}/events`)
  activeEventSource = es

  es.onmessage = async (event) => {
    try {
      const updated = JSON.parse(event.data)
      if (updated.status === 'running') {
        updateProgressUI(updated)
      } else {
        es.close()
        activeEventSource = null
        state.activeJobId = ''
        els.progressBox.classList.add('hidden')
        await refreshState()

        if (updated.status === 'done') {
          showStatus(t('jobDone', { name: updated.outputName }))
          renderJobPlayer(updated)
        } else if (updated.status === 'cancelled') {
          showStatus(t('jobCancelled'))
        } else if (updated.status === 'failed') {
          showStatus(t('jobFailed', { error: updated.error || 'Unknown error' }), true)
        }
      }
    } catch {}
  }

  es.onerror = () => {
    if (activeEventSource === es) {
      es.close()
      activeEventSource = null
      state.activeJobId = ''
      els.progressBox.classList.add('hidden')
    }
  }
}

async function startJob(endpoint, body) {
  const media = getSelectedMedia()
  if (!media) {
    showStatus(t('noVideoFirst'), true)
    return
  }
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mediaId: media.id, ...body }),
  })
  const data = await res.json()
  if (!res.ok || !data.ok) {
    showStatus(data.error || 'Request failed', true)
    return
  }
  followJobEvents(data.job)
}

async function uploadFile(file) {
  if (!file) return
  showStatus(t('uploading'))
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
      showStatus(data.error || 'Upload failed', true)
      return
    }
    state.selectedMediaId = data.media.id
    await refreshState()
    showStatus(t('uploadDone', { name: data.media.name }))
  } catch (err) {
    showStatus(err instanceof Error ? err.message : 'Upload failed', true)
  }
}

function switchTab(tabName) {
  for (const tab of els.tabs) {
    const active = tab.dataset.tab === tabName
    tab.setAttribute('aria-selected', active ? 'true' : 'false')
  }
  for (const panel of els.panels) {
    panel.classList.toggle('hidden', panel.id !== `panel-${tabName}`)
  }
}

function openConfirmDialog(message, onConfirm) {
  state.confirmAction = onConfirm
  els.confirmMessage.textContent = message
  els.dialogConfirm.classList.remove('hidden')
}

function closeConfirmDialog() {
  state.confirmAction = null
  els.dialogConfirm.classList.add('hidden')
}

function bindEvents() {
  els.btnPickFile.addEventListener('click', () => els.fileInput.click())
  els.btnPickEmpty.addEventListener('click', () => els.fileInput.click())
  els.fileInput.addEventListener('change', async () => {
    const file = els.fileInput.files?.[0]
    els.fileInput.value = ''
    if (file) await uploadFile(file)
  })

  window.addEventListener('dragover', (e) => {
    e.preventDefault()
    els.emptyDropzone.classList.add('dragover')
  })
  window.addEventListener('dragleave', (e) => {
    if (e.target === document.documentElement || e.target === els.emptyDropzone) {
      els.emptyDropzone.classList.remove('dragover')
    }
  })
  window.addEventListener('drop', async (e) => {
    e.preventDefault()
    els.emptyDropzone.classList.remove('dragover')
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

  els.mediaSelect.addEventListener('change', async () => {
    state.selectedMediaId = els.mediaSelect.value
    await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lastSelectedMediaId: state.selectedMediaId }),
    })
    renderMediaSection()
  })

  els.btnDeleteMedia.addEventListener('click', () => {
    const current = getSelectedMedia()
    if (!current) return
    openConfirmDialog(t('confirmDeleteMedia', { name: current.name }), async () => {
      await fetch(`/api/media/${encodeURIComponent(current.id)}`, { method: 'DELETE' })
      await refreshState()
    })
  })

  for (const tab of els.tabs) {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab))
  }

  $('#panel-transcode').addEventListener('submit', async (e) => {
    e.preventDefault()
    await startJob('/api/jobs/transcode', {
      format: els.transcodeFormat.value,
      quality: els.transcodeQuality.value,
    })
  })

  $('#panel-trim').addEventListener('submit', async (e) => {
    e.preventDefault()
    const startSec = Number(els.trimStart.value)
    const endSec = Number(els.trimEnd.value)
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) {
      showStatus(t('invalidTrimRange'), true)
      return
    }
    await startJob('/api/jobs/trim', { startSec, endSec })
  })

  $('#panel-audio').addEventListener('submit', async (e) => {
    e.preventDefault()
    await startJob('/api/jobs/extract-audio', {
      bitrateKbps: Number(els.audioBitrate.value),
    })
  })

  $('#panel-compress').addEventListener('submit', async (e) => {
    e.preventDefault()
    await startJob('/api/jobs/compress', {
      scale: els.compressScale.value,
      quality: els.compressQuality.value,
    })
  })

  els.gifMode.addEventListener('change', () => {
    const isSnap = els.gifMode.value === 'snapshot'
    els.gifOptions.classList.toggle('hidden', isSnap)
    els.snapshotOptions.classList.toggle('hidden', !isSnap)
  })

  $('#panel-gif').addEventListener('submit', async (e) => {
    e.preventDefault()
    if (els.gifMode.value === 'snapshot') {
      await startJob('/api/jobs/snapshot', {
        timeSec: Number(els.snapshotTime.value),
      })
    } else {
      await startJob('/api/jobs/gif', {
        startSec: Number(els.gifStart.value),
        durationSec: Number(els.gifDuration.value),
        fps: Number(els.gifFps.value),
        width: Number(els.gifWidth.value),
      })
    }
  })

  $('#panel-mute').addEventListener('submit', async (e) => {
    e.preventDefault()
    await startJob('/api/jobs/mute', {})
  })

  els.btnCancelJob.addEventListener('click', async () => {
    if (!state.activeJobId) return
    await fetch(`/api/jobs/${encodeURIComponent(state.activeJobId)}/cancel`, { method: 'POST' })
  })

  els.btnReuseOutput.addEventListener('click', async () => {
    if (!state.displayedJobId) return
    const res = await fetch(`/api/media/from-job/${encodeURIComponent(state.displayedJobId)}`, {
      method: 'POST',
    })
    const data = await res.json()
    if (!res.ok || !data.ok) {
      showStatus(data.error || 'Import failed', true)
      return
    }
    state.selectedMediaId = data.media.id
    await refreshState()
    showStatus(t('uploadDone', { name: data.media.name }))
  })

  els.btnOpenSettings.addEventListener('click', () => {
    applySettingsToControls()
    els.dialogSettings.classList.remove('hidden')
  })
  els.btnCloseSettings.addEventListener('click', () => els.dialogSettings.classList.add('hidden'))

  els.settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault()
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        defaultFormat: els.settingFormat.value,
        defaultQuality: els.settingQuality.value,
        defaultAudioBitrate: Number(els.settingBitrate.value),
        defaultScale: els.settingScale.value,
      }),
    })
    if (res.ok) {
      await refreshState()
      els.dialogSettings.classList.add('hidden')
      showStatus(t('settingsSaved'))
    }
  })

  els.btnConfirmCancel.addEventListener('click', closeConfirmDialog)
  els.btnConfirmOk.addEventListener('click', async () => {
    const fn = state.confirmAction
    closeConfirmDialog()
    if (fn) await fn()
  })

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      els.dialogSettings.classList.add('hidden')
      closeConfirmDialog()
    }
  })
}

bindEvents()
await refreshState()
registerAppActions({
  getSelectedMediaId: () => state.selectedMediaId,
  refreshState,
  showJobResult: (job) => renderJobPlayer(job),
})
