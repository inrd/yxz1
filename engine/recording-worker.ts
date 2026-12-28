import type { RecordingSummary } from './recording-file'
import { RecordingFile } from './recording-file'
import { RecordingReader } from './recording-ring'
import { openRecordingFolder } from './recording-storage'
import type { WavFormat } from './wav'

/** Sent to the worker once, to write a recording to a new file with this name. */
export interface RecordingJob {
  buffer: SharedArrayBuffer
  fileName: string
  format: WavFormat
  channels: number
  sampleRate: number
}

/** Sent back once, when the file is complete, or with what went wrong. */
export type RecordingReport = { summary: RecordingSummary } | { error: string }

/** In milliseconds, far less than what the buffer holds. */
const writeInterval = 100

/**
 * Runs until the recording ends, without a timer, because browsers slow those down for pages that are not in sight. The page tells
 * the end through the shared memory.
 */
async function record({ buffer, fileName, format, channels, sampleRate }: RecordingJob): Promise<RecordingSummary> {
  const folder = await openRecordingFolder()
  const handle = await (await folder.getFileHandle(fileName, { create: true })).createSyncAccessHandle()
  try {
    const reader = new RecordingReader(buffer)
    const file = new RecordingFile(handle, reader, format, channels, sampleRate)
    while (!reader.hasEnded && file.update()) reader.wait(writeInterval)
    // If the file is full, for the audio thread and the page.
    reader.end()
    const summary = file.finish()
    handle.flush()
    return summary
  } finally {
    handle.close()
  }
}

const report = (message: RecordingReport) => postMessage(message)

onmessage = ({ data }: MessageEvent<RecordingJob>) => {
  record(data).then(
    (summary) => report({ summary }),
    (error) => report({ error: error instanceof Error ? error.message : String(error) }),
  )
}
