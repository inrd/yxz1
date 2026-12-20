import { hostChannels, processorName, type HostMessage, type HostOptions, type HostReport } from './messages'
import { WasmPatch } from './patch'
import { PatchPlayer } from './player'
import { SignalWriter } from './signal-ring'

/** The default Web Audio render quantum. */
const blockSize = 128

class PatchHost extends AudioWorkletProcessor {
  private readonly player: PatchPlayer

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
        this.report({ type: 'error', message: String(error) })
      }
    }
  }

  private report(report: HostReport): void {
    this.port.postMessage(report)
  }

  private handle(message: HostMessage): void {
    switch (message.type) {
      case 'swap':
        // Instantiating here keeps the allocations out of process().
        this.player.swap(new WasmPatch(message.patch, sampleRate, blockSize, message.params))
        break
      case 'setParam':
        this.player.setParam(message.id, message.value)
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
