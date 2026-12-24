import { expect, test } from 'bun:test'
import { compileCode, standardSources } from './code-sources'
import { getShortLabels, getShortName, groupParams, type ParamList } from './param-groups'

const machines = new Map([
  ['Kick', 'const decay = createParam(0, 1, 0.5); const steps = createParamTable(2, 0, 1, 0); const hit = createButton(); out[0] = decay + steps.read(0) + hit;'],
  ['Plain', 'out[0] = 1;'],
  ['Drums', "const kick = useMachine('Kick'); const level = createParam(0, 1, 0.5); const plain = useMachine('Plain'); out[0] = kick() * level + plain();"],
  ['Only', "const kick = useMachine('Kick'); out[0] = kick();"],
])

/** The names, with those of a group below its path. */
const describeList = ({ params, groups }: ParamList): unknown[] => [
  ...params.map(({ name }) => name),
  ...groups.map(({ instance, ...list }) => ({ [instance.path]: describeList(list) })),
]

function group(code: string): unknown[] {
  const { params, instances } = compileCode(code, { ...standardSources, machines }).patch!
  return describeList(groupParams(params, instances))
}

test('a patch without machines has no groups', () => {
  expect(group('const a = createParam(0, 1, 0); const b = createButton(); out[0] = a + b;')).toEqual(['a', 'b'])
})

test('the params of the patch come first, then a group for each instance', () => {
  const code = `const kick = useMachine('Kick'); const kick2 = useMachine('Kick'); out[0] = kick() + kick2({ decay: 1, hit: 0 });
    const last = createParam(0, 1, 0); out[1] = last;`
  expect(group(code)).toEqual(['last', { kick: ['kick.decay', 'kick.steps', 'kick.hit'] }, { kick2: ['kick2.steps'] }])
})

test('machines in machines have groups in the group, and none without params', () => {
  const kick = (path: string) => ({ [path]: [`${path}.decay`, `${path}.steps`, `${path}.hit`] })
  const code = "const drums = useMachine('Drums'); const plain = useMachine('Plain'); const only = useMachine('Only'); out[0] = drums() + plain() + only();"
  expect(group(code)).toEqual([{ drums: ['drums.level', kick('drums.kick')] }, { only: [kick('only.kick')] }])
})

test('the short name is the one in the machine', () => {
  expect(['level', 'drums.kick.decay'].map(getShortName)).toEqual(['level', 'decay'])
})

test.each([
  [['loopStart', 'loopEnd'], ['S', 'E']],
  [['startLoop', 'endLoop'], ['S', 'E']],
  [['v.LOOP_START', 'v.loopEnd'], ['S', 'E']],
  [['start', 'end', 'hold'], ['S', 'E', 'H']],
  // Which word matters is not clear.
  [['loopStart', 'hold'], ['loopStart', 'H']],
  [['v.holdPosition'], ['holdPosition']],
  [['hold'], ['hold']],
  // The same letter.
  [['loopStart', 'loopStop', 'loopEnd'], ['loopStart', 'loopStop', 'E']],
  [['start1', 'start2'], ['start1', 'start2']],
  [['a', 'a'], ['a', 'a']],
  [['_', 'b'], ['_', 'B']],
  [[], []],
])('the short labels for %j are %j', (names, labels) => {
  expect(getShortLabels(names)).toEqual(labels)
})
