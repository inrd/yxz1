import { Crossfader } from './crossfader'
import { blockSize, hostChannels, machineProcessorName, processorName, type HostMessage, type HostOptions, type HostReport, type MachineMessage } from './messages'
import { silentPatch, WasmPatch } from './patch'
import { fadeSeconds, PatchPlayer } from './player'
import { RecordingWriter } from './recording-ring'
import { SignalWriter } from './signal-ring'
import { Transport } from './transport'

/** Shared by the processors, so that the patch and the machine are in time. */
const transport = new Transport(sampleRate)

class PatchHost extends AudioWorkletProcessor {
  private readonly player: PatchPlayer
  /** Whether there is a latest patch and it could start. If not, params are not for the one that plays. */
  private hasStarted = false
  private recording: RecordingWriter | null = null

  constructor({ processorOptions }: { processorOptions: HostOptions }) {
    super()
    this.player = new PatchPlayer(
      hostChannels,
      sampleRate,
      blockSize,
      (status) => this.report({ type: 'output', status }),
      new SignalWriter(processorOptions.signal),
    )
    this.port.onmessage = ({ data }: MessageEvent<HostMessage>) => {
      this.handle(data)
    }
  }

  private report(report: HostReport): void {
    this.port.postMessage(report)
  }

  private handle(message: HostMessage): void {
    switch (message.type) {
      case 'swap':
        this.hasStarted = false
        try {
          // Instantiating here keeps the allocations out of process().
          this.player.swap(new WasmPatch(message.patch, sampleRate, blockSize, message.params, transport, message.scopes), message.keepsMemory)
          this.hasStarted = true
        } catch (error) {
          const text = error instanceof Error ? error.message : String(error)
          this.report({ type: 'patchError', number: message.number, message: text })
          if (message.otherwise === 'silence') this.player.swap(silentPatch)
        }
        break
      case 'silence':
        this.hasStarted = false
        this.player.swap(silentPatch)
        break
      case 'setParams':
        if (this.hasStarted) for (const [id, value] of message.params) this.player.setParam(id, value)
        break
      case 'setButton':
        if (this.hasStarted) this.player.setButton(message.id, message.isHeld)
        break
      case 'unmute':
        this.player.unmute()
        break
      case 'setTransport':
        transport.schedule(message.settings, message.frame)
        break
      case 'record':
        this.recording = new RecordingWriter(message.buffer)
        break
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    transport.moveTo(currentFrame)
    // An input without connections has no channels.
    this.player.process(inputs[0]!, outputs[0]!)
    // After the guard, so it is what is heard, apart from the main volume.
    if (this.recording && !this.recording.write(outputs[0]!, transport.isPlaying)) this.recording = null
    return true
  }
}

/** What it plays only feeds the patch, so it needs no guard of its own. */
class MachineHost extends AudioWorkletProcessor {
  private readonly crossfader = new Crossfader(blockSize, Math.round(fadeSeconds * sampleRate))

  constructor() {
    super()
    this.port.onmessage = ({ data }: MessageEvent<MachineMessage>) => {
      if (data.type === 'silence') return this.crossfader.swap(silentPatch)
      try {
        this.crossfader.swap(new WasmPatch(data.patch, sampleRate, blockSize, data.params, transport))
      } catch (error) {
        this.crossfader.swap(silentPatch)
        this.port.postMessage(error instanceof Error ? error.message : String(error))
      }
    }
  }

  process(_: Float32Array[][], outputs: Float32Array[][]): boolean {
    transport.moveTo(currentFrame)
    this.crossfader.process(noInput, outputs[0]!)
    return true
  }
}

const noInput: readonly Float32Array[] = []

registerProcessor(processorName, PatchHost)
registerProcessor(machineProcessorName, MachineHost)
