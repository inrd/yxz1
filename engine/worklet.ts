import { Crossfader } from './crossfader'
import { processorName, type HostError, type HostMessage } from './messages'
import { WasmPatch } from './patch'

/** The default Web Audio render quantum. */
const blockSize = 128
const fadeSeconds = 0.02

class PatchHost extends AudioWorkletProcessor {
  private readonly crossfader = new Crossfader(blockSize, Math.round(fadeSeconds * sampleRate))

  constructor() {
    super()
    this.port.onmessage = ({ data }: MessageEvent<HostMessage>) => {
      try {
        this.handle(data)
      } catch (error) {
        this.port.postMessage({ type: 'error', message: String(error) } satisfies HostError)
      }
    }
  }

  private handle(message: HostMessage): void {
    switch (message.type) {
      case 'swap':
        // Instantiating here keeps the allocations out of process().
        this.crossfader.swap(new WasmPatch(message.module, sampleRate, blockSize, message.params))
        break
      case 'setParam':
        this.crossfader.setParam(message.id, message.value)
        break
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    // An input without connections has no channels.
    this.crossfader.process(inputs[0]![0], outputs[0]![0]!)
    return true
  }
}

registerProcessor(processorName, PatchHost)
