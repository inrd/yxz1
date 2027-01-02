/** Takes the screenshots of the app for the readme, one of the patcher, one of the same graph on a phone and one of the code, with the audio on. Needs Chrome or Chromium. */
import { build, preview } from 'vite'
import { compile } from '../compiler/compile'
import { WasmPatch } from '../engine/patch'
import { Transport } from '../engine/transport'
import { createWavHeader, encodeSamples, getFrameBytes, getHeaderBytes } from '../engine/wav'
import { standardLibs } from '../libs'
import { standardMachines } from '../machines'
import { audioKind, findAudioId } from '../ui/audio-library'
import { screenshotGraph } from './screenshot-graph'

/** A bar of a machine that plays by itself, as a WAV file, so that the repository needs no audio files. */
function renderBar(machine: string): Uint8Array<ArrayBuffer> {
  const [sampleRate, blockSize, format] = [48000, 128, '32f'] as const
  const { bytes, ...patch } = compile(standardMachines.get(machine)!.code, standardLibs).patch!
  const transport = new Transport(sampleRate)
  transport.set({ tempo: 120, isPlaying: true }, 0)
  const playing = new WasmPatch({ ...patch, module: new WebAssembly.Module(bytes) }, sampleRate, blockSize, [], transport)
  const frames = 2 * sampleRate
  const channels = Array.from({ length: 2 }, () => new Float32Array(frames))
  for (let frame = 0; frame < frames; frame += blockSize) {
    transport.moveTo(frame)
    const outputs = playing.process([])
    for (const [i, channel] of channels.entries()) channel.set(outputs[i % outputs.length]!, frame)
  }
  const headerBytes = getHeaderBytes(format)
  const file = new Uint8Array(headerBytes + frames * getFrameBytes(format, channels.length))
  file.set(createWavHeader(format, channels.length, sampleRate, frames))
  encodeSamples(channels, frames, format, file.subarray(headerBytes))
  return file
}

await build({ logLevel: 'warn' })
const server = await preview({ logLevel: 'warn' })
try {
  // Always a new browser with an empty profile, so that the app shows what a first visit does.
  // Its audio runs, but is not heard.
  await using view = new Bun.WebView({ width: 1440, height: 900, backend: { type: 'chrome', url: false, argv: ['--mute-audio'] } })
  const url = server.resolvedUrls!.local[0]!

  /** Opens the app in a window of this size, and waits until the first patch has compiled, which enables the DSP button. */
  async function open(width: number, height: number, search = ''): Promise<void> {
    await view.navigate(url + search)
    await view.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
    await waitFor(`!document.querySelector('#dsp').disabled`)
    // The page starts with a random one.
    await view.evaluate(`(() => {
      const source = document.querySelector('#source')
      source.value = 'arpeggio'
      source.dispatchEvent(new Event('input'))
    })()`)
  }

  async function waitFor(condition: string): Promise<void> {
    await view.evaluate(`new Promise((resolve) => {
      const check = () => ${condition} ? resolve(null) : requestAnimationFrame(check)
      check()
    })`)
  }

  /** `seconds` is for how long it plays before. */
  async function take(file: string, seconds: number): Promise<void> {
    await view.click('#dsp')
    await Bun.sleep(seconds * 1000)
    await Bun.write(file, await view.screenshot())
    console.log(`Wrote ${file}`)
  }

  // Large enough for the whole patch, and for the docs, the spectrum and the params next to it.
  await open(1440, 900)
  // A patch with both knobs and rows of sliders.
  await view.evaluate(`document.querySelector('[aria-label="Open as new patch: Bassline"]').click()`)
  await waitFor(`document.querySelector('#param-controls').textContent.includes('pitches')`)
  await view.click('#docs .toggle')
  // Until the displays have settled.
  await take('screenshot-code.png', 3)

  /** Keeps audio files in the browser, as if they had been dropped, and gives what the value of a param says about them. */
  async function addFiles(files: ReadonlyArray<readonly [name: string, bytes: Uint8Array<ArrayBuffer>]>): Promise<Array<{ audio: string; name: string }>> {
    const added = []
    for (const [name, bytes] of files) {
      const id = await findAudioId(bytes.buffer)
      await view.evaluate(`(async () => {
        localStorage.setItem('${audioKind.prefix}${id}', ${JSON.stringify(JSON.stringify({ name, extension: '.wav' }))})
        const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('audio', { create: true })
        const stream = await (await folder.getFileHandle('${id}', { create: true })).createWritable()
        await stream.write(Uint8Array.fromBase64('${bytes.toBase64()}'))
        await stream.close()
      })()`)
      added.push({ audio: id, name })
    }
    return added
  }

  const samples = { files: await addFiles([['drum loop', renderBar('Beat')], ['arpeggio', renderBar('Arpeggio')]]) }
  const graph = { ...screenshotGraph, instances: screenshotGraph.instances.map((instance) => (instance.name === 'sampler' ? { ...instance, values: { ...instance.values, samples } } : instance)) }

  // Large enough for the whole graph, without what is next to it.
  await view.evaluate(`(() => {
    localStorage.setItem('yxz1.graph.screenshot', ${JSON.stringify(JSON.stringify({ name: 'Frozen moments', graph }))})
    // Otherwise the patcher opens the one that the first visit starts with.
    sessionStorage.setItem('yxz1.currentGraph', 'screenshot')
  })()`)
  await open(1712, 1048, '?graph')
  await view.click('#tools-toggle')
  await view.click('#patcher-view')
  await waitFor(`document.querySelectorAll('.patcher-module').length > ${screenshotGraph.instances.length}`)
  // Until the scopes are full.
  await take('screenshot-graph.png', 6)

  // As on a phone. The graph is still the one that was open last.
  await open(390, 844, '?perform')
  await view.click('#perform-view')
  await waitFor(`document.querySelectorAll('.performed-module').length > 0`)
  // Two snapshots with something between them.
  await view.evaluate(`(() => {
    const store = () => Array.from(document.querySelectorAll('.snapshot-buttons button')).at(-1).click()
    const set = (input, value) => {
      input.value = value
      input.dispatchEvent(new Event('input'))
    }
    store()
    for (const input of document.querySelectorAll('.performed-module input[type=range]')) set(input, 1 - input.valueAsNumber)
    store()
    set(document.querySelector('.morph input'), 0.3)
  })()`)
  await take('screenshot-perform.png', 3)
} finally {
  await server.close()
}
