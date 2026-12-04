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

  const noMedia = () => ({ error: { code: 'no_media', message: 'No media file selected or specified' } })

  // POST JSON to a backend endpoint; returns { ok:true, payload } or { ok:false, error }.
  const postJson = async (endpoint, body) => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    let payload = null
    try {
      payload = await res.json()
    } catch {}
    if (!res.ok || !payload || !payload.ok) {
      return { ok: false, error: (payload && payload.error) || `Request failed (${res.status})` }
    }
    return { ok: true, payload }
  }

  // Wait for a started job to finish, refresh UI state, and return the final job.
  const runStartedJob = async (payload, call) => {
    const done = await waitForJobCompletion(payload.job.id, call)
    await refreshState()
    showJobResult(done)
    return done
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

  actionsApi.handle('compress_video', async (args, call) => {
    const mediaId = pickMediaId(args)
    if (!mediaId) return noMedia()
    const body = { mediaId }
    if (typeof args?.scale === 'string') body.scale = args.scale
    if (args?.crf !== undefined) body.crf = Number(args.crf)
    if (typeof args?.quality === 'string') body.quality = args.quality
    const r = await postJson('/api/jobs/compress', body)
    if (!r.ok) return { error: { code: 'failed', message: r.error } }
    try {
      const done = await runStartedJob(r.payload, call)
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

  actionsApi.handle('extract_frame', async (args, call) => {
    const mediaId = pickMediaId(args)
    if (!mediaId) return noMedia()
    const body = { mediaId }
    if (args?.timeSec !== undefined) body.timeSec = Number(args.timeSec)
    const r = await postJson('/api/jobs/snapshot', body)
    if (!r.ok) return { error: { code: 'failed', message: r.error } }
    try {
      const done = await runStartedJob(r.payload, call)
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

  actionsApi.handle('make_gif', async (args, call) => {
    const mediaId = pickMediaId(args)
    if (!mediaId) return noMedia()
    const body = { mediaId }
    if (args?.startSec !== undefined) body.startSec = Number(args.startSec)
    if (args?.durationSec !== undefined) body.durationSec = Number(args.durationSec)
    if (args?.fps !== undefined) body.fps = Number(args.fps)
    if (args?.width !== undefined) body.width = Number(args.width)
    const r = await postJson('/api/jobs/gif', body)
    if (!r.ok) return { error: { code: 'failed', message: r.error } }
    try {
      const done = await runStartedJob(r.payload, call)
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

  actionsApi.handle('mute_video', async (args, call) => {
    const mediaId = pickMediaId(args)
    if (!mediaId) return noMedia()
    const fmt = args?.outputExt === 'same' || args?.format === 'same' ? 'same' : 'mp4'
    const r = await postJson('/api/jobs/mute', { mediaId, format: fmt })
    if (!r.ok) return { error: { code: 'failed', message: r.error } }
    try {
      const done = await runStartedJob(r.payload, call)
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

  actionsApi.handle('list_history', async () => {
    const res = await fetch('/api/state')
    const data = await res.json()
    const jobs = (data.jobs || []).map((j) => ({
      id: j.id,
      type: j.type,
      status: j.status,
      outputName: j.outputName,
      outputSize: j.outputSize,
      outputMime: j.outputMime,
      createdAt: j.createdAt,
    }))
    return { ok: true, output: { count: jobs.length, jobs } }
  })

  actionsApi.handle('delete_artifact', async (args) => {
    const artifactId = typeof args?.artifactId === 'string' ? args.artifactId.trim() : ''
    const name = typeof args?.name === 'string' ? args.name.trim() : ''
    if (!artifactId && !name) {
      return { error: { code: 'invalid_args', message: 'Provide artifactId or name' } }
    }
    const st = await (await fetch('/api/state')).json()
    const jobs = st.jobs || []
    const job = artifactId ? jobs.find((j) => j.id === artifactId) : jobs.find((j) => j.outputName === name)
    if (!job) return { error: { code: 'not_found', message: 'Artifact not found' } }
    const res = await fetch(`/api/jobs/${encodeURIComponent(job.id)}`, { method: 'DELETE' })
    let payload = {}
    try {
      payload = await res.json()
    } catch {}
    if (!res.ok || !payload.ok) {
      return { error: { code: 'failed', message: payload.error || 'Delete failed' } }
    }
    await refreshState()
    return { ok: true, output: { deleted: true, id: job.id, outputName: job.outputName } }
  })

  actionsApi.handle('clear_history', async () => {
    const st = await (await fetch('/api/state')).json()
    const before = (st.jobs || []).length
    const res = await fetch('/api/jobs', { method: 'DELETE' })
    let payload = {}
    try {
      payload = await res.json()
    } catch {}
    if (!res.ok || !payload.ok) {
      return { error: { code: 'failed', message: payload.error || 'Clear failed' } }
    }
    await refreshState()
    return { ok: true, output: { cleared: before } }
  })

  actionsApi.handle('get_settings', async () => {
    const st = await (await fetch('/api/state')).json()
    return { ok: true, output: st.settings }
  })

  actionsApi.handle('set_settings', async (args) => {
    const body = {}
    if (typeof args?.defaultFormat === 'string') body.defaultFormat = args.defaultFormat
    if (typeof args?.defaultQuality === 'string') body.defaultQuality = args.defaultQuality
    if (Object.keys(body).length === 0) {
      return { error: { code: 'invalid_args', message: 'Provide defaultFormat and/or defaultQuality' } }
    }
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    let payload = {}
    try {
      payload = await res.json()
    } catch {}
    if (!res.ok || !payload.ok) {
      return { error: { code: 'failed', message: payload.error || 'Update failed' } }
    }
    await refreshState()
    return { ok: true, output: payload.settings }
  })

  actionsApi.handle('cancel_job', async (args) => {
    const jobId = typeof args?.jobId === 'string' ? args.jobId.trim() : ''
    if (!jobId) return { error: { code: 'invalid_args', message: 'jobId is required' } }
    const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' })
    let payload = {}
    try {
      payload = await res.json()
    } catch {}
    if (!res.ok || !payload.ok) {
      return { error: { code: 'failed', message: payload.error || 'Cancel failed' } }
    }
    await refreshState()
    return { ok: true, output: { jobId, cancelled: true } }
  })

  actionsApi.handle('batch_transcode', async (args, call) => {
    const mediaIds = Array.isArray(args?.mediaIds)
      ? args.mediaIds.filter((x) => typeof x === 'string' && x.trim())
      : []
    if (mediaIds.length === 0) {
      return { error: { code: 'invalid_args', message: 'mediaIds must be a non-empty array of media ids' } }
    }
    const format = typeof args?.format === 'string' ? args.format : 'mp4'
    const quality = typeof args?.quality === 'string' ? args.quality : 'medium'
    const results = []
    for (let i = 0; i < mediaIds.length; i++) {
      const mid = mediaIds[i]
      call?.progress?.(Math.round((i / mediaIds.length) * 100), `${i}/${mediaIds.length} started`)
      const r = await postJson('/api/jobs/transcode', { mediaId: mid, format, quality })
      if (!r.ok) {
        results.push({ mediaId: mid, ok: false, error: r.error })
        continue
      }
      try {
        const done = await runStartedJob(r.payload, call)
        results.push({
          mediaId: mid,
          ok: true,
          jobId: done.id,
          outputName: done.outputName,
          outputSize: done.outputSize,
          outputMime: done.outputMime,
        })
      } catch (err) {
        results.push({ mediaId: mid, ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    }
    call?.progress?.(100, 'done')
    return { ok: true, output: { count: results.length, results } }
  })
}
