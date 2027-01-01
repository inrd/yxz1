import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { CompiledPatch } from '../compiler/compile'
import { describeDiagnostics } from '../compiler/test-utils'
import { WasmPatch, type ParamValues } from '../engine/patch'
import { Transport } from '../engine/transport'
import { findCableProblem, findConnections, isIdle, listInputs, listOutputs } from './connections'
import { listPatchValues } from './generate-code'
import { addInstance, connect, disconnect, emptyGraph, removeInstance, type Graph, type Socket } from './graph'
import { compileWith, createFinder, createGraph, describeCable, generate, parseSocket } from './test-utils'

const lines = (...text: string[]) => `${text.join('\n')}\n`

/** Sets values and amounts, by the places that they belong to. */
function setAll(graph: Graph, values: Record<string, unknown>, amounts: Record<string, number> = {}): Graph {
  return {
    ...graph,
    instances: graph.instances.map((instance) => {
      const own = Object.entries(values).filter(([path]) => path.startsWith(`${instance.name}.`))
      return { ...instance, values: Object.fromEntries(own.map(([path, value]) => [path.slice(instance.name.length + 1), value])) }
    }),
    cables: graph.cables.map((cable) => ({ ...cable, amount: amounts[`${cable.to.instance}.${cable.to.port}`] })),
  }
}

/** What a patch plays from the first beat on, with its params at values by their names. The input is a different constant on each side. */
function play({ bytes, params, ...rest }: CompiledPatch, values: ReadonlyMap<string, unknown>, seconds: number): Float64Array[] {
  const [sampleRate, blockSize] = [48000, 128]
  const settings = params.flatMap((param): ParamValues[number][] => {
    const value = values.get(param.name)
    if (value === undefined || param.isScope) return []
    expect(param.items ?? param.points).toBeUndefined()
    return [[(param as { id: number }).id, typeof value === 'string' ? param.choices!.indexOf(value) : (value as number)]]
  })
  const transport = new Transport(sampleRate)
  transport.set({ tempo: 120, isPlaying: true }, 0)
  const patch = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, sampleRate, blockSize, settings, transport)
  const input = [0.5, 0.25].slice(0, rest.channels.inputs).map((value) => new Float32Array(blockSize).fill(value))
  const blocks = Math.ceil((seconds * sampleRate) / blockSize)
  const outputs = Array.from({ length: rest.channels.outputs + (rest.channels.cv ?? 0) }, () => new Float64Array(blocks * blockSize))
  for (let i = 0; i < blocks; i++) {
    transport.moveTo(i * blockSize)
    patch.process(input).slice(0, outputs.length).forEach((samples, channel) => outputs[channel]!.set(samples, i * blockSize))
  }
  return outputs
}

/** What a graph plays with its values. */
function playGraph(graph: Graph, seconds = 0.01, machines: Record<string, string> = {}): Float64Array[] {
  const { patch, knobs } = generate(graph, machines)
  return play(patch, listPatchValues(graph, knobs), seconds)
}

/** Machines that give and pass on numbers, to see what arrives. */
const own = {
  Source: 'const a = createParam(-10, 10, 2);\nconst b = createParam(-10, 10, 4);\nout.mono = a;\nout.stereo = [a, b];\ncv.control = a;',
  Mono: 'cv.y = in.x;',
  Stereo: 'out.y = [in.x[0], in.x[1]];',
  Knobs: "const hz = createParam(0, 100, 20, { mid: 10 });\nconst note = createParam(0, 127, 60);\nconst whole = createParam(0, 10, 5, { step: 1 });\nconst on = createParam(0, 1, 0, { step: 1 });\nconst hit = createButton();\nconst menu = createParam({ choices: ['x', 'y'] });\nconst steps = createParamTable(2, 0, 1, 0);\nout.hz = hz;\nout.note = note;\nout.whole = whole;\nout.on = on;\nout.hit = hit;\ncv.rest = steps.read(0) + (menu == 'x');",
  Numbers1: 'const gain = createParam(0, 2, 1);\nout[0] = in[0] * gain;',
  Numbers2: 'const gain = createParam(0, 2, 1);\nout[0] = in[0] * gain;\nout[1] = in[1] * gain;',
  Numbers3: 'out[0] = in[0];\nout[1] = in[1];\nout[2] = in[2];',
  Silent: 'const x = createParam(0, 1, 0);',
  Show: 'const x = createParam(0, 1, 0);\nconst view = createScope();\nview.write(in.a + x);',
  Outer: "const show = useMachine('Show');\nshow({ a: in[0] });\nout[0] = in[0];",
  Broken: 'out[0] = ;',
}

describe('the code', () => {
  test('goes along the cables, with the names of the graph', () => {
    // The order in the graph is another one.
    const graph = createGraph({ plate: 'Plate Reverb', pluck: 'Lowpass Gate', tone: 'Complex', loop: 'Shift Register', clock: 'Clock' }, [
      'clock.gate > loop.clock',
      'clock.reset > loop.reset',
      'loop.gate > pluck.level',
      'tone.signal > pluck.signal',
      'pluck.signal > plate.signal',
      'plate.signal > out',
    ])
    expect(generate(graph).code).toBe(
      lines(
        "const tone = useMachine('Complex');",
        "const clock = useMachine('Clock');",
        "const loop = useMachine('Shift Register');",
        "const pluck = useMachine('Lowpass Gate');",
        "const plate = useMachine('Plate Reverb');",
        '',
        'const toneOut = tone();',
        'const clockOut = clock();',
        'const loopOut = loop({ clock: clockOut.gate, reset: clockOut.reset });',
        'const pluckOut = pluck({ signal: toneOut.signal, level: loopOut.gate });',
        'const plateOut = plate({ signal: pluckOut.signal });',
        '',
        'out = plateOut.signal;',
      ),
    )
  })

  test('is empty for an empty graph', () => {
    expect(generate(emptyGraph)).toMatchObject({ code: '', knobs: [], delayedCables: [], problems: [] })
  })

  test('passes on the input', () => {
    const { code, patch } = generate(createGraph({}, ['in > out']))
    expect(code).toBe('out = [in[0], in[1]];\n')
    expect(patch.channels).toEqual({ inputs: 2, outputs: 2 })
  })

  test('keeps machines running that lead nowhere, without being heard', () => {
    const { code, patch } = generate(createGraph({ clock: 'Clock', vca: 'VCA', plate: 'Plate Reverb', tone: 'Complex' }, ['clock.gate > vca.level', 'tone.signal > out']))
    expect(code).toEndWith(lines('out.signal = toneOut.signal;', '', '// Keeps the machines running that lead nowhere.', 'cv.unheard = vcaOut.signal[0] + plateOut.signal[0];'))
    expect(patch.channels).toMatchObject({ outputs: 1, cv: 1 })
  })

  test('only calls those that lead nowhere if they have a scope', () => {
    const { code, patch } = generate(createGraph({ clock: 'Clock', scope: 'Scope', tone: 'Complex' }, ['clock.gate > scope.a', 'tone.signal > out']))
    expect(code).toEndWith(lines('const toneOut = tone();', 'const clockOut = clock();', 'scope({ a: clockOut.gate });', '', 'out = toneOut.signal;'))
    expect(patch.channels.cv ?? 0).toBe(0)
  })

  test('calls machines with a scope that have no outputs, also if the scope is in another one', () => {
    const graph = createGraph({ a: 'Source', show: 'Show', outer: 'Outer' }, ['a.mono > show.a', 'a.control > show.x', 'a.mono > outer.signal', 'a.mono > out'])
    const { code, problems, patch } = generate(graph, own)
    expect(problems).toEqual([])
    expect(code).toContain('\nshow({ a: aOut.mono, x: modulate(')
    expect(code).toContain('\nouter(aOut.mono);\n')
    expect(patch.params.filter(({ isScope }) => isScope).map(({ name }) => name).toSorted()).toEqual(['outer.show.view', 'show.view'])
  })

  test('needs no output', () => {
    const plate = generate(createGraph({ plate: 'Plate Reverb' }))
    expect(plate.code).not.toContain('out =')
    expect(plate.patch.channels).toMatchObject({ outputs: 0, cv: 1 })
    const clock = generate(createGraph({ clock: 'Clock' }))
    expect(clock.code).toBe(lines("const clock = useMachine('Clock');", '', 'clock();'))
    expect(clock.patch.channels.outputs).toBe(0)
  })

  test('has long calls on several lines', () => {
    const graph = createGraph({ first: 'Envelope', tone: 'Complex' }, ['first.level > tone.fold', 'first.level > tone.ratio', 'tone.signal > out'])
    expect(generate(graph).code).toContain(
      lines(
        'const toneOut = tone({',
        '  ratio: modulate(toneRatio, toneRatioAmount * firstOut.level, { min: 0.25, max: 12, mid: 3 }),',
        '  fold: modulate(toneFold, toneFoldAmount * firstOut.level, { min: 0, max: 24 }),',
        '});',
      ),
    )
  })

  test('has names of its own that give way to those of the graph', () => {
    const graph = createGraph({ a: 'Source', aOut: 'Source', knobs: 'Knobs', knobsHz: 'Mono', knobsHzAmount: 'Mono' }, ['a.control > knobs.hz', 'aOut.control > knobsHz.x', 'knobs.hz > out'])
    const { code, knobs } = generate(graph, own)
    expect(code).toContain('const aOut2 = a();')
    expect(code).toContain("const aOut = useMachine('Source');")
    expect(knobs.map(({ name }) => name)).toEqual(['knobsHz2', 'knobsHzAmount2'])
  })

  test('has each standard machine without a warning', () => {
    for (const machine of ['Arpeggio', 'Beat', 'Pad', 'FM', 'Mixer', 'Tape Delay', 'Granular', 'Beat Repeat']) {
      const { graph, name } = addInstance(emptyGraph, machine, { x: 0, y: 0 })
      generate(connect(graph, { instance: name, port: 'signal' }, parseSocket('out')))
    }
  })

  test('keeps the names of the instances when others come and go', () => {
    const graph = createGraph({ clock: 'Clock', clock2: 'Clock', loop: 'Shift Register' }, ['clock2.gate > loop.clock'])
    const getPaths = (graph: Graph) => new Set(generate(graph).patch.instances.map(({ path }) => path))
    const added = addInstance(graph, 'Clock', { x: 0, y: 0 })
    expect(getPaths(graph)).toEqual(new Set(['clock', 'clock2', 'loop']))
    expect(getPaths(connect(added.graph, { instance: added.name, port: 'gate' }, parseSocket('loop.clock')))).toEqual(new Set(['clock', 'clock2', 'clock3', 'loop']))
    expect(getPaths(removeInstance(graph, 'clock'))).toEqual(new Set(['clock2', 'loop']))
  })
})

describe('a cable', () => {
  test('has the kind of its output', () => {
    const findPorts = (name: string) => listOutputs(createFinder()(name)!.patch!).map(({ name, kind, isPair }) => `${name} ${kind}${isPair ? ' pair' : ''}`)
    expect(findPorts('Clock')).toEqual(['gate gate', 'reset gate'])
    expect(findPorts('Divider')).toEqual(['gateA gate', 'gateB gate', 'gateC gate', 'gateD gate', 'gateFast gate'])
    expect(findPorts('Envelope')).toEqual(['level control', 'end gate'])
    expect(findPorts('Lowpass Gate')).toEqual(['signal sound', 'open control'])
    expect(findPorts('Mixer')).toEqual(['signal sound pair', 'send sound pair'])
  })

  test('takes a mono sound to both sides, and the average of a pair to a single one', () => {
    const source = { a: 'Source', x: 'Mono', y: 'Stereo' }
    const [mono, stereo] = [createGraph(source, ['a.mono > y.x', 'y.y > out']), createGraph(source, ['a.stereo > y.x', 'y.y > out'])]
    expect(playGraph(mono, 0.01, own).slice(0, 2).map(([sample]) => sample)).toEqual([2, 2])
    expect(playGraph(stereo, 0.01, own).slice(0, 2).map(([sample]) => sample)).toEqual([2, 4])
    const average = createGraph(source, ['a.stereo > x.x', 'x.y > out'])
    expect(generate(average, own).code).toContain('const xOut = x({ x: toMono(aOut.stereo) });')
    expect(playGraph(average, 0.01, own)[0]![0]).toBe(3)
    // Also from the input of the patch.
    expect(playGraph(createGraph({ x: 'Mono' }, ['in > x.x', 'x.y > out']), 0.01, own)[0]![0]).toBe(0.375)
  })

  test('fits machines whose inputs and outputs have numbers', () => {
    const machines = { a: 'Source', one: 'Numbers1', two: 'Numbers2', three: 'Numbers3', gain: 'Envelope' }
    const find = createFinder(own)
    expect(['Numbers1', 'Numbers2', 'Numbers3'].map((name) => listInputs(find(name)!.patch!).map(({ name, isPair }) => (isPair ? `${name} pair` : name)))).toEqual([['signal'], ['signal pair'], ['0', '1', '2']])
    const graph = createGraph(machines, ['a.stereo > one.signal', 'one.signal > two.signal', 'two.signal > three.1', 'gain.level > two.gain', 'three.1 > out'])
    const { code } = generate(graph, own)
    expect(code).toContain('const oneOut = one(toMono(aOut.stereo));')
    expect(code).toContain('const twoOut = two(toStereo(oneOut), {\n  gain: modulate(')
    expect(code).toContain('const threeOut = three([0, toMono(twoOut), 0]);')
    expect(code).toContain('out = threeOut[1];')
    expect(playGraph(graph, 0.01, own)[0]![0]).toBe(3)
    // Without a cable, they are silent.
    expect(generate(createGraph(machines), own).code).toContain('const twoOut = two([0, 0]);')
  })
})

describe('a cable into a param', () => {
  const machines = { a: 'Source', knobs: 'Knobs' }

  test('moves the knob by an amount', () => {
    const graph = createGraph(machines, ['a.control > knobs.hz', 'knobs.hz > out'])
    const { code, knobs, patch } = generate(graph, own)
    expect(code).toContain(
      lines(
        '// The knobs that a cable moves, and how far it does.',
        'const knobsHz = createParam(0, 100, 20, { mid: 10 });',
        'const knobsHzAmount = createParam(-1, 1, 0);',
        '',
        'const aOut = a();',
        'const knobsOut = knobs({',
        '  hz: modulate(knobsHz, knobsHzAmount * aOut.control, { min: 0, max: 100, mid: 10 }),',
        '});',
      ),
    )
    expect(knobs).toEqual([
      { name: 'knobsHz', instance: 'knobs', param: 'hz', isAmount: false },
      { name: 'knobsHzAmount', instance: 'knobs', param: 'hz', isAmount: true },
    ])
    // The others stay params of the machine.
    expect(patch.params.map(({ name }) => name)).toEqual(['knobsHz', 'knobsHzAmount', 'a.a', 'a.b', 'knobs.note', 'knobs.whole', 'knobs.on', 'knobs.hit', 'knobs.menu', 'knobs.steps'])
  })

  test('changes nothing at first, and no code when a knob is turned', () => {
    const graph = createGraph(machines, ['a.control > knobs.hz', 'knobs.hz > out'])
    expect(playGraph(graph, 0.01, own)[0]![0]).toBe(20)
    const turned = setAll(graph, { 'a.a': 0.5, 'knobs.hz': 10, 'knobs.menu': 'y' }, { 'knobs.hz': 1 })
    expect(generate(turned, own).code).toBe(generate(graph, own).code)
    // From the middle of the travel to its end.
    expect(playGraph(turned, 0.01, own)[0]![0]).toBeCloseTo(100, 9)
    const { knobs } = generate(turned, own)
    expect(Object.fromEntries(listPatchValues(turned, knobs))).toEqual({ 'a.a': 0.5, knobsHz: 10, knobsHzAmount: 1, 'knobs.menu': 'y' })
  })

  test('stays on the steps of the param', () => {
    const graph = setAll(createGraph(machines, ['a.control > knobs.whole', 'knobs.whole > out']), { 'a.a': 0.27, 'knobs.whole': 3 }, { 'knobs.whole': 1 })
    expect(generate(graph, own).code).toContain('const knobsWhole = createParam(0, 10, 5, { step: 1 });')
    // 5.7
    expect(playGraph(graph, 0.01, own)[0]![0]).toBe(6)
  })

  test('replaces the knob of a note, which arrives exactly', () => {
    const graph = setAll(createGraph(machines, ['a.control > knobs.note', 'knobs.note > out']), { 'a.a': 7.3 })
    const { code, knobs } = generate(graph, own)
    expect(code).toContain('const knobsOut = knobs({ note: aOut.control });')
    expect(knobs).toEqual([])
    expect(playGraph(graph, 0.01, own)[0]![0]).toBe(7.3)
  })

  test('is an ordinary one for an input called note', () => {
    const machines = { ...own, Tuned: 'cv.y = in.note;' }
    expect(generate(createGraph({ a: 'Source', b: 'Tuned' }, ['a.control > b.note']), machines).code).toContain('b({ note: aOut.control })')
  })

  test('turns on a button or a toggle above 0, next to the control', () => {
    for (const [port, creator] of [['on', 'createParam(0, 1, 0, { step: 1 })'], ['hit', 'createButton()']] as const) {
      const graph = createGraph(machines, [`a.control > knobs.${port}`, `knobs.${port} > out`])
      const { code, knobs } = generate(graph, own)
      const name = `knobs${port === 'on' ? 'On' : 'Hit'}`
      expect(code).toContain(`const ${name} = ${creator};`)
      expect(code).toContain(`knobs({ ${port}: ${name} || aOut.control > 0 })`)
      expect(knobs).toEqual([{ name, instance: 'knobs', param: port, isAmount: false }])
      expect([-1, 0, 0.1].map((a) => playGraph(setAll(graph, { 'a.a': a }), 0.01, own)[0]![0])).toEqual([0, 0, 1])
      expect(play(generate(graph, own).patch, new Map([['a.a', -1], [name, 1]]), 0.01)[0]![0]).toBe(1)
    }
  })
})

describe('a loop', () => {
  test('gets a zbuf for each side of the newest cable', () => {
    const graph = createGraph({ mixer: 'Mixer', echo: 'Tape Delay' }, ['in > mixer.a', 'mixer.send > echo.signal', 'mixer.signal > out', 'echo.signal > mixer.b'])
    const { code, delayedCables } = generate(graph)
    expect(delayedCables.map(describeCable)).toEqual(['echo.signal > mixer.b'])
    expect(code).toContain(
      lines(
        '// What closes a loop arrives one sample later.',
        'const mixerBLoop = createZbufs(2);',
        '',
        'const mixerOut = mixer({ a: [in[0], in[1]], b: [mixerBLoop[0].read(), mixerBLoop[1].read()] });',
        'const echoOut = echo({ signal: mixerOut.send });',
        '',
        'mixerBLoop[0].write(echoOut.signal[0]);',
        'mixerBLoop[1].write(echoOut.signal[1]);',
        '',
        'out = mixerOut.signal;',
      ),
    )
  })

  test('works with control signals, and from a machine to itself', () => {
    const add = { Add: 'cv.y = in.x + 1;' }
    const alone = createGraph({ a: 'Add' }, ['a.y > a.x', 'a.y > out'])
    expect(generate(alone, add).code).toContain('const aXLoop = createZbuf();')
    // Counts the samples.
    expect(Array.from(playGraph(alone, 0.01, add)[0]!.slice(0, 4))).toEqual([1, 2, 3, 4])
    const two = createGraph({ a: 'Add', b: 'Add' }, ['a.y > b.x', 'b.y > a.x', 'b.y > out'])
    expect(Array.from(playGraph(two, 0.01, add)[0]!.slice(0, 4))).toEqual([2, 4, 6, 8])
    // The end of an envelope starts a second one, which starts the first.
    generate(createGraph({ a: 'Envelope', b: 'Envelope' }, ['a.end > b.gate', 'b.end > a.gate', 'a.level > b.decayMs']))
  })

  test('has the average of a pair for a single number', () => {
    const graph = createGraph({ gate: 'Lowpass Gate', plate: 'Plate Reverb' }, ['gate.signal > plate.signal', 'plate.signal > gate.signal', 'plate.signal > out'])
    expect(generate(graph).code).toContain('gateSignalLoop.write(toMono(plateOut.signal));')
  })

  test('goes through the knobs too', () => {
    const graph = createGraph({ a: 'Clock', b: 'Envelope' }, ['a.gate > b.gate', 'b.level > a.rateHz'])
    const { code, delayedCables } = generate(graph)
    expect(delayedCables.map(describeCable)).toEqual(['b.level > a.rateHz'])
    expect(code).toContain('modulate(aRateHz, aRateHzAmount * aRateHzLoop.read(), {')
  })

  test('keeps its delay in the same place when anything else changes', () => {
    const machines = { a: 'Add', b: 'Add', c: 'Add', d: 'Add' }
    const add = { Add: 'const k = createParam(0, 1, 0);\ncv.y = in.x + in.z + k;' }
    const findDelayed = (graph: Graph) => generate(graph, add).delayedCables.map(describeCable)
    const loop = createGraph(machines, ['a.y > b.x', 'b.y > c.x', 'c.y > a.x'])
    expect(findDelayed(loop)).toEqual(['c.y > a.x'])
    // More cables, also those that close further loops, leave it where it is.
    let graph = loop
    let delayed = findDelayed(graph)
    for (const cable of ['d.y > a.z', 'b.y > d.x', 'a.y > d.z', 'c.y > b.z', 'd.y > c.k']) {
      const [from, to] = cable.split(' > ').map(parseSocket) as [Socket, Socket]
      graph = connect(graph, from, to)
      const now = findDelayed(graph)
      expect(now.filter((other) => other !== cable)).toEqual(delayed)
      delayed = now
    }
    // Without a cable, no other one gets a delay.
    for (const { to } of graph.cables) {
      const now = findDelayed(disconnect(graph, to))
      expect(now.every((cable) => delayed.includes(cable))).toBe(true)
    }
    // Neither does the order of the instances matter.
    expect(findDelayed({ ...graph, instances: graph.instances.toReversed() })).toEqual(delayed)
  })
})

describe('what is missing', () => {
  const machines = { a: 'Source', gone: 'Gone', broken: 'Broken', silent: 'Silent', knobs: 'Knobs', x: 'Mono' }

  test('is left out of the code and reported', () => {
    const cables = ['a.gone > knobs.hz', 'a.mono > knobs.gone', 'gone.y > x.x', 'a.mono > gone.x', 'broken.y > knobs.whole', 'a.mono > knobs.menu', 'a.mono > knobs.steps', 'knobs.hz > out']
    const graph = setAll(createGraph(machines, cables), { 'gone.k': 1, 'knobs.hz': 30 })
    const { code, problems, patch } = generate(graph, own)
    expect(problems.map(({ message, instance, cable }) => `${instance ?? describeCable(cable)}: ${message}`)).toEqual([
      'gone: There is no machine "Gone"',
      'broken: The machine "Broken" has errors',
      'silent: The machine "Silent" has neither outputs nor a scope',
      'a.gone > knobs.hz: "a" has no output "gone"',
      'a.mono > knobs.gone: "knobs" has no input or param "gone"',
      'gone.y > x.x: There is no machine "Gone"',
      'a.mono > gone.x: There is no machine "Gone"',
      'broken.y > knobs.whole: The machine "Broken" has errors',
      'a.mono > knobs.menu: "menu" of "knobs" is a menu, which takes no cable',
      'a.mono > knobs.steps: "steps" of "knobs" is a table, which takes no cable',
    ])
    expect(code).not.toMatch(/gone|broken|silent/i)
    // The knob without its cable is that of the machine again, with the same value.
    expect(patch.params.map(({ name }) => name)).toContain('knobs.hz')
    expect(playGraph(graph, 0.01, own)[0]![0]).toBe(30)
  })

  test('comes back with the machine', () => {
    const graph = createGraph(machines, ['gone.y > x.x', 'x.y > out'])
    const { code, problems } = generate(graph, { ...own, Gone: 'cv.y = 7;' })
    expect(problems.map(({ instance }) => instance)).toEqual(['broken', 'silent'])
    expect(code).toContain('const xOut = x({ x: goneOut.y });')
  })

  test('does not count for a loop', () => {
    const graph = createGraph({ a: 'Mono', b: 'Mono' }, ['a.gone > b.x', 'b.y > a.x'])
    expect(generate(graph, own).delayedCables).toEqual([])
  })

  test('tells beforehand which cables cannot be connected', () => {
    const graph = createGraph(machines)
    const find = (from: string, to: string, machines = own) => findCableProblem(graph, parseSocket(from), parseSocket(to), createFinder(machines))
    expect(find('a.stereo', 'x.x')).toBeNull()
    expect(find('a.control', 'knobs.hz')).toBeNull()
    expect(find('in', 'out')).toBeNull()
    expect(find('a.control', 'knobs.menu')).toBe('"menu" of "knobs" is a menu, which takes no cable')
    expect(find('gone.y', 'x.x')).toBe('There is no machine "Gone"')
    const player = { ...own, Mono: 'const sample = createAudioFile(); cv.y = sample[0].read(in.x);' }
    expect(find('a.mono', 'x.sample', player)).toBe('"sample" of "x" is an audio file, which takes no cable')
    // The params of a machine in a machine belong to that.
    const nested = { ...own, Mono: "const inner = useMachine('Knobs');\ncv.y = inner().hz + in.x;" }
    expect(find('a.mono', 'x.inner.hz', nested)).toBe('"inner.hz" belongs to a machine inside of "x", so it takes no cable')
  })

  test('gives a problem for each cable that is not connected', () => {
    const { connections, problems } = findConnections(createGraph(machines, ['a.mono > x.x', 'gone.y > knobs.hz']), createFinder(own))
    expect(connections).toHaveLength(1)
    expect(problems.filter(({ cable }) => cable)).toHaveLength(1)
  })
})

test('a recipe plays the same as a graph', async () => {
  const recipes = await Bun.file(join(import.meta.dir, '../docs/recipes.md')).text()
  const [, original] = /^### Two evolving melodies$[^]*?^```c\n([^]*?)^```$/m.exec(recipes)!
  // Only what a graph cannot say is another way: it moves a knob where the recipe computes a value.
  let recipe = `const { modulate } = useLib('std_utils');\n${original}`
  for (const [from, to] of [
    ['length: 16, chance: restless * change', 'length: 16, chance: modulate(0, 0.25 * change, { min: 0, max: 1, mid: 0.2 })'],
    ['length: 7, chance: restless * change', 'length: 7, chance: modulate(0, 0.25 * change, { min: 0, max: 1, mid: 0.2 })'],
    ['fold: 4 + 18 * bright * light', 'fold: modulate(4, 0.45 * light, { min: 0, max: 24 })'],
    ['fold: 16 * bright * (1 - light)', 'fold: modulate(9.6, -0.4 * light, { min: 0, max: 24 })'],
    ['const restless = createParam(0, 0.5, 0.25);\n', ''],
    ['const bright = createParam(0, 1, 0.6);\n', ''],
  ] as const) {
    expect(recipe.split(from)).toHaveLength(2)
    recipe = recipe.replace(from, to)
  }
  const { patch, diagnostics } = compileWith(recipe)
  expect(describeDiagnostics(recipe, diagnostics)).toEqual([])

  const voice = (name: string) => [`${name}Loop.value > ${name}Notes.value`, `${name}Loop.gate > ${name}Notes.gate`, `${name}Notes.note > ${name}Tone.note`, `swell.level > ${name}Tone.fold`, `${name}Tone.signal > ${name}Gate.signal`, `wander.level > ${name}Loop.chance`]
  const connected = createGraph(
    {
      clock: 'Clock', lowClock: 'Clock', highLoop: 'Shift Register', lowLoop: 'Shift Register', highNotes: 'Quantizer', lowNotes: 'Quantizer', highTone: 'Complex', lowTone: 'Complex',
      highGate: 'Lowpass Gate', lowGate: 'Lowpass Gate', wander: 'Envelope', swell: 'Envelope', echo: 'Tape Delay', mixer: 'Mixer', plate: 'Plate Reverb', accent: 'Math',
    },
    [
      'clock.gate > highLoop.clock', 'clock.reset > highLoop.reset', 'lowClock.gate > lowLoop.clock', 'lowClock.reset > lowLoop.reset', ...voice('high'), ...voice('low'),
      'highLoop.gate > accent.a', 'highLoop.value > accent.b', 'accent.product > highGate.level', 'lowLoop.gate > lowGate.level',
      'highGate.signal > echo.signal', 'echo.signal > mixer.a', 'lowGate.signal > mixer.b', 'mixer.signal > plate.signal', 'plate.signal > out',
    ],
  )
  const graph = setAll(
    connected,
    {
      'clock.width': 0.1, 'lowClock.width': 0.1, 'lowClock.noteLength': '1/8',
      'wander.loop': 1, 'wander.attackMs': 9000, 'wander.decayMs': 7000, 'swell.loop': 1, 'swell.attackMs': 10000, 'swell.decayMs': 10000, 'swell.decayBend': 0,
      'highLoop.length': 16, 'highLoop.chance': 0, 'lowLoop.length': 7, 'lowLoop.chance': 0, 'lowLoop.seed': 5,
      'highNotes.root': 57, 'highNotes.range': 10, 'lowNotes.root': 33, 'lowNotes.range': 5, 'highTone.fold': 4, 'lowTone.fold': 9.6,
      'accent.amountB': 0.7, 'accent.offset': 0.3, 'mixer.levelB': 0.8, 'mixer.output': 5.1,
    },
    { 'highLoop.chance': 0.25, 'lowLoop.chance': 0.25, 'highTone.fold': 0.45, 'lowTone.fold': -0.4 },
  )
  const [expected, actual] = [play(patch!, new Map(), 12), playGraph(graph, 12)]
  expect(actual).toHaveLength(2)
  expect(expected[0]!.some((sample) => Math.abs(sample) > 0.05)).toBe(true)
  // Compared as bytes, because a message with all samples would be endless.
  for (const side of [0, 1]) expect(Buffer.compare(Buffer.from(actual[side]!.buffer), Buffer.from(expected[side]!.buffer))).toBe(0)
}, 60000)

test('a cable does nothing while its amount is 0, if it has one', () => {
  const own = { Own: 'const note = createParam(0, 127, 60); const level = createParam(0, 1, 0.5); const mute = createParam(0, 1, 0, { step: 1 }); const hit = createButton(); out.signal = in.signal * level + note + mute + hit;' }
  const listIdle = (graph: Graph) => findConnections(graph, createFinder(own)).connections.filter(isIdle).map(({ cable }) => cable.to.port)
  const graph = createGraph({ lfo: 'LFO', own: 'Own' }, ['lfo.value > own.note', 'lfo.value > own.level', 'lfo.value > own.mute', 'lfo.value > own.hit', 'lfo.value > own', 'own > out'])
  expect(listIdle(graph)).toEqual(['level'])
  expect(listIdle({ ...graph, cables: graph.cables.map((cable) => ({ ...cable, amount: 0.1 })) })).toEqual([])
})
