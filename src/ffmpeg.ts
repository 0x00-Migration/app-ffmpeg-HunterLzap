import { existsSync } from 'node:fs'
import path from 'node:path'

export interface BinaryPaths {
  ffmpeg: string
  ffprobe: string
  libDir: string | null
  source: 'bundled' | 'env' | 'system'
}

export interface ProbeResult {
  duration: number
  width: number
  height: number
  videoCodec: string
  audioCodec: string
  formatName: string
  bitrate: number
  fps: number
}

export interface ProgressSnapshot {
  progress: number
  speed: string
  outTimeSec: number
}

const activeProcs = new Map<string, Bun.Subprocess>()
const cancelledJobs = new Set<string>()
let cachedPaths: BinaryPaths | null = null
let cachedEncoders: Set<string> | null = null

export function resolveBinaries(): BinaryPaths {
  if (cachedPaths) return cachedPaths

  if (process.platform === 'linux') {
    const candidates = [
      // Packaged (acdev build/install): backend entry runs at <pkg>/backend/src/server.js,
      // the bundled web assets (incl. public/) land at <pkg>/web/bin/linux-x64.
      path.resolve(import.meta.dir, '../../web/bin/linux-x64'),
      // Dev on Linux: backend entry runs from project src/, binaries live in project public/.
      path.resolve(import.meta.dir, '../public/bin/linux-x64'),
      path.resolve(import.meta.dir, '../../public/bin/linux-x64'),
      // Legacy/alternate layouts kept as fallbacks.
      path.resolve(import.meta.dir, '../web/bin/linux-x64'),
      path.resolve(import.meta.dir, './web/bin/linux-x64'),
      path.resolve(import.meta.dir, '../vendor/ffmpeg-linux-x64'),
    ]
    for (const root of candidates) {
      const ffmpeg = path.join(root, 'bin', 'ffmpeg')
      const ffprobe = path.join(root, 'bin', 'ffprobe')
      const libDir = path.join(root, 'lib')
      if (existsSync(ffmpeg) && existsSync(ffprobe)) {
        cachedPaths = {
          ffmpeg,
          ffprobe,
          libDir: existsSync(libDir) ? libDir : null,
          source: 'bundled',
        }
        return cachedPaths
      }
    }
    throw new Error('Bundled Linux x86_64 ffmpeg/ffprobe binaries not found in package')
  }

  // Local macOS development fallback; production acceptance runs on Linux x86_64.
  if (process.env.FFMPEG_BIN && process.env.FFPROBE_BIN) {
    cachedPaths = {
      ffmpeg: process.env.FFMPEG_BIN,
      ffprobe: process.env.FFPROBE_BIN,
      libDir: null,
      source: 'env',
    }
    return cachedPaths
  }

  const sysFfmpeg = Bun.which('ffmpeg')
  const sysFfprobe = Bun.which('ffprobe')
  if (sysFfmpeg && sysFfprobe) {
    cachedPaths = {
      ffmpeg: sysFfmpeg,
      ffprobe: sysFfprobe,
      libDir: null,
      source: 'system',
    }
    return cachedPaths
  }

  throw new Error('ffmpeg/ffprobe not found on this development host')
}

function buildSubprocessEnv(bins: BinaryPaths): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string') env[k] = v
  }
  if (bins.libDir) {
    env.LD_LIBRARY_PATH = env.LD_LIBRARY_PATH ? `${bins.libDir}:${env.LD_LIBRARY_PATH}` : bins.libDir
  }
  return env
}

export async function getAvailableEncoders(): Promise<Set<string>> {
  if (cachedEncoders) return cachedEncoders
  const bins = resolveBinaries()
  const proc = Bun.spawn([bins.ffmpeg, '-hide_banner', '-encoders'], {
    env: buildSubprocessEnv(bins),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const stdout = await new Response(proc.stdout).text()
  await proc.exited
  const encoders = new Set<string>()
  for (const line of stdout.split('\n')) {
    const match = line.match(/^\s*[VAS\.][F\.][S\.][X\.][B\.][D\.]\s+([a-zA-Z0-9_-]+)/)
    if (match?.[1]) encoders.add(match[1])
  }
  cachedEncoders = encoders
  return encoders
}

function parseFrameRate(raw: unknown): number {
  if (typeof raw !== 'string' || !raw.includes('/')) return 0
  const [numStr, denStr] = raw.split('/')
  const num = Number(numStr)
  const den = Number(denStr)
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return 0
  return Math.round((num / den) * 100) / 100
}

export async function probeMedia(filePath: string): Promise<ProbeResult> {
  const bins = resolveBinaries()
  const proc = Bun.spawn(
    [bins.ffprobe, '-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    {
      env: buildSubprocessEnv(bins),
      stdout: 'pipe',
      stderr: 'pipe',
    },
  )
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (exitCode !== 0) {
    throw new Error(stderr.trim() || `ffprobe failed with exit code ${exitCode}`)
  }

  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string; format_name?: string; bit_rate?: string }
    streams?: Array<{
      codec_type?: string
      codec_name?: string
      width?: number
      height?: number
      avg_frame_rate?: string
      r_frame_rate?: string
      duration?: string
    }>
  }

  const streams = parsed.streams || []
  const videoStream = streams.find((s) => s.codec_type === 'video')
  const audioStream = streams.find((s) => s.codec_type === 'audio')
  const duration = Number(parsed.format?.duration || videoStream?.duration || audioStream?.duration || 0)

  return {
    duration: Number.isFinite(duration) ? Math.round(duration * 1000) / 1000 : 0,
    width: Number(videoStream?.width || 0),
    height: Number(videoStream?.height || 0),
    videoCodec: String(videoStream?.codec_name || ''),
    audioCodec: String(audioStream?.codec_name || ''),
    formatName: String(parsed.format?.format_name || ''),
    bitrate: Number(parsed.format?.bit_rate || 0),
    fps: parseFrameRate(videoStream?.avg_frame_rate || videoStream?.r_frame_rate),
  }
}

export function getMimeForExtension(ext: string): string {
  switch (ext.toLowerCase()) {
    case 'mp4':
      return 'video/mp4'
    case 'webm':
      return 'video/webm'
    case 'mov':
      return 'video/quicktime'
    case 'mkv':
      return 'video/x-matroska'
    case 'mp3':
      return 'audio/mpeg'
    case 'gif':
      return 'image/gif'
    case 'png':
      return 'image/png'
    default:
      return 'application/octet-stream'
  }
}

function pickVideoCodecArgs(
  encoders: Set<string>,
  format: 'mp4' | 'webm' | 'mov' | 'mkv',
  quality: 'high' | 'medium' | 'low',
): string[] {
  if (format === 'webm') {
    const codec = encoders.has('libvpx-vp9') ? 'libvpx-vp9' : encoders.has('libvpx') ? 'libvpx' : 'libvpx-vp9'
    const bitrate = quality === 'high' ? '2600k' : quality === 'low' ? '700k' : '1400k'
    return ['-c:v', codec, '-b:v', bitrate, '-pix_fmt', 'yuv420p']
  }

  if (encoders.has('libopenh264')) {
    const bitrate = quality === 'high' ? '4000k' : quality === 'low' ? '900k' : '2000k'
    return ['-c:v', 'libopenh264', '-b:v', bitrate, '-pix_fmt', 'yuv420p']
  }
  if (encoders.has('libx264')) {
    const crf = quality === 'high' ? '18' : quality === 'low' ? '28' : '23'
    return ['-c:v', 'libx264', '-crf', crf, '-preset', 'veryfast', '-pix_fmt', 'yuv420p']
  }
  const qv = quality === 'high' ? '3' : quality === 'low' ? '10' : '6'
  return ['-c:v', 'mpeg4', '-q:v', qv, '-pix_fmt', 'yuv420p']
}

function pickAudioCodecArgs(encoders: Set<string>, format: 'mp4' | 'webm' | 'mov' | 'mkv'): string[] {
  if (format === 'webm') {
    if (encoders.has('libopus')) return ['-c:a', 'libopus', '-b:a', '128k']
    if (encoders.has('libvorbis')) return ['-c:a', 'libvorbis', '-q:a', '4']
  }
  if (encoders.has('aac')) return ['-c:a', 'aac', '-b:a', '160k']
  return ['-c:a', 'copy']
}

export async function buildTranscodeArgs(opts: {
  inputPath: string
  outputPath: string
  format: 'mp4' | 'webm' | 'mov' | 'mkv'
  quality: 'high' | 'medium' | 'low' | 'copy'
  hasAudio: boolean
}): Promise<string[]> {
  if (opts.quality === 'copy') {
    const args = ['-i', opts.inputPath, '-c:v', 'copy']
    if (opts.hasAudio) args.push('-c:a', 'copy')
    else args.push('-an')
    if (opts.format === 'mp4' || opts.format === 'mov') {
      args.push('-movflags', '+faststart')
    }
    args.push(opts.outputPath)
    return args
  }
  const encoders = await getAvailableEncoders()
  const args = ['-i', opts.inputPath, ...pickVideoCodecArgs(encoders, opts.format, opts.quality)]
  if (opts.hasAudio) {
    args.push(...pickAudioCodecArgs(encoders, opts.format))
  } else {
    args.push('-an')
  }
  if (opts.format === 'mp4' || opts.format === 'mov') {
    args.push('-movflags', '+faststart')
  }
  args.push(opts.outputPath)
  return args
}

export async function buildTrimArgs(opts: {
  inputPath: string
  outputPath: string
  startSec: number
  endSec: number
  hasAudio: boolean
  mode?: 'accurate' | 'fast'
}): Promise<string[]> {
  if (opts.mode === 'fast') {
    const args = [
      '-ss',
      String(opts.startSec),
      '-to',
      String(opts.endSec),
      '-i',
      opts.inputPath,
      '-c:v',
      'copy',
      ...(opts.hasAudio ? ['-c:a', 'copy'] : ['-an']),
      '-movflags',
      '+faststart',
      opts.outputPath,
    ]
    return args
  }
  const encoders = await getAvailableEncoders()
  const duration = Math.max(0.1, opts.endSec - opts.startSec)
  const args = [
    '-ss',
    String(opts.startSec),
    '-i',
    opts.inputPath,
    '-t',
    String(duration),
    ...pickVideoCodecArgs(encoders, 'mp4', 'medium'),
  ]
  if (opts.hasAudio) {
    args.push(...pickAudioCodecArgs(encoders, 'mp4'))
  } else {
    args.push('-an')
  }
  args.push('-movflags', '+faststart', opts.outputPath)
  return args
}

export async function buildExtractAudioArgs(opts: {
  inputPath: string
  outputPath: string
  bitrateKbps: 128 | 192 | 320
  sampleRate?: 44100 | 48000
  startSec?: number
  endSec?: number
}): Promise<string[]> {
  const encoders = await getAvailableEncoders()
  const codec = encoders.has('libmp3lame') ? 'libmp3lame' : 'mp3'
  const sr = opts.sampleRate === 48000 ? 48000 : 44100
  const hasRange =
    typeof opts.startSec === 'number' &&
    typeof opts.endSec === 'number' &&
    Number.isFinite(opts.startSec) &&
    Number.isFinite(opts.endSec) &&
    opts.endSec > opts.startSec
  const args: string[] = []
  if (hasRange) {
    args.push('-ss', String(opts.startSec))
  }
  args.push('-i', opts.inputPath)
  if (hasRange) {
    args.push('-t', String(Math.max(0.1, opts.endSec! - opts.startSec!)))
  }
  args.push('-vn', '-c:a', codec, '-b:a', `${opts.bitrateKbps}k`, '-ar', String(sr), opts.outputPath)
  return args
}

function pickCompressCrfArgs(encoders: Set<string>, crf: number): string[] {
  const clamped = Math.max(18, Math.min(32, Math.round(crf)))
  if (encoders.has('libx264')) {
    return ['-c:v', 'libx264', '-crf', String(clamped), '-preset', 'veryfast', '-pix_fmt', 'yuv420p']
  }
  if (encoders.has('libopenh264')) {
    const kbps = Math.max(350, Math.round(4500 * Math.pow(0.84, clamped - 18)))
    return ['-c:v', 'libopenh264', '-b:v', `${kbps}k`, '-pix_fmt', 'yuv420p']
  }
  const qv = Math.max(2, Math.min(15, Math.round(2 + (clamped - 18) * 0.8)))
  return ['-c:v', 'mpeg4', '-q:v', String(qv), '-pix_fmt', 'yuv420p']
}

export async function buildCompressArgs(opts: {
  inputPath: string
  outputPath: string
  scale: 'original' | '1080' | '720' | '480'
  quality: 'high' | 'medium' | 'low'
  crf?: number
  hasAudio: boolean
}): Promise<string[]> {
  const encoders = await getAvailableEncoders()
  const args = ['-i', opts.inputPath]
  if (opts.scale !== 'original') {
    const targetH = Number(opts.scale)
    args.push('-vf', `scale=-2:'min(ih,${targetH})'`)
  }
  if (typeof opts.crf === 'number' && Number.isFinite(opts.crf)) {
    args.push(...pickCompressCrfArgs(encoders, opts.crf))
  } else {
    args.push(...pickVideoCodecArgs(encoders, 'mp4', opts.quality))
  }
  const lowAudio = typeof opts.crf === 'number' ? opts.crf >= 28 : opts.quality === 'low'
  if (opts.hasAudio) {
    args.push('-c:a', encoders.has('aac') ? 'aac' : 'copy', '-b:a', lowAudio ? '96k' : '128k')
  } else {
    args.push('-an')
  }
  args.push('-movflags', '+faststart', opts.outputPath)
  return args
}

export function buildGifArgs(opts: {
  inputPath: string
  outputPath: string
  startSec: number
  durationSec: number
  fps: number
  width: number
}): string[] {
  const filter = `fps=${opts.fps},scale=${opts.width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`
  return [
    '-ss',
    String(opts.startSec),
    '-t',
    String(opts.durationSec),
    '-i',
    opts.inputPath,
    '-vf',
    filter,
    '-loop',
    '0',
    opts.outputPath,
  ]
}

export function buildSnapshotArgs(opts: { inputPath: string; outputPath: string; timeSec: number }): string[] {
  return ['-ss', String(opts.timeSec), '-i', opts.inputPath, '-frames:v', '1', opts.outputPath]
}

export async function buildMuteArgs(opts: {
  inputPath: string
  outputPath: string
  canStreamCopy: boolean
  outputExt?: string
}): Promise<string[]> {
  const ext = (opts.outputExt || 'mp4').toLowerCase()
  const faststart = ext === 'mp4' || ext === 'mov' ? ['-movflags', '+faststart'] : []
  if (opts.canStreamCopy) {
    return ['-i', opts.inputPath, '-an', '-c:v', 'copy', ...faststart, opts.outputPath]
  }
  const encoders = await getAvailableEncoders()
  return ['-i', opts.inputPath, '-an', ...pickVideoCodecArgs(encoders, 'mp4', 'medium'), ...faststart, opts.outputPath]
}

export async function runFfmpegJob(
  jobId: string,
  ffmpegArgs: string[],
  targetDurationSec: number,
  onProgress: (snap: ProgressSnapshot) => void,
): Promise<void> {
  const bins = resolveBinaries()
  const fullArgs = ['-hide_banner', '-nostats', '-progress', 'pipe:1', '-y', ...ffmpegArgs]
  const proc = Bun.spawn([bins.ffmpeg, ...fullArgs], {
    env: buildSubprocessEnv(bins),
    stdout: 'pipe',
    stderr: 'pipe',
  })

  activeProcs.set(jobId, proc)

  let stderrTail = ''
  const stderrPromise = (async () => {
    const reader = proc.stderr.getReader()
    const decoder = new TextDecoder()
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      stderrTail = (stderrTail + decoder.decode(value, { stream: true })).slice(-4000)
    }
  })()

  const stdoutPromise = (async () => {
    const reader = proc.stdout.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let outTimeSec = 0
    let speed = ''
    let lastEmit = 0

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        const eq = line.indexOf('=')
        if (eq <= 0) continue
        const key = line.slice(0, eq).trim()
        const val = line.slice(eq + 1).trim()

        if (key === 'out_time_us' || key === 'out_time_ms') {
          const raw = Number(val)
          if (Number.isFinite(raw) && raw >= 0) {
            outTimeSec = raw / 1_000_000
          }
        } else if (key === 'speed') {
          speed = val === 'N/A' ? '' : val
        } else if (key === 'progress') {
          const now = Date.now()
          if (val === 'end') {
            onProgress({ progress: 99, speed, outTimeSec })
          } else if (now - lastEmit >= 120) {
            lastEmit = now
            const pct =
              targetDurationSec > 0
                ? Math.min(99, Math.max(1, Math.round((outTimeSec / targetDurationSec) * 100)))
                : 0
            onProgress({ progress: pct, speed, outTimeSec })
          }
        }
      }
    }
  })()

  try {
    const [exitCode] = await Promise.all([proc.exited, stdoutPromise, stderrPromise])
    if (cancelledJobs.has(jobId)) {
      throw new Error('CANCELLED')
    }
    if (exitCode !== 0) {
      const lines = stderrTail
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
      const detail = lines.slice(-3).join(' | ')
      throw new Error(detail || `ffmpeg exited with code ${exitCode}`)
    }
  } finally {
    activeProcs.delete(jobId)
    cancelledJobs.delete(jobId)
  }
}

export function cancelFfmpegJob(jobId: string): boolean {
  const proc = activeProcs.get(jobId)
  if (!proc) return false
  cancelledJobs.add(jobId)
  try {
    proc.kill('SIGTERM')
    setTimeout(() => {
      try {
        if (activeProcs.has(jobId)) proc.kill('SIGKILL')
      } catch {}
    }, 1500)
  } catch {}
  return true
}

export function cleanupAllProcesses(): void {
  for (const [id, proc] of activeProcs.entries()) {
    cancelledJobs.add(id)
    try {
      proc.kill('SIGTERM')
    } catch {}
  }
}
