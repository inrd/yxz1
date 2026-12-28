import type { RecordingSummary } from './recording-file'
import { RecordingControl } from './recording-ring'
import { openRecordingFolder } from './recording-storage'
import type { RecordingJob, RecordingReport } from './recording-worker'

export interface RecordingResult extends RecordingSummary {
  /** A WAV on the disk, which `deleteOldRecordings` deletes later. Null if nothing was recorded. */
  file: File | null
}

/** A recording that waits or runs, for the page. */
export class Recording {
  /** Once it has ended, for whatever reason. Rejects if there is no file. */
  readonly result: Promise<RecordingResult>
  private readonly control: RecordingControl

  constructor(private readonly job: Omit<RecordingJob, 'fileName'>) {
    this.control = new RecordingControl(job.buffer)
    this.result = this.write()
  }

  /** Whether it waits for the beats. */
  get isWaiting(): boolean {
    return this.control.isWaiting
  }

  get sampleRate(): number {
    return this.job.sampleRate
  }

  get seconds(): number {
    return this.control.position / this.sampleRate
  }

  /** Does not wait for the beats any longer. */
  start(): void {
    this.control.start()
  }

  stop(): void {
    this.control.end()
  }

  private async write(): Promise<RecordingResult> {
    const fileName = `${Date.now()}-${crypto.randomUUID()}.wav`
    const worker = new Worker(new URL('./recording-worker.ts', import.meta.url), { type: 'module' })
    try {
      const summary = await new Promise<RecordingSummary>((resolve, reject) => {
        worker.onmessage = ({ data }: MessageEvent<RecordingReport>) => ('error' in data ? reject(new Error(data.error)) : resolve(data.summary))
        worker.onerror = ({ message }) => reject(new Error(message || 'The worker that writes the file could not be loaded'))
        worker.postMessage({ ...this.job, fileName } satisfies RecordingJob)
      })
      const folder = await openRecordingFolder()
      if (summary.samples > 0) return { ...summary, file: await (await folder.getFileHandle(fileName)).getFile() }
      await folder.removeEntry(fileName)
      return { ...summary, file: null }
    } finally {
      // Also after an error, so that the audio thread stops writing.
      this.stop()
      worker.terminate()
    }
  }
}
