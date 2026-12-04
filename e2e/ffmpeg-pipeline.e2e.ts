import { test, expect } from 'acdev/test'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

// A tiny deterministic clip is generated with the host ffmpeg (native LGPL
// mpeg4 + aac encoders), so the test runs without needing the Linux bundle.
function makeSample(): string {
  const p = '/tmp/acdev-e2e-sample.mp4'
  if (existsSync(p)) return p
  const r = spawnSync(
    'ffmpeg',
    [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=2',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-c:v', 'mpeg4', '-q:v', '5',
      '-c:a', 'aac', '-b:a', '128k',
      '-movflags', '+faststart',
      p,
    ],
    { encoding: 'utf8' },
  )
  if (r.status !== 0 || !existsSync(p)) {
    throw new Error('Could not create test sample with host ffmpeg: ' + (r.stderr || r.error?.message || ''))
  }
  return p
}

test('ffmpeg core pipeline: import → probe → transcode → trim → extract', async ({ app, acde }) => {
  const sample = makeSample()

  // Import through the real file picker + upload flow.
  await acde.chooseFiles([sample])
  await app!.getByRole('button', { name: '选择视频文件' }).click()
  await expect(app!.getByText(/acdev-e2e-sample/)).toBeVisible({ timeout: 20000 })

  // probe_media
  const probe: any = await acde.action('ffmpeg', 'probe_media', {})
  expect(probe.ok).toBe(true)
  expect(probe.output.width).toBe(640)
  expect(probe.output.height).toBe(360)
  expect(probe.output.videoCodec).toBe('mpeg4')
  const mediaId: string = probe.output.mediaId
  expect(typeof mediaId).toBe('string')

  // transcode_video
  const tc: any = await acde.action('ffmpeg', 'transcode_video', { mediaId, format: 'mp4', quality: 'high' })
  expect(tc.ok).toBe(true)
  expect(tc.output.outputSize).toBeGreaterThan(0)

  // trim_video (0.3s -> 1.5s)
  const trim: any = await acde.action('ffmpeg', 'trim_video', { mediaId, startSec: 0.3, endSec: 1.5 })
  expect(trim.ok).toBe(true)
  expect(trim.output.outputSize).toBeGreaterThan(0)

  // extract_mp3
  const mp3: any = await acde.action('ffmpeg', 'extract_mp3', { mediaId, bitrateKbps: 192 })
  expect(mp3.ok).toBe(true)
  expect(mp3.output.outputSize).toBeGreaterThan(0)

  // history reflects the three real outputs
  const hist: any = await acde.action('ffmpeg', 'list_history', {})
  expect(hist.ok).toBe(true)
  const names: string[] = hist.output.jobs.map((j: any) => String(j.outputName))
  expect(names.some((n) => n.includes('transcode'))).toBe(true)
  expect(names.some((n) => n.includes('trim'))).toBe(true)
  expect(names.some((n) => n.includes('extract'))).toBe(true)
})
