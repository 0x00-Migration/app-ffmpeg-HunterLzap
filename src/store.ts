import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

export const DATA_DIR = path.resolve(process.env.ACDE_APP_DATA || process.cwd())
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads')
export const OUTPUTS_DIR = path.join(DATA_DIR, 'outputs')

mkdirSync(UPLOADS_DIR, { recursive: true })
mkdirSync(OUTPUTS_DIR, { recursive: true })

export interface AppSettings {
  defaultFormat: 'mp4' | 'webm' | 'mov' | 'mkv'
  defaultQuality: 'high' | 'medium' | 'low'
  defaultAudioBitrate: 128 | 192 | 320
  defaultScale: 'original' | '1080' | '720' | '480'
  lastSelectedMediaId: string
}

export interface MediaRecord {
  id: string
  name: string
  path: string
  size: number
  duration: number
  width: number
  height: number
  videoCodec: string
  audioCodec: string
  formatName: string
  bitrate: number
  fps: number
  createdAt: number
}

export type JobType = 'transcode' | 'trim' | 'extract_audio' | 'compress' | 'gif' | 'snapshot' | 'mute'
export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

export interface JobRecord {
  id: string
  mediaId: string
  type: JobType
  paramsJson: string
  status: JobStatus
  progress: number
  speed: string
  outTimeSec: number
  outputPath: string
  outputName: string
  outputSize: number
  outputMime: string
  error: string
  createdAt: number
  updatedAt: number
}

const DEFAULT_SETTINGS: AppSettings = {
  defaultFormat: 'mp4',
  defaultQuality: 'medium',
  defaultAudioBitrate: 192,
  defaultScale: 'original',
  lastSelectedMediaId: '',
}

const db = new Database(path.join(DATA_DIR, 'app.db'))
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS media_files (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    size INTEGER NOT NULL,
    duration REAL NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    video_codec TEXT NOT NULL,
    audio_codec TEXT NOT NULL,
    format_name TEXT NOT NULL,
    bitrate INTEGER NOT NULL,
    fps REAL NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    media_id TEXT NOT NULL,
    type TEXT NOT NULL,
    params_json TEXT NOT NULL,
    status TEXT NOT NULL,
    progress REAL NOT NULL,
    speed TEXT NOT NULL,
    out_time_sec REAL NOT NULL,
    output_path TEXT NOT NULL,
    output_name TEXT NOT NULL,
    output_size INTEGER NOT NULL,
    output_mime TEXT NOT NULL,
    error TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
`)

// Ensure default settings exist and mark interrupted jobs on boot.
const insertDefaultSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
for (const [key, val] of Object.entries(DEFAULT_SETTINGS)) {
  insertDefaultSetting.run(key, String(val))
}
db.prepare(
  "UPDATE jobs SET status = 'failed', error = 'Interrupted before completion', updated_at = ? WHERE status IN ('queued', 'running')",
).run(Date.now())

function mapMediaRow(row: Record<string, unknown>): MediaRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    path: String(row.path),
    size: Number(row.size),
    duration: Number(row.duration),
    width: Number(row.width),
    height: Number(row.height),
    videoCodec: String(row.video_codec),
    audioCodec: String(row.audio_codec),
    formatName: String(row.format_name),
    bitrate: Number(row.bitrate),
    fps: Number(row.fps),
    createdAt: Number(row.created_at),
  }
}

function mapJobRow(row: Record<string, unknown>): JobRecord {
  return {
    id: String(row.id),
    mediaId: String(row.media_id),
    type: row.type as JobType,
    paramsJson: String(row.params_json),
    status: row.status as JobStatus,
    progress: Number(row.progress),
    speed: String(row.speed),
    outTimeSec: Number(row.out_time_sec),
    outputPath: String(row.output_path),
    outputName: String(row.output_name),
    outputSize: Number(row.output_size),
    outputMime: String(row.output_mime),
    error: String(row.error),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }
}

export function getSettings(): AppSettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>
  const raw: Record<string, string> = {}
  for (const r of rows) raw[r.key] = r.value

  const format = raw.defaultFormat
  const quality = raw.defaultQuality
  const bitrate = Number(raw.defaultAudioBitrate)
  const scale = raw.defaultScale

  return {
    defaultFormat: format === 'webm' || format === 'mov' || format === 'mkv' ? format : 'mp4',
    defaultQuality: quality === 'high' || quality === 'low' ? quality : 'medium',
    defaultAudioBitrate: bitrate === 128 || bitrate === 320 ? bitrate : 192,
    defaultScale: scale === '1080' || scale === '720' || scale === '480' ? scale : 'original',
    lastSelectedMediaId: raw.lastSelectedMediaId || '',
  }
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const current = getSettings()
  const rawQuality = patch.defaultQuality as string | undefined
  const normalizedQuality: AppSettings['defaultQuality'] =
    rawQuality === 'high'
      ? 'high'
      : rawQuality === 'low' || rawQuality === 'small'
        ? 'low'
        : rawQuality === 'medium' || rawQuality === 'balanced'
          ? 'medium'
          : current.defaultQuality
  const next: AppSettings = {
    defaultFormat:
      patch.defaultFormat === 'mp4' || patch.defaultFormat === 'webm' || patch.defaultFormat === 'mov' || patch.defaultFormat === 'mkv'
        ? patch.defaultFormat
        : current.defaultFormat,
    defaultQuality: normalizedQuality,
    defaultAudioBitrate:
      patch.defaultAudioBitrate === 128 || patch.defaultAudioBitrate === 192 || patch.defaultAudioBitrate === 320
        ? patch.defaultAudioBitrate
        : current.defaultAudioBitrate,
    defaultScale:
      patch.defaultScale === 'original' || patch.defaultScale === '1080' || patch.defaultScale === '720' || patch.defaultScale === '480'
        ? patch.defaultScale
        : current.defaultScale,
    lastSelectedMediaId:
      typeof patch.lastSelectedMediaId === 'string' ? patch.lastSelectedMediaId : current.lastSelectedMediaId,
  }

  const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  const tx = db.transaction(() => {
    for (const [k, v] of Object.entries(next)) {
      upsert.run(k, String(v))
    }
  })
  tx()
  return next
}

export function listMedia(): MediaRecord[] {
  const rows = db.prepare('SELECT * FROM media_files ORDER BY created_at DESC').all() as Array<Record<string, unknown>>
  return rows.map(mapMediaRow)
}

export function getMedia(id: string): MediaRecord | null {
  const row = db.prepare('SELECT * FROM media_files WHERE id = ?').get(id) as Record<string, unknown> | null
  return row ? mapMediaRow(row) : null
}

export function insertMedia(media: MediaRecord): MediaRecord {
  db.prepare(`
    INSERT INTO media_files (
      id, name, path, size, duration, width, height, video_codec, audio_codec, format_name, bitrate, fps, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    media.id,
    media.name,
    media.path,
    media.size,
    media.duration,
    media.width,
    media.height,
    media.videoCodec,
    media.audioCodec,
    media.formatName,
    media.bitrate,
    media.fps,
    media.createdAt,
  )
  return media
}

export function deleteMedia(id: string): boolean {
  const info = db.prepare('DELETE FROM media_files WHERE id = ?').run(id)
  return info.changes > 0
}

export function listJobs(): JobRecord[] {
  const rows = db.prepare('SELECT * FROM jobs ORDER BY created_at DESC').all() as Array<Record<string, unknown>>
  return rows.map(mapJobRow)
}

export function getJob(id: string): JobRecord | null {
  const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as Record<string, unknown> | null
  return row ? mapJobRow(row) : null
}

export function insertJob(job: JobRecord): JobRecord {
  db.prepare(`
    INSERT INTO jobs (
      id, media_id, type, params_json, status, progress, speed, out_time_sec,
      output_path, output_name, output_size, output_mime, error, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    job.id,
    job.mediaId,
    job.type,
    job.paramsJson,
    job.status,
    job.progress,
    job.speed,
    job.outTimeSec,
    job.outputPath,
    job.outputName,
    job.outputSize,
    job.outputMime,
    job.error,
    job.createdAt,
    job.updatedAt,
  )
  return job
}

export function updateJob(id: string, patch: Partial<Omit<JobRecord, 'id' | 'createdAt'>>): JobRecord | null {
  const current = getJob(id)
  if (!current) return null
  const next: JobRecord = {
    ...current,
    ...patch,
    updatedAt: Date.now(),
  }
  db.prepare(`
    UPDATE jobs SET
      status = ?, progress = ?, speed = ?, out_time_sec = ?,
      output_path = ?, output_name = ?, output_size = ?, output_mime = ?,
      error = ?, updated_at = ?
    WHERE id = ?
  `).run(
    next.status,
    next.progress,
    next.speed,
    next.outTimeSec,
    next.outputPath,
    next.outputName,
    next.outputSize,
    next.outputMime,
    next.error,
    next.updatedAt,
    id,
  )
  return next
}

export function deleteJob(id: string): boolean {
  const info = db.prepare('DELETE FROM jobs WHERE id = ?').run(id)
  return info.changes > 0
}

export function deleteAllJobs(): number {
  const info = db.prepare('DELETE FROM jobs').run()
  return info.changes
}
