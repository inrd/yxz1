import type { Recording } from '../engine/recording'
import { deleteOldRecordings } from '../engine/recording-storage'
import { wavFormats, type WavFormat } from '../engine/wav'
import { download } from './download'
import { describeRecording, formatTime, nameRecording } from './recording-messages'
import { load, save } from './storage'

/** The time between two updates of the running time, in milliseconds. */
const updateInterval = 100

const defaultFormat: WavFormat = '24'

export interface RecorderOptions {
  /** Shows the time while it records. */
  button: HTMLButtonElement
  /** Only there while a recording waits for the beats. */
  nowButton: HTMLButtonElement
  status: HTMLElement
  formatSelect: HTMLSelectElement
  record: (format: WavFormat, waitsForPlay: boolean) => Recording
  /** Whether the beats are counted. */
  isPlaying: () => boolean
  /** That of what plays. */
  getName: () => string
}

export interface Recorder {
  /** Whether closing the page would lose something. */
  readonly isRecording: boolean
  /** Recording takes the audio. Without it, what was recorded so far is saved. */
  setAudio(isOn: boolean): void
}

/** Lets the user record what is heard, and downloads it as a file at the end. */
export function setUpRecorder({ button, nowButton, status, formatSelect, record, isPlaying, getName }: RecorderOptions): Recorder {
  const label = button.querySelector('span')!
  /** Until its file is saved. */
  let recording: Recording | null = null
  let isAudioOn = false

  formatSelect.value = wavFormats.find((format) => format === load('recordingFormat')) ?? defaultFormat
  formatSelect.addEventListener('change', () => save('recordingFormat', formatSelect.value))
  button.addEventListener('click', () => (recording ? recording.stop() : start().catch(showError)))
  nowButton.addEventListener('click', () => {
    recording?.start()
    show()
    // This one is gone now.
    button.focus()
  })
  // Without audio, there is no such storage either. The browser may also not allow it.
  deleteOldRecordings().catch(() => {})
  show()

  async function start(): Promise<void> {
    showStatus('')
    const name = nameRecording(getName(), new Date())
    recording = record(formatSelect.value as WavFormat, !isPlaying())
    const timer = setInterval(show, updateInterval)
    show()
    try {
      const { file, ...summary } = await recording.result
      if (file) download(name, file)
      showStatus(describeRecording(summary, recording.sampleRate), true)
    } finally {
      clearInterval(timer)
      recording = null
      show()
      deleteOldRecordings().catch(() => {})
    }
  }

  function showError(error: unknown): void {
    showStatus(`The recording could not be saved: ${error instanceof Error ? error.message : String(error)}`, true)
  }

  function show(): void {
    const isWaiting = recording?.isWaiting ?? false
    button.disabled = !isAudioOn
    button.ariaPressed = String(recording !== null)
    button.classList.toggle('waiting', isWaiting)
    const text = !recording ? 'Record' : isWaiting ? 'Waiting for Play' : formatTime(recording.seconds)
    if (label.textContent !== text) label.textContent = text
    button.title = !isAudioOn
      ? 'Turn DSP on to record what is heard'
      : !recording
        ? 'Record what is heard into a WAV file. With Play off, it starts with the first beat.'
        : isWaiting
          ? 'Do not record'
          : 'Stop recording and save the file'
    if (isWaiting) showStatus('The recording starts with Play')
    else if (!nowButton.hidden) showStatus('')
    nowButton.hidden = !isWaiting
  }

  function showStatus(text: string, isProblem = false): void {
    status.classList.toggle('error', isProblem)
    // Screen readers may announce even the same text again.
    if (status.textContent !== text) status.textContent = text
  }

  return {
    get isRecording() {
      return recording !== null && !recording.isWaiting
    },
    setAudio(isOn) {
      isAudioOn = isOn
      if (!isOn) recording?.stop()
      show()
    },
  }
}
