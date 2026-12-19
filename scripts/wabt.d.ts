// The parts of wabt in use. The package ships without types.
declare module 'wabt' {
  interface WasmModule {
    resolveNames(): void
    validate(): void
    toBinary(options: object): { buffer: Uint8Array }
    destroy(): void
  }
  export default function initWabt(): Promise<{
    parseWat(filename: string, source: string): WasmModule
  }>
}
