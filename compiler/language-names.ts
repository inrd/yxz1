import type { IrExpression } from './ir'
import { curveName, languageFunctions } from './language-functions'

/** How a patch uses a lib. */
export const libExample = "const filters = useLib('Filters');"

/** How a patch uses a machine. */
export const machineExample = "const kick = useMachine('Drum');"

/** With what a knob of the machine starts at. */
export const startExample = "const kick = useMachine('Drum', { decay: 200 });"

/** The statement that tells how the page shows the params, with its options. */
export const panelName = 'panel'
export const panelOptions: readonly string[] = ['color', 'background', 'big', 'rows']
export const panelExample = "panel({ color: 'blue', rows: [[cutoff, resonance]] });"

/** What can only be the whole value of a declaration, with an example of each. */
export const creators = new Map([
  ['createParam', 'const gain = createParam(0, 1, 0.5);'],
  ['createButton', 'const play = createButton();'],
  ['createParamTable', 'const levels = createParamTable(8, 0, 1, 0.5);'],
  ['createParamMatrix', "const amounts = createParamMatrix(['dry', 'drive'], ['left', 'right'], 0, 1, 0);"],
  ['createParamCurve', 'const shape = createParamCurve(0, 1, [[0, 0], [0.1, 1], [1, 0, 4]]);'],
  ['createScope', 'const view = createScope({ seconds: 2, min: 0, max: 1 });'],
  ['createAudioFile', 'const kick = createAudioFile();'],
  ['createAudioFiles', 'const samples = createAudioFiles(16);'],
  ['createZbuf', 'const z = createZbuf();'],
  ['createZbufs', 'const zs = createZbufs(4);'],
  ['createDelay', 'const echo = createDelay(secToSamples(1));'],
  ['createDelays', 'const lines = createDelays([1031, 1327]);'],
  ['createTimer', 'const timer = createTimer();'],
  ['createTable', 'const notes = createTable([57, 60, 64]);'],
  ['createTables', 'const patterns = createTables([[57, 60, 64], [55, 59, 62]]);'],
  ['useLib', libExample],
  ['useMachine', machineExample],
])

/** Those of the creators for what the page shows, which only the patch itself can call, not its functions, loops and branches, with what each creates. */
export const paramCreators = new Map([
  ['createParam', 'a param'],
  ['createButton', 'a button'],
  ['createParamTable', 'a param table'],
  ['createParamMatrix', 'a matrix'],
  ['createParamCurve', 'a curve'],
  ['createScope', 'a scope'],
  ['createAudioFile', 'an audio file'],
  ['createAudioFiles', 'a list of audio files'],
])

/** The names that read as a number without being declared. */
export const languageValues = new Map<string, IrExpression>([
  ['pi', { kind: 'constant', type: 'sample', value: Math.PI }],
  ['samplerate', { kind: 'sampleRate', type: 'sample' }],
  ['tempo', { kind: 'tempo', type: 'sample' }],
  ['beats', { kind: 'beats', type: 'sample' }],
])

/** The names that a patch cannot declare. */
export const languageNames: ReadonlySet<string> = new Set([
  'in',
  'out',
  'cv',
  ...creators.keys(),
  ...languageValues.keys(),
  ...languageFunctions.keys(),
  curveName,
  panelName,
])
