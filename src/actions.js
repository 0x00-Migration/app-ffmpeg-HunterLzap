async function waitForJobCompletion(jobId, call, onJobUpdate) {
  return new Promise((resolve, reject) => {
    const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`)
    let settled = false

    const cleanup = () => {
      try {
        es.close()
      } catch {}
    }

    const onAbort = () => {
      fetch(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' }).catch(() => {})
      if (!settled) {
        settled = true
        cleanup()
        reject(new Error('Action cancelled'))
      }
    }

    if (call?.signal) {
      if (call.signal.aborted) {
        onAbort()
        return
      }
      call.signal.addEventListener('abort', onAbort, { once: true })
    }

    es.onmessage = (event) => {
      try {
        const job = JSON.parse(event.data)
        onJobUpdate?.(job)
        if (job.status === 'running') {
          call?.progress?.(Math.round(job.progress || 0), `${Math.round(job.progress || 0)}%`)
        } else if (job.status === 'done') {
          if (!settled) {
            settled = true
            resolve(job)
          }
        } else if (job.status === 'failed' || job.status === 'cancelled') {
          if (!settled) {
            settled = true
            reject(new Error(job.error || `Job ${job.status}`))
          }
        }
        // Terminal: do NOT close here. The server sends this final event then ends
        // the response, so the SSE request completes normally (200); onerror closes
        // the stream afterwards to prevent reconnection.
      } catch {}
    }

    es.onerror = () => {
      // Fires once the server has ended the stream (or on a real drop). Close here
      // so a normally-completed SSE request is not turned into an aborted one.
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

export async function registerAppActions({ getSelectedMediaId, refreshState, showJobResult }) {
  let actionsApi = null
  try {
    const spec = 'acde:' + 'actions'
    const mod = await import(spec)
    actionsApi = mod.actions || mod.default || null
  } catch {
    return
  }
  if (!actionsApi || typeof actionsApi.handle !== 'function') return

  const pickMediaId = (args) => {
    if (args && typeof args.mediaId === 'string' && args.mediaId.trim()) return args.mediaId.trim()
    return getSelectedMediaId()
  }

  actionsApi.handle('probe_media', async (args) => {
    const mediaId = pickMediaId(args)
    if (!mediaId) return { error: { code: 'no_media', message: 'No media file selected or specified' } }
    const res = await fetch('/api/state')
    const data = await res.json()
    const media = (data.mediaFiles || []).find((m) => m.id === mediaId)
    if (!media) return { error: { code: 'not_found', message: `Media not found: ${mediaId}` } }
    return {
      ok: true,
      output: {
        mediaId: media.id,
        name: media.name,
        duration: media.duration,
        width: media.width,
        height: media.height,
        videoCodec: media.videoCodec,
        audioCodec: media.audioCodec,
        formatName: media.formatName,
      },
    }
  })

  actionsApi.handle('transcode_video', async (args, call) => {
    const mediaId = pickMediaId(args)
    if (!mediaId) return { error: { code: 'no_media', message: 'No media file selected or specified' } }
    const format = typeof args?.format === 'string' ? args.format : 'mp4'
    const quality = typeof args?.quality === 'string' ? args.quality : 'medium'
    const res = await fetch('/api/jobs/transcode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mediaId, format, quality }),
    })
    const payload = await res.json()
    if (!res.ok || !payload.ok) {
      return { error: { code: 'failed', message: payload.error || 'Failed to start transcode' } }
    }
    try {
      const done = await waitForJobCompletion(payload.job.id, call)
      await refreshState()
      showJobResult(done)
      return {
        ok: true,
        output: {
          jobId: done.id,
          outputName: done.outputName,
          outputSize: done.outputSize,
          outputMime: done.outputMime,
        },
      }
    } catch (err) {
      return { error: { code: 'failed', message: err instanceof Error ? err.message : String(err) } }
    }
  })

  actionsApi.handle('trim_video', async (args, call) => {
    const mediaId = pickMediaId(args)
    if (!mediaId) return { error: { code: 'no_media', message: 'No media file selected or specified' } }
    const startSec = Number(args?.startSec ?? 0)
    const endSec = Number(args?.endSec ?? 0)
    const res = await fetch('/api/jobs/trim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mediaId, startSec, endSec }),
    })
    const payload = await res.json()
    if (!res.ok || !payload.ok) {
      return { error: { code: 'failed', message: payload.error || 'Failed to start trim' } }
    }
    try {
      const done = await waitForJobCompletion(payload.job.id, call)
      await refreshState()
      showJobResult(done)
      return {
        ok: true,
        output: {
          jobId: done.id,
          outputName: done.outputName,
          outputSize: done.outputSize,
        },
      }
    } catch (err) {
      return { error: { code: 'failed', message: err instanceof Error ? err.message : String(err) } }
    }
  })

  actionsApi.handle('extract_mp3', async (args, call) => {
    const mediaId = pickMediaId(args)
    if (!mediaId) return { error: { code: 'no_media', message: 'No media file selected or specified' } }
    const bitrateKbps = Number(args?.bitrateKbps ?? 192)
    const res = await fetch('/api/jobs/extract-audio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mediaId, bitrateKbps }),
    })
    const payload = await res.json()
    if (!res.ok || !payload.ok) {
      return { error: { code: 'failed', message: payload.error || 'Failed to start MP3 extraction' } }
    }
    try {
      const done = await waitForJobCompletion(payload.job.id, call)
      await refreshState()
      showJobResult(done)
      return {
        ok: true,
        output: {
          jobId: done.id,
          outputName: done.outputName,
          outputSize: done.outputSize,
        },
      }
    } catch (err) {
      return { error: { code: 'failed', message: err instanceof Error ? err.message : String(err) } }
    }
  })
}
