import { existsSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import {
  buildCompressArgs,
  buildExtractAudioArgs,
  buildGifArgs,
  buildMuteArgs,
  buildSnapshotArgs,
  buildTranscodeArgs,
  buildTrimArgs,
  cancelFfmpegJob,
  cleanupAllProcesses,
  getAvailableEncoders,
  getMimeForExtension,
  probeMedia,
  resolveBinaries,
  runFfmpegJob,
} from './ffmpeg'
import {
  DATA_DIR,
  OUTPUTS_DIR,
  UPLOADS_DIR,
  deleteAllJobs,
  deleteJob,
  deleteMedia,
  getJob,
  getMedia,
  getSettings,
  insertJob,
  insertMedia,
  listJobs,
  listMedia,
  updateJob,
  updateSettings,
  type JobRecord,
  type JobType,
} from './store'

type JobListener = (job: JobRecord) => void
const jobListeners = new Map<string, Set<JobListener>>()

function emitJob(job: JobRecord): void {
  const listeners = jobListeners.get(job.id)
  if (!listeners) return
  for (const cb of listeners) {
    try {
      cb(job)
    } catch {}
  }
}

function subscribeJob(jobId: string, cb: JobListener): () => void {
  let set = jobListeners.get(jobId)
  if (!set) {
    set = new Set()
    jobListeners.set(jobId, set)
  }
  set.add(cb)
  return () => {
    set?.delete(cb)
    if (set && set.size === 0) jobListeners.delete(jobId)
  }
}

function safeBaseName(rawName: string): string {
  const base = path.basename(rawName || 'video.mp4').replace(/[^\w.\-\u4e00-\u9fa5]+/g, '_')
  return base || 'media.bin'
}

function safeUnlinkInDataDir(targetPath: string): void {
  if (!targetPath) return
  const resolved = path.resolve(targetPath)
  if (!resolved.startsWith(DATA_DIR + path.sep)) return
  try {
    if (existsSync(resolved)) rmSync(resolved, { force: true })
  } catch {}
}

function jsonError(message: string, status = 400): Response {
  return Response.json({ ok: false, error: message }, { status })
}

async function createAndRunJob(opts: {
  mediaId: string
  type: JobType
  params: Record<string, unknown>
  outputExt: string
  targetDurationSec: number
  buildArgs: (outputPath: string) => Promise<string[]> | string[]
}): Promise<JobRecord> {
  const media = getMedia(opts.mediaId)
  if (!media) throw new Error('Media file not found')

  const jobId = crypto.randomUUID()
  const baseStem = path.parse(media.name).name || 'output'
  const outputName = `${baseStem}_${opts.type}_${jobId.slice(0, 6)}.${opts.outputExt}`
  const outputPath = path.join(OUTPUTS_DIR, `${jobId}_${outputName}`)
  const outputMime = getMimeForExtension(opts.outputExt)
  const now = Date.now()

  const job = insertJob({
    id: jobId,
    mediaId: media.id,
    type: opts.type,
    paramsJson: JSON.stringify(opts.params),
    status: 'running',
    progress: 0,
    speed: '',
    outTimeSec: 0,
    outputPath,
    outputName,
    outputSize: 0,
    outputMime,
    error: '',
    createdAt: now,
    updatedAt: now,
  })
  emitJob(job)

  queueMicrotask(async () => {
    try {
      const args = await opts.buildArgs(outputPath)
      await runFfmpegJob(jobId, args, opts.targetDurationSec, (snap) => {
        const updated = updateJob(jobId, {
          progress: snap.progress,
          speed: snap.speed,
          outTimeSec: snap.outTimeSec,
        })
        if (updated) emitJob(updated)
      })
      const size = existsSync(outputPath) ? statSync(outputPath).size : 0
      const done = updateJob(jobId, {
        status: 'done',
        progress: 100,
        outTimeSec: opts.targetDurationSec,
        outputSize: size,
      })
      if (done) emitJob(done)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      safeUnlinkInDataDir(outputPath)
      const isCancelled = msg === 'CANCELLED'
      const failed = updateJob(jobId, {
        status: isCancelled ? 'cancelled' : 'failed',
        error: isCancelled ? 'Cancelled by user' : msg,
      })
      if (failed) emitJob(failed)
    }
  })

  return job
}

function serveMediaRange(request: Request, filePath: string, fileName: string, mimeType: string, forceDownload: boolean): Response {
  if (!existsSync(filePath)) return jsonError('File not found on disk', 404)
  const file = Bun.file(filePath)
  const total = file.size
  const headers: Record<string, string> = {
    'Content-Type': mimeType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
  }
  if (forceDownload) {
    headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`
  }

  const rangeHeader = request.headers.get('range')
  if (!rangeHeader) {
    headers['Content-Length'] = String(total)
    return new Response(file, { status: 200, headers })
  }

  const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/)
  if (!match) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } })
  }

  let start = match[1] ? Number(match[1]) : 0
  let end = match[2] ? Number(match[2]) : total - 1
  if (!match[1] && match[2]) {
    start = Math.max(0, total - Number(match[2]))
    end = total - 1
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || end < start) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } })
  }
  end = Math.min(end, total - 1)

  headers['Content-Range'] = `bytes ${start}-${end}/${total}`
  headers['Content-Length'] = String(end - start + 1)
  return new Response(file.slice(start, end + 1), { status: 206, headers })
}

async function handleApi(request: Request, url: URL): Promise<Response> {
  const { pathname } = url
  const method = request.method

  if (method === 'GET' && pathname === '/api/health') {
    const bins = resolveBinaries()
    const encoders = [...(await getAvailableEncoders())].filter((e) =>
      ['libopenh264', 'libx264', 'mpeg4', 'aac', 'libmp3lame', 'libvpx', 'libvpx-vp9', 'libopus', 'libvorbis'].includes(e),
    )
    return Response.json({
      ok: true,
      platform: process.platform,
      arch: process.arch,
      dataDir: DATA_DIR,
      binarySource: bins.source,
      encoders,
    })
  }

  if (method === 'GET' && pathname === '/api/state') {
    return Response.json({
      ok: true,
      settings: getSettings(),
      mediaFiles: listMedia(),
      jobs: listJobs(),
    })
  }

  if (method === 'PUT' && pathname === '/api/settings') {
    const body = (await request.json()) as Record<string, unknown>
    const settings = updateSettings(body)
    return Response.json({ ok: true, settings })
  }

  if (method === 'POST' && pathname === '/api/media/upload') {
    const contentType = request.headers.get('content-type') || ''
    const mediaId = crypto.randomUUID()
    let originalName = 'video.mp4'
    let destPath = ''

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData()
      const file = form.get('file')
      if (!(file instanceof File)) return jsonError('Missing file field', 400)
      originalName = safeBaseName(file.name || 'video.mp4')
      destPath = path.join(UPLOADS_DIR, `${mediaId}_${originalName}`)
      await Bun.write(destPath, file)
    } else {
      const rawHeaderName = request.headers.get('x-file-name') || 'video.mp4'
      let decodedName = rawHeaderName
      try {
        decodedName = decodeURIComponent(rawHeaderName)
      } catch {}
      originalName = safeBaseName(decodedName)
      destPath = path.join(UPLOADS_DIR, `${mediaId}_${originalName}`)
      if (!request.body) return jsonError('Empty upload body', 400)
      await Bun.write(destPath, request)
    }

    try {
      const probe = await probeMedia(destPath)
      const size = statSync(destPath).size
      if (!probe.videoCodec && !probe.audioCodec) {
        safeUnlinkInDataDir(destPath)
        return jsonError('Unsupported or unreadable media file', 400)
      }
      const media = insertMedia({
        id: mediaId,
        name: originalName,
        path: destPath,
        size,
        duration: probe.duration,
        width: probe.width,
        height: probe.height,
        videoCodec: probe.videoCodec,
        audioCodec: probe.audioCodec,
        formatName: probe.formatName,
        bitrate: probe.bitrate,
        fps: probe.fps,
        createdAt: Date.now(),
      })
      updateSettings({ lastSelectedMediaId: media.id })
      return Response.json({ ok: true, media })
    } catch (err) {
      safeUnlinkInDataDir(destPath)
      return jsonError(err instanceof Error ? err.message : 'Failed to probe media file', 400)
    }
  }

  const fromJobMatch = pathname.match(/^\/api\/media\/from-job\/([^/]+)$/)
  if (method === 'POST' && fromJobMatch) {
    const job = getJob(fromJobMatch[1])
    if (!job || job.status !== 'done' || !existsSync(job.outputPath)) {
      return jsonError('Completed job output not found', 404)
    }
    const mediaId = crypto.randomUUID()
    const destPath = path.join(UPLOADS_DIR, `${mediaId}_${safeBaseName(job.outputName)}`)
    await Bun.write(destPath, Bun.file(job.outputPath))
    const probe = await probeMedia(destPath)
    const size = statSync(destPath).size
    const media = insertMedia({
      id: mediaId,
      name: job.outputName,
      path: destPath,
      size,
      duration: probe.duration,
      width: probe.width,
      height: probe.height,
      videoCodec: probe.videoCodec,
      audioCodec: probe.audioCodec,
      formatName: probe.formatName,
      bitrate: probe.bitrate,
      fps: probe.fps,
      createdAt: Date.now(),
    })
    updateSettings({ lastSelectedMediaId: media.id })
    return Response.json({ ok: true, media })
  }

  const mediaMatch = pathname.match(/^\/api\/media\/([^/]+)$/)
  if (method === 'DELETE' && mediaMatch) {
    const media = getMedia(mediaMatch[1])
    if (!media) return jsonError('Media not found', 404)
    safeUnlinkInDataDir(media.path)
    deleteMedia(media.id)
    const settings = getSettings()
    if (settings.lastSelectedMediaId === media.id) {
      const remaining = listMedia()
      updateSettings({ lastSelectedMediaId: remaining[0]?.id || '' })
    }
    return Response.json({ ok: true })
  }

  if (method === 'POST' && pathname === '/api/jobs/transcode') {
    const body = (await request.json()) as { mediaId?: string; format?: string; quality?: string }
    const media = body.mediaId ? getMedia(body.mediaId) : null
    if (!media) return jsonError('Media file not found', 404)
    if (!media.videoCodec) return jsonError('Selected file has no video stream', 400)
    const format =
      body.format === 'webm' || body.format === 'mov' || body.format === 'mkv' || body.format === 'mp4'
        ? body.format
        : 'mp4'
    const quality =
      body.quality === 'copy'
        ? 'copy'
        : body.quality === 'high'
          ? 'high'
          : body.quality === 'low' || body.quality === 'small'
            ? 'low'
            : 'medium'

    const job = await createAndRunJob({
      mediaId: media.id,
      type: 'transcode',
      params: { format, quality },
      outputExt: format,
      targetDurationSec: media.duration,
      buildArgs: (outputPath) =>
        buildTranscodeArgs({ inputPath: media.path, outputPath, format, quality, hasAudio: Boolean(media.audioCodec) }),
    })
    return Response.json({ ok: true, job })
  }

  if (method === 'POST' && pathname === '/api/jobs/trim') {
    const body = (await request.json()) as { mediaId?: string; startSec?: number; endSec?: number; mode?: string; trimMode?: string }
    const media = body.mediaId ? getMedia(body.mediaId) : null
    if (!media) return jsonError('Media file not found', 404)
    if (!media.videoCodec) return jsonError('Selected file has no video stream', 400)
    const startSec = Number(body.startSec)
    const endSec = Number(body.endSec)
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 || endSec <= startSec) {
      return jsonError('Invalid start/end timestamps', 400)
    }
    if (media.duration > 0 && startSec >= media.duration) {
      return jsonError('Start time exceeds media duration', 400)
    }
    const clampedEnd = media.duration > 0 ? Math.min(endSec, media.duration) : endSec
    const segDur = clampedEnd - startSec
    const mode = body.mode === 'fast' || body.trimMode === 'fast' ? 'fast' : 'accurate'

    const job = await createAndRunJob({
      mediaId: media.id,
      type: 'trim',
      params: { startSec, endSec: clampedEnd, mode },
      outputExt: 'mp4',
      targetDurationSec: segDur,
      buildArgs: (outputPath) =>
        buildTrimArgs({
          inputPath: media.path,
          outputPath,
          startSec,
          endSec: clampedEnd,
          hasAudio: Boolean(media.audioCodec),
          mode,
        }),
    })
    return Response.json({ ok: true, job })
  }

  if (method === 'POST' && pathname === '/api/jobs/extract-audio') {
    const body = (await request.json()) as {
      mediaId?: string
      bitrateKbps?: number | string
      sampleRate?: number | string
      startSec?: number
      endSec?: number
    }
    const media = body.mediaId ? getMedia(body.mediaId) : null
    if (!media) return jsonError('Media file not found', 404)
    if (!media.audioCodec) return jsonError('Selected file contains no audio track', 400)
    const rawBr = parseInt(String(body.bitrateKbps ?? 192), 10)
    const bitrateKbps: 128 | 192 | 320 = rawBr === 128 || rawBr === 320 ? rawBr : 192
    const sampleRate: 44100 | 48000 = Number(body.sampleRate) === 48000 ? 48000 : 44100
    const rawStart = body.startSec !== undefined ? Number(body.startSec) : undefined
    const rawEnd = body.endSec !== undefined ? Number(body.endSec) : undefined
    const hasRange =
      typeof rawStart === 'number' &&
      typeof rawEnd === 'number' &&
      Number.isFinite(rawStart) &&
      Number.isFinite(rawEnd) &&
      rawStart >= 0 &&
      rawEnd > rawStart
    const clampedEnd = hasRange && media.duration > 0 ? Math.min(rawEnd!, media.duration) : rawEnd
    const targetDur = hasRange && clampedEnd! > rawStart! ? clampedEnd! - rawStart! : media.duration

    const job = await createAndRunJob({
      mediaId: media.id,
      type: 'extract_audio',
      params: { bitrateKbps, sampleRate, ...(hasRange ? { startSec: rawStart, endSec: clampedEnd } : {}) },
      outputExt: 'mp3',
      targetDurationSec: targetDur,
      buildArgs: (outputPath) =>
        buildExtractAudioArgs({
          inputPath: media.path,
          outputPath,
          bitrateKbps,
          sampleRate,
          startSec: hasRange ? rawStart : undefined,
          endSec: hasRange ? clampedEnd : undefined,
        }),
    })
    return Response.json({ ok: true, job })
  }

  if (method === 'POST' && pathname === '/api/jobs/compress') {
    const body = (await request.json()) as { mediaId?: string; scale?: string; quality?: string; crf?: number }
    const media = body.mediaId ? getMedia(body.mediaId) : null
    if (!media) return jsonError('Media file not found', 404)
    if (!media.videoCodec) return jsonError('Selected file has no video stream', 400)
    const rawScale = body.scale === 'orig' ? 'original' : body.scale
    const scale =
      rawScale === '1080' || rawScale === '720' || rawScale === '480' || rawScale === 'original'
        ? rawScale
        : '720'
    const quality =
      body.quality === 'high'
        ? 'high'
        : body.quality === 'low' || body.quality === 'small'
          ? 'low'
          : 'medium'
    const rawCrf = body.crf !== undefined ? Number(body.crf) : undefined
    const crf = typeof rawCrf === 'number' && Number.isFinite(rawCrf) ? Math.max(18, Math.min(32, Math.round(rawCrf))) : undefined

    const job = await createAndRunJob({
      mediaId: media.id,
      type: 'compress',
      params: { scale, quality, ...(crf !== undefined ? { crf } : {}), originalSize: media.size },
      outputExt: 'mp4',
      targetDurationSec: media.duration,
      buildArgs: (outputPath) =>
        buildCompressArgs({
          inputPath: media.path,
          outputPath,
          scale,
          quality,
          crf,
          hasAudio: Boolean(media.audioCodec),
        }),
    })
    return Response.json({ ok: true, job })
  }

  if (method === 'POST' && pathname === '/api/jobs/gif') {
    const body = (await request.json()) as {
      mediaId?: string
      startSec?: number
      endSec?: number
      durationSec?: number
      fps?: number
      width?: number
    }
    const media = body.mediaId ? getMedia(body.mediaId) : null
    if (!media) return jsonError('Media file not found', 404)
    if (!media.videoCodec) return jsonError('Selected file has no video stream', 400)
    const startSec = Math.max(0, Number(body.startSec || 0))
    const rawDuration =
      body.durationSec !== undefined
        ? Number(body.durationSec)
        : body.endSec !== undefined && Number(body.endSec) > startSec
          ? Number(body.endSec) - startSec
          : 3
    const durationSec = Math.min(30, Math.max(0.5, Number.isFinite(rawDuration) ? rawDuration : 3))
    const rawFps = Number(body.fps)
    const fps = rawFps === 8 || rawFps === 10 || rawFps === 15 || rawFps === 24 ? rawFps : 15
    const rawWidth = Number(body.width)
    const width = rawWidth === 320 || rawWidth === 480 || rawWidth === 640 || rawWidth === 800 ? rawWidth : 480

    const job = await createAndRunJob({
      mediaId: media.id,
      type: 'gif',
      params: { startSec, durationSec, fps, width },
      outputExt: 'gif',
      targetDurationSec: durationSec,
      buildArgs: (outputPath) => buildGifArgs({ inputPath: media.path, outputPath, startSec, durationSec, fps, width }),
    })
    return Response.json({ ok: true, job })
  }

  if (method === 'POST' && pathname === '/api/jobs/snapshot') {
    const body = (await request.json()) as { mediaId?: string; timeSec?: number }
    const media = body.mediaId ? getMedia(body.mediaId) : null
    if (!media) return jsonError('Media file not found', 404)
    if (!media.videoCodec) return jsonError('Selected file has no video stream', 400)
    const timeSec = Math.max(0, Math.min(media.duration > 0.1 ? media.duration - 0.05 : 0, Number(body.timeSec || 0)))

    const job = await createAndRunJob({
      mediaId: media.id,
      type: 'snapshot',
      params: { timeSec },
      outputExt: 'png',
      targetDurationSec: 0.1,
      buildArgs: (outputPath) => buildSnapshotArgs({ inputPath: media.path, outputPath, timeSec }),
    })
    return Response.json({ ok: true, job })
  }

  if (method === 'POST' && pathname === '/api/jobs/mute') {
    const body = (await request.json()) as { mediaId?: string; format?: string }
    const media = body.mediaId ? getMedia(body.mediaId) : null
    if (!media) return jsonError('Media file not found', 404)
    if (!media.videoCodec) return jsonError('Selected file has no video stream', 400)
    const modeFormat = body.format === 'same' ? 'same' : 'mp4'
    const origExt = path.extname(media.name).slice(1).toLowerCase()
    const validExt = ['mp4', 'webm', 'mov', 'mkv'].includes(origExt) ? origExt : 'mp4'
    const outputExt = modeFormat === 'same' ? validExt : 'mp4'
    const canCopy =
      modeFormat === 'same' ||
      media.formatName.includes('mp4') ||
      media.formatName.includes('mov') ||
      media.formatName.includes('matroska')

    const job = await createAndRunJob({
      mediaId: media.id,
      type: 'mute',
      params: { format: modeFormat },
      outputExt,
      targetDurationSec: media.duration,
      buildArgs: (outputPath) => buildMuteArgs({ inputPath: media.path, outputPath, canStreamCopy: canCopy, outputExt }),
    })
    return Response.json({ ok: true, job })
  }

  const cancelMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/cancel$/)
  if (method === 'POST' && cancelMatch) {
    const job = getJob(cancelMatch[1])
    if (!job) return jsonError('Job not found', 404)
    const killed = cancelFfmpegJob(job.id)
    if (!killed && job.status === 'running') {
      const updated = updateJob(job.id, { status: 'cancelled', error: 'Cancelled by user' })
      if (updated) emitJob(updated)
    }
    return Response.json({ ok: true })
  }

  const eventsMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/events$/)
  if (method === 'GET' && eventsMatch) {
    const job = getJob(eventsMatch[1])
    if (!job) return jsonError('Job not found', 404)

    const encoder = new TextEncoder()
    let unsubscribe: (() => void) | null = null
    let timer: ReturnType<typeof setInterval> | null = null

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (payload: JobRecord) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`))
          if (payload.status === 'done' || payload.status === 'failed' || payload.status === 'cancelled') {
            if (timer) clearInterval(timer)
            unsubscribe?.()
            try {
              controller.close()
            } catch {}
          }
        }

        send(job)
        if (job.status === 'running' || job.status === 'queued') {
          unsubscribe = subscribeJob(job.id, send)
          timer = setInterval(() => {
            try {
              controller.enqueue(encoder.encode(': ping\n\n'))
            } catch {}
          }, 15000)
        }
      },
      cancel() {
        if (timer) clearInterval(timer)
        unsubscribe?.()
      },
    })

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    })
  }

  if (method === 'DELETE' && pathname === '/api/jobs') {
    for (const job of listJobs()) {
      if (job.status === 'running') cancelFfmpegJob(job.id)
      safeUnlinkInDataDir(job.outputPath)
    }
    deleteAllJobs()
    return Response.json({ ok: true })
  }

  const jobMatch = pathname.match(/^\/api\/jobs\/([^/]+)$/)
  if (jobMatch) {
    if (method === 'GET') {
      const job = getJob(jobMatch[1])
      return job ? Response.json({ ok: true, job }) : jsonError('Job not found', 404)
    }
    if (method === 'DELETE') {
      const job = getJob(jobMatch[1])
      if (!job) return jsonError('Job not found', 404)
      if (job.status === 'running') cancelFfmpegJob(job.id)
      safeUnlinkInDataDir(job.outputPath)
      deleteJob(job.id)
      return Response.json({ ok: true })
    }
  }

  const fileMatch = pathname.match(/^\/api\/files\/(media|job)\/([^/]+)$/)
  if (method === 'GET' && fileMatch) {
    const [, kind, id] = fileMatch
    const forceDownload = url.searchParams.get('download') === '1'
    if (kind === 'media') {
      const media = getMedia(id)
      if (!media) return jsonError('Media not found', 404)
      const ext = path.extname(media.name).slice(1)
      return serveMediaRange(request, media.path, media.name, getMimeForExtension(ext), forceDownload)
    }
    const job = getJob(id)
    if (!job || job.status !== 'done') return jsonError('Job output unavailable', 404)
    return serveMediaRange(request, job.outputPath, job.outputName, job.outputMime, forceDownload)
  }

  return jsonError('Not found', 404)
}

const port = Number(process.env.PORT || 38421)

const server = Bun.serve({
  port,
  maxRequestBodySize: 1024 * 1024 * 1024 * 2,
  async fetch(request) {
    const url = new URL(request.url)
    try {
      if (url.pathname.startsWith('/api/')) {
        return await handleApi(request, url)
      }
      return jsonError('Not found', 404)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Internal server error'
      return jsonError(message, 500)
    }
  },
})

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    cleanupAllProcesses()
    server.stop(true)
    process.exit(0)
  })
}

console.log(`FFmpeg backend listening on port ${server.port} (dataDir=${DATA_DIR})`)
