# FFmpeg App · Actions Reference

Machine-readable reference for every `action` this app declares (15 total). An agent, the Dopame 总管, or the `acdev` CLI calls one with:

```bash
acdev action ffmpeg <action_name> '<json_args>'
```

- Every response is `{ "ok": true, "output": { ... } }` on success, or `{ "error": { "code": "...", "message": "..." } }` on failure.
- `mediaId` is optional everywhere it appears: when omitted, the action acts on the **currently selected** media file.
- Long-running actions report progress on stderr as `pending` / `progress` lines before the final JSON answer.
- Example `mediaId`: `1c511434-2d26-4826-93d0-baabb65e3105` (the values below are real outputs captured from this app).

## Summary

| Action | Type | Long-running | Purpose |
| --- | --- | --- | --- |
| `probe_media` | read-only | no | Read duration, resolution, codecs of a media file |
| `transcode_video` | job | yes | Transcode to mp4 / webm / mov / mkv |
| `trim_video` | job | yes | Cut a segment by start/end seconds |
| `extract_mp3` | job | yes | Extract the audio track as MP3 |
| `compress_video` | job | yes | Compress / scale with a CRF or quality preset |
| `extract_frame` | job | yes | Save one frame as a PNG still |
| `make_gif` | job | yes | Render a palette-optimized GIF from a range |
| `mute_video` | job | yes | Remove the audio track |
| `list_history` | read-only | no | List history artifacts |
| `delete_artifact` | mutate | no | Delete one artifact by id or name |
| `clear_history` | mutate | no | Delete all artifacts |
| `get_settings` | read-only | no | Read default settings |
| `set_settings` | mutate | no | Update default format / quality |
| `cancel_job` | mutate | no | Cancel a running job |
| `batch_transcode` | job | yes | Transcode several media files in sequence |

---

## probe_media

Read duration, resolution, video codec, audio codec and container of a media file.

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `mediaId` | string | no | Defaults to the currently selected media |

```bash
acdev action ffmpeg probe_media '{}'
```

Request:
```json
{}
```

Response:
```json
{
  "ok": true,
  "output": {
    "mediaId": "1c511434-2d26-4826-93d0-baabb65e3105",
    "name": "showcase.mp4",
    "duration": 10,
    "width": 1280,
    "height": 720,
    "videoCodec": "h264",
    "audioCodec": "aac",
    "formatName": "mov,mp4,m4a,3gp,3g2,mj2"
  }
}
```

---

## transcode_video

Transcode to a target container with a quality preset, wait for completion.

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `mediaId` | string | no | Defaults to the currently selected media |
| `format` | string | **yes** | One of `mp4`, `webm`, `mov`, `mkv` |
| `quality` | string | no | One of `high`, `medium`, `low` (default `medium`) |

```bash
acdev action ffmpeg transcode_video '{"format":"mp4","quality":"high"}'
```

Request:
```json
{ "format": "mp4", "quality": "high" }
```

Response:
```json
{
  "ok": true,
  "output": {
    "jobId": "81718e4a-1b4f-4d2e-9a3e-6f7c2b1d0a55",
    "outputName": "showcase_transcode_81718e.mp4",
    "outputSize": 266696,
    "outputMime": "video/mp4"
  }
}
```

---

## trim_video

Cut a segment by start and end time in seconds.

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `mediaId` | string | no | Defaults to the currently selected media |
| `startSec` | number | **yes** | Start time in seconds (≥ 0) |
| `endSec` | number | **yes** | End time in seconds (> `startSec`) |

```bash
acdev action ffmpeg trim_video '{"startSec":0.5,"endSec":2.5}'
```

Request:
```json
{ "startSec": 0.5, "endSec": 2.5 }
```

Response:
```json
{
  "ok": true,
  "output": {
    "jobId": "9704f26e-430d-4459-adec-1032e7d94ec7",
    "outputName": "sample_trim_9704f2.mp4",
    "outputSize": 636154
  }
}
```

---

## extract_mp3

Extract the audio track to MP3.

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `mediaId` | string | no | Defaults to the currently selected media |
| `bitrateKbps` | integer | no | One of `128`, `192`, `320` (default `192`) |

```bash
acdev action ffmpeg extract_mp3 '{"bitrateKbps":192}'
```

Request:
```json
{ "bitrateKbps": 192 }
```

Response:
```json
{
  "ok": true,
  "output": {
    "jobId": "9f7aa11b-314c-4f6d-b13e-e1e1c698694a",
    "outputName": "sample_extract_audio_9f7aa1.mp3",
    "outputSize": 73497
  }
}
```

---

## compress_video

Compress and scale with a CRF (18–32) or a quality preset.

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `mediaId` | string | no | Defaults to the currently selected media |
| `scale` | string | no | One of `orig`, `1080`, `720`, `480` (default `720`) |
| `crf` | integer | no | 18–32, lower is higher quality; overrides `quality` when set |
| `quality` | string | no | One of `high`, `medium`, `low` (used when `crf` omitted) |

```bash
acdev action ffmpeg compress_video '{"scale":"480","crf":26}'
```

Request:
```json
{ "scale": "480", "crf": 26 }
```

Response:
```json
{
  "ok": true,
  "output": {
    "jobId": "4b44bc42-09e6-44b6-81e1-118bfb03cf6e",
    "outputName": "showcase_compress_4b44bc.mp4",
    "outputSize": 189049,
    "outputMime": "video/mp4"
  }
}
```

---

## extract_frame

Save a single frame at the given time as a PNG still.

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `mediaId` | string | no | Defaults to the currently selected media |
| `timeSec` | number | no | Time in seconds to capture (default `0`) |

```bash
acdev action ffmpeg extract_frame '{"timeSec":1}'
```

Request:
```json
{ "timeSec": 1 }
```

Response:
```json
{
  "ok": true,
  "output": {
    "jobId": "1a9d8df5-b824-4504-ae29-7f4dead8cc72",
    "outputName": "showcase_snapshot_1a9d8d.png",
    "outputSize": 102465,
    "outputMime": "image/png"
  }
}
```

---

## make_gif

Render a palette-optimized GIF from a time range.

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `mediaId` | string | no | Defaults to the currently selected media |
| `startSec` | number | no | Start time in seconds (default `0`) |
| `durationSec` | number | no | Clip duration in seconds, 0.5–30 (default `3`) |
| `fps` | integer | no | One of `8`, `10`, `15`, `24` (default `15`) |
| `width` | integer | no | One of `320`, `480`, `640`, `800` (default `480`) |

```bash
acdev action ffmpeg make_gif '{"startSec":0,"durationSec":2,"fps":10,"width":480}'
```

Request:
```json
{ "startSec": 0, "durationSec": 2, "fps": 10, "width": 480 }
```

Response:
```json
{
  "ok": true,
  "output": {
    "jobId": "5ced84a9-8879-42b7-a536-8f4ce88f7bd8",
    "outputName": "showcase_gif_5ced84.gif",
    "outputSize": 277275,
    "outputMime": "image/gif"
  }
}
```

---

## mute_video

Remove the audio track, keeping the original container (fast stream copy when possible) or repackaging into MP4.

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `mediaId` | string | no | Defaults to the currently selected media |
| `outputExt` | string | no | One of `same` (keep source container), `mp4` (default `mp4`) |
| `canStreamCopy` | boolean | no | Advisory; the server still checks container compatibility |

```bash
acdev action ffmpeg mute_video '{"outputExt":"mp4"}'
```

Request:
```json
{ "outputExt": "mp4" }
```

Response:
```json
{
  "ok": true,
  "output": {
    "jobId": "c65ac37d-a1e2-47e2-9249-ac4e67ea502f",
    "outputName": "showcase_mute_c65ac3.mp4",
    "outputSize": 129315,
    "outputMime": "video/mp4"
  }
}
```

---

## list_history

List all history artifacts and other jobs.

No parameters.

```bash
acdev action ffmpeg list_history '{}'
```

Request:
```json
{}
```

Response (truncated):
```json
{
  "ok": true,
  "output": {
    "count": 2,
    "jobs": [
      {
        "id": "4b44bc42-09e6-44b6-81e1-118bfb03cf6e",
        "type": "compress",
        "status": "done",
        "outputName": "showcase_compress_4b44bc.mp4",
        "outputSize": 189049,
        "outputMime": "video/mp4",
        "createdAt": 1764835200000
      }
    ]
  }
}
```

---

## delete_artifact

Delete one artifact by its job id or by its output file name. Provide one of the two.

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `artifactId` | string | no* | Job id of the artifact |
| `name` | string | no* | Output file name of the artifact |

\* Provide at least one of `artifactId` or `name`.

```bash
acdev action ffmpeg delete_artifact '{"name":"showcase_snapshot_1a9d8d.png"}'
```

Request:
```json
{ "name": "showcase_snapshot_1a9d8d.png" }
```

Response:
```json
{
  "ok": true,
  "output": {
    "deleted": true,
    "id": "1a9d8df5-b824-4504-ae29-7f4dead8cc72",
    "outputName": "showcase_snapshot_1a9d8d.png"
  }
}
```

---

## clear_history

Delete all history artifacts and their output files.

No parameters.

```bash
acdev action ffmpeg clear_history '{}'
```

Request:
```json
{}
```

Response:
```json
{ "ok": true, "output": { "cleared": 34 } }
```

---

## get_settings

Read the app's default settings.

No parameters.

```bash
acdev action ffmpeg get_settings '{}'
```

Request:
```json
{}
```

Response:
```json
{
  "ok": true,
  "output": {
    "defaultFormat": "mkv",
    "defaultQuality": "low",
    "defaultAudioBitrate": 192,
    "defaultScale": "original",
    "lastSelectedMediaId": "1c511434-2d26-4826-93d0-baabb65e3105"
  }
}
```

---

## set_settings

Update the default output format and/or quality preset.

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `defaultFormat` | string | no | One of `mp4`, `webm`, `mov`, `mkv` |
| `defaultQuality` | string | no | One of `high`, `medium`, `low` |

Provide at least one of the two.

```bash
acdev action ffmpeg set_settings '{"defaultFormat":"webm","defaultQuality":"high"}'
```

Request:
```json
{ "defaultFormat": "webm", "defaultQuality": "high" }
```

Response:
```json
{
  "ok": true,
  "output": {
    "defaultFormat": "webm",
    "defaultQuality": "high",
    "defaultAudioBitrate": 192,
    "defaultScale": "original",
    "lastSelectedMediaId": "1c511434-2d26-4826-93d0-baabb65e3105"
  }
}
```

---

## cancel_job

Cancel a running job by its job id.

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `jobId` | string | **yes** | The job id to cancel |

```bash
acdev action ffmpeg cancel_job '{"jobId":"4b44bc42-09e6-44b6-81e1-118bfb03cf6e"}'
```

Request:
```json
{ "jobId": "4b44bc42-09e6-44b6-81e1-118bfb03cf6e" }
```

Response:
```json
{ "ok": true, "output": { "jobId": "4b44bc42-09e6-44b6-81e1-118bfb03cf6e", "cancelled": true } }
```

---

## batch_transcode

Transcode several media files in sequence to one format and quality; returns each output.

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `mediaIds` | string[] | **yes** | Media ids to transcode, processed in order (≥ 1) |
| `format` | string | **yes** | One of `mp4`, `webm`, `mov`, `mkv` |
| `quality` | string | no | One of `high`, `medium`, `low` (default `medium`) |

```bash
acdev action ffmpeg batch_transcode '{"mediaIds":["1c511434-2d26-4826-93d0-baabb65e3105"],"format":"mp4","quality":"medium"}'
```

Request:
```json
{ "mediaIds": ["1c511434-2d26-4826-93d0-baabb65e3105"], "format": "mp4", "quality": "medium" }
```

Response:
```json
{
  "ok": true,
  "output": {
    "count": 2,
    "results": [
      {
        "mediaId": "1c511434-2d26-4826-93d0-baabb65e3105",
        "ok": true,
        "jobId": "3b41d73b-4475-4efb-bae7-e4a9d2ea6f17",
        "outputName": "showcase_transcode_3b41d7.mp4",
        "outputSize": 266696,
        "outputMime": "video/mp4"
      },
      {
        "mediaId": "1c511434-2d26-4826-93d0-baabb65e3105",
        "ok": true,
        "jobId": "390a5587-ec94-444d-b7cc-2983d72fe046",
        "outputName": "showcase_transcode_390a55.mp4",
        "outputSize": 266696,
        "outputMime": "video/mp4"
      }
    ]
  }
}
```

## Errors

| Code | Meaning |
| --- | --- |
| `no_media` | No media selected and no `mediaId` given |
| `invalid_args` | A required argument is missing or malformed |
| `not_found` | The requested media / artifact / job does not exist |
| `failed` | The backend rejected the request or the ffmpeg job failed |
