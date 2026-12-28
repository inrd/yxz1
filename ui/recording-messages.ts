import type { RecordingSummary } from '../engine/recording-file'
import { fileNameReplacements, replaceChars } from './download'

/** As in `1:05`, or `1:00:05` from an hour on. */
export function formatTime(seconds: number): string {
  const whole = Math.floor(seconds)
  const pad = (value: number) => String(value).padStart(2, '0')
  const [hours, minutes, rest] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, pad(whole % 60)]
  return hours > 0 ? `${hours}:${pad(minutes)}:${rest}` : `${minutes}:${rest}`
}

/** The name of what played, with the date and the time, so that takes sort by when they were made. */
export function nameRecording(name: string, date: Date): string {
  const join = (separator: string, ...parts: number[]) => parts.map((part) => String(part).padStart(2, '0')).join(separator)
  const day = join('-', date.getFullYear(), date.getMonth() + 1, date.getDate())
  const time = join('-', date.getHours(), date.getMinutes(), date.getSeconds())
  return `${replaceChars(name, fileNameReplacements)} ${day} ${time}.wav`
}

/** What the user has to know about a recording that ended. Empty if it is as expected. */
export function describeRecording({ end, samples, lostSamples }: RecordingSummary, sampleRate: number): string {
  const messages: string[] = []
  if (end === 'full') messages.push('The recording ended, because a WAV file cannot be larger. It was saved.')
  if (end === 'noSpace') messages.push(samples > 0 ? 'The recording ended, because there is no more space on the disk. It was saved up to there.' : 'Nothing was recorded, because there is no space on the disk.')
  if (lostSamples > 0) messages.push(`The recording has gaps of ${(lostSamples / sampleRate).toFixed(2)} s in total, because the computer was too busy to save it in time.`)
  return messages.join(' ')
}
