import { hostChannels, processorName, type HostMessage, type HostOptions, type HostReport } from './messages'
import { WasmPatch } from './patch'
import { PatchPlayer } from './player'
import { SignalWriter } from './signal-ring'

/** The default Web Audio render quantum. */
const blockSize = 128

class PatchHost extends AudioWorkletProcessor {
  private readonly player: PatchPlayer
  /** Whether the latest patch could start. If not, params are for it and not for the one that plays. */
  private hasStarted = false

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
      try {
        this.handle(data)
      } catch (error) {
        this.report({ type: 'patchError', message: error instanceof Error ? error.message : String(error) })
      }
    }
  }

  private report(report: HostReport): void {
    this.port.postMessage(report)
  }

  private handle(message: HostMessage): void {
    switch (message.type) {
      case 'swap':
        this.hasStarted = false
        // Instantiating here keeps the allocations out of process().
        this.player.swap(new WasmPatch(message.patch, sampleRate, blockSize, message.params))
        this.hasStarted = true
        break
      case 'setParam':
        if (this.hasStarted) this.player.setParam(message.id, message.value)
        break
      case 'unmute':
        this.player.unmute()
        break
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    // An input without connections has no channels.
    this.player.process(inputs[0]!, outputs[0]!)
    return true
  }
}

registerProcessor(processorName, PatchHost)
