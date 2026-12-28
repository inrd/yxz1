import { expect } from 'bun:test'
import { compile, type CompiledPatch } from '../compiler/compile'
import { describeDiagnostics } from '../compiler/test-utils'
import { standardLibs } from '../libs'
import { standardMachines as machines } from '../machines'
import type { FindMachine } from './connections'
import { generateCode, type GeneratedPatch } from './generate-code'
import { connect, emptyGraph, inputNode, outputNode, type Graph, type Socket } from './graph'

const standardMachines = new Map(Array.from(machines, ([name, { code }]) => [name, code]))

/** Compiles code with the standard machines and further ones, by their names. */
export function compileWith(code: string, ownMachines: Record<string, string> = {}) {
  return compile(code, standardLibs, { machines: new Map([...standardMachines, ...Object.entries(ownMachines)]), standardLibs, standardMachines })
}

const compiledMachines = new Map<string, ReturnType<typeof compile>>()

/** Finds the standard machines and further ones. */
export function createFinder(ownMachines: Record<string, string> = {}): FindMachine {
  return (name) => {
    const code = ownMachines[name] ?? standardMachines.get(name)
    if (code === undefined) return null
    const result = compiledMachines.get(code) ?? compileWith(code, ownMachines)
    compiledMachines.set(code, result)
    return result
  }
}

/** A place in a graph, as in "clock.gate". What stands alone is the port of the input or the output of the patch. */
export function parseSocket(text: string): Socket {
  const [instance, port] = text.split(/\.(.*)/) as [string, string?]
  return { instance, port: port ?? 'signal' }
}

/** A graph from the names of its instances with their machines, and cables as in "clock.gate > loop.clock". */
export function createGraph(instances: Record<string, string>, cables: readonly string[] = []): Graph {
  const graph: Graph = { ...emptyGraph, instances: Object.entries(instances).map(([name, machine]) => ({ name, machine, x: 0, y: 0, values: {} })) }
  return cables.reduce((graph, cable) => {
    const [from, to] = cable.split(' > ').map(parseSocket) as [Socket, Socket]
    expect(from.instance).not.toBe(outputNode)
    expect(to.instance).not.toBe(inputNode)
    return connect(graph, from, to)
  }, graph)
}

/** The code of a graph, which has to compile without any warning, and the patch that it gives. */
export function generate(graph: Graph, ownMachines: Record<string, string> = {}): GeneratedPatch & { patch: CompiledPatch } {
  const generated = generateCode(graph, createFinder(ownMachines))
  const { patch, diagnostics } = compileWith(generated.code, ownMachines)
  expect(describeDiagnostics(generated.code, diagnostics)).toEqual([])
  return { ...generated, patch: patch! }
}

/** Describes a cable in the same way as `createGraph` takes it. */
export function describeCable({ from, to }: { from: Socket; to: Socket }): string {
  const [start, end] = [from, to].map(({ instance, port }) => (instance === inputNode || instance === outputNode ? instance : `${instance}.${port}`))
  return `${start} > ${end}`
}
