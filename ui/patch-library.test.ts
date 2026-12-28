import { describe, expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import type { ParamValue } from './param-values'
import { libKind, machineKind, PatchLibrary, type KeyValueStorage } from './patch-library'

/** Like `localStorage`, with room for a limited number of characters. */
class FakeStorage implements KeyValueStorage {
  readonly items = new Map<string, string>()
  writes = 0

  constructor(public room = Infinity) {}

  get length(): number {
    return this.items.size
  }

  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null
  }

  getItem(key: string): string | null {
    return this.items.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    const others = [...this.items].filter(([other]) => other !== key)
    const size = others.reduce((sum, [key, value]) => sum + key.length + value.length, key.length + value.length)
    if (size > this.room) throw new DOMException('Full', 'QuotaExceededError')
    this.items.set(key, value)
    this.writes++
  }

  removeItem(key: string): void {
    this.items.delete(key)
  }
}

const content = (code: string, params: Array<[string, ParamValue]> = []) => ({ code, params: new Map(params) })
const names = (library: PatchLibrary) => library.list().map(({ name }) => name)

describe('the first start', () => {
  test('makes the code from before the first patch', () => {
    const storage = new FakeStorage()
    storage.setItem('yxz1.code', 'mine')
    const library = new PatchLibrary(storage)
    library.ensurePatch('initial', 'mine')
    expect(library.list()).toMatchObject([{ name: 'Patch', code: 'mine', params: new Map() }])
    expect(storage.getItem('yxz1.code')).toBe('mine')
    expect(new PatchLibrary(storage).list()).toEqual(library.list())
  })

  test('takes empty code as code', () => {
    const library = new PatchLibrary(new FakeStorage())
    library.ensurePatch('initial', '')
    expect(library.list()[0]!.code).toBe('')
  })

  test('starts with the initial code if there is none', () => {
    const library = new PatchLibrary(new FakeStorage())
    library.ensurePatch('initial', null)
    expect(library.list()[0]!.code).toBe('initial')
  })

  test('tells whether nothing was there before', () => {
    const storage = new FakeStorage()
    expect(new PatchLibrary(new FakeStorage()).ensurePatch('initial', 'mine')).toBe(false)
    expect(new PatchLibrary(storage).ensurePatch('initial', null)).toBe(true)
    expect(new PatchLibrary(storage).ensurePatch('initial', null)).toBe(false)
  })

  test('creates a single patch if two tabs start at once', () => {
    const storage = new FakeStorage()
    const tabs = [new PatchLibrary(storage), new PatchLibrary(storage)]
    for (const tab of tabs) tab.ensurePatch('initial', 'mine')
    expect(new PatchLibrary(storage).list()).toHaveLength(1)
  })

  test('only happens once', () => {
    const storage = new FakeStorage()
    new PatchLibrary(storage).create('Bass', content('a'))
    const library = new PatchLibrary(storage)
    library.ensurePatch('initial', 'mine')
    expect(names(library)).toEqual(['Bass'])
  })
})

describe('saving', () => {
  test('keeps code and positions for the next visit', () => {
    const storage = new FakeStorage()
    const library = new PatchLibrary(storage)
    const { id } = library.create('Bass', content('a'))
    const params: Array<[string, ParamValue]> = [['cutoff', 0.1 + 0.2], ['wave', 'saw'], ['steps', [1, 0.1 + 0.2]], ['shape', [[0, 0], [0.1 + 0.2, 1, 4], [1, 0]]], ['amounts', { 'dry left': 0.1 + 0.2 }], ['view', { seconds: 0.5, range: 'unipolar' }], ['__proto__', 1]]
    library.update(id, content('b\n"\u2028', params))
    expect(new PatchLibrary(storage).get(id)).toEqual({ id, name: 'Bass', ...content('b\n"\u2028', params) })
  })

  test('only writes what changed', () => {
    const storage = new FakeStorage()
    const library = new PatchLibrary(storage)
    const { id } = library.create('Bass', content('a'))
    library.create('Lead', content('b'))
    const { writes } = storage
    library.update(id, content('a'))
    expect(storage.writes).toBe(writes)
    library.update(id, content('c'))
    expect(storage.writes).toBe(writes + 1)
  })

  test('does not share the positions with the caller', () => {
    const library = new PatchLibrary(null)
    const params = new Map([['a', 1]])
    const { id } = library.create('Bass', content(''))
    library.update(id, { code: '', params })
    params.set('a', 2)
    expect(library.get(id)!.params.get('a')).toBe(1)
  })
})

describe('names', () => {
  test('are unique', () => {
    const library = new PatchLibrary(new FakeStorage())
    const { id } = library.create('Bass', content('a'))
    library.create('Bass', content('b'))
    library.duplicate(id)
    expect(names(library)).toEqual(['Bass', 'Bass 2', 'Bass copy'])
    expect(library.list()[2]).toMatchObject({ code: 'a' })
  })

  test('can be changed to free ones, without a new id', () => {
    const storage = new FakeStorage()
    const library = new PatchLibrary(storage)
    const { id } = library.create('Bass', content('a'))
    library.create('Lead', content('b'))
    expect(library.rename(id, ' drums/kick ')).toBeNull()
    expect(library.rename(id, 'lead')).toBe('There already is a patch "Lead"')
    expect(library.rename(id, ' ')).toBe('A patch needs a name')
    expect(library.rename(id, 'Drums/Kick')).toBeNull()
    expect(new PatchLibrary(storage).get(id)).toMatchObject({ name: 'Drums/Kick', code: 'a' })
  })
})

describe('libs', () => {
  test('are kept apart from patches, also with the same names', () => {
    const storage = new FakeStorage()
    const patches = new PatchLibrary(storage)
    const libs = new PatchLibrary(storage, libKind)
    const patch = patches.create('Filters', content('a'))
    const lib = libs.create('Filters', content('b'))
    patches.refresh(`yxz1.lib.${lib.id}`)
    expect(patches.list()).toEqual([patch])
    expect(new PatchLibrary(storage).list()).toEqual([patch])
    expect(new PatchLibrary(storage, libKind).list()).toEqual([lib])
  })

  test('only have names that a patch can use', () => {
    const libs = new PatchLibrary(null, libKind)
    const names = ['Filters', ' it\'s "my" \\ lib ', 'a\tb', '"', "' x", 'drums/kick // ü 🎹', '\u2028', 'x'.repeat(200)]
    for (const name of names) libs.create(name, content('export const LEVEL = 1;'))
    const saved = new Map(libs.list().map(({ name, code }) => [name, code]))
    expect(saved.size).toBe(names.length)
    for (const name of saved.keys()) {
      expect(compile(`const lib = useLib('${name}'); out[0] = lib.LEVEL;`, saved).diagnostics).toEqual([])
    }
  })

  test('say why a name is not possible', () => {
    const libs = new PatchLibrary(null, libKind)
    const { id } = libs.create('Filters', content(''))
    libs.create('Waves', content(''))
    expect(libs.rename(id, "Bob's")).toBe('The name of a lib cannot contain quotes or backslashes')
    expect(libs.rename(id, 'waves')).toBe('There already is a lib "Waves"')
    expect(libs.rename(id, '')).toBe('A lib needs a name')
    expect(libs.get(id)!.name).toBe('Filters')
  })

  test('are saved once deleting a patch makes room', () => {
    const storage = new FakeStorage(200)
    const patches = new PatchLibrary(storage)
    const libs = new PatchLibrary(storage, libKind)
    const { id } = patches.create('Bass', content('x'.repeat(60)))
    libs.create('Filters', content('y'.repeat(60)))
    expect(libs.hasUnsaved).toBe(true)
    patches.remove(id)
    libs.save()
    expect(libs.problem).toBeNull()
    expect(new PatchLibrary(storage, libKind).list()).toHaveLength(1)
  })
})

test('machines leave the numbers of the test source alone', () => {
  const storage = new FakeStorage()
  storage.setItem('yxz1.machine.beat', '1234')
  const machines = new PatchLibrary(storage, machineKind)
  expect(machines.list()).toEqual([])
  expect(machines.problem).toBeNull()
  expect(machines.create('Say "hi"', content('')).name).toBe('Say hi')
  expect(new PatchLibrary(storage, machineKind).list()).toEqual(machines.list())
})

describe('standard libs', () => {
  const filters = { id: 'standard.std_filters', name: 'std_filters', ...content('standard') }
  const create = (storage = new FakeStorage()) => new PatchLibrary(storage, libKind, [filters])

  test('can be found, but are neither in the list nor in the storage', () => {
    const storage = new FakeStorage()
    const libs = create(storage)
    expect(libs.get(filters.id)).toBe(filters)
    expect(libs.isStandard(filters.id)).toBe(true)
    expect(libs.list()).toEqual([])
    libs.save()
    expect(storage.length).toBe(0)
  })

  test('do not change', () => {
    const storage = new FakeStorage()
    const libs = create(storage)
    libs.update(filters.id, content('mine'))
    libs.rename(filters.id, 'mine')
    libs.remove(filters.id)
    expect(libs.get(filters.id)).toEqual({ id: 'standard.std_filters', name: 'std_filters', ...content('standard') })
    expect(storage.length).toBe(0)
  })

  test('become an own lib by duplicating them', () => {
    const libs = create()
    const copy = libs.duplicate(filters.id)
    expect(copy).toMatchObject({ name: 'std_filters copy', code: 'standard' })
    expect(libs.isStandard(copy.id)).toBe(false)
    expect(libs.duplicate(filters.id).name).toBe('std_filters copy 2')
    libs.update(copy.id, content('mine'))
    expect(libs.get(copy.id)!.code).toBe('mine')
  })

  test('keep their names', () => {
    const libs = create()
    const lib = libs.create('STD_filters', content(''))
    expect(lib.name).toBe('STD_filters 2')
    expect(libs.rename(lib.id, 'Std_Filters')).toBe('"std_filters" is the name of a standard lib')
    expect(names(libs)).toEqual(['STD_filters 2'])
  })

  test('leave own libs alone that had their names before', () => {
    const storage = new FakeStorage()
    const earlier = new PatchLibrary(storage, libKind)
    const same = earlier.create('std_filters', content('mine'))
    const texts = [...storage.items]
    const libs = create(storage)
    expect(libs.list()).toEqual([same])
    expect(libs.getCode()).toEqual(new Map([['std_filters', 'mine']]))
    expect([...storage.items]).toEqual(texts)
    // It can still be changed, and only loses its name if it is deleted.
    libs.update(same.id, content('mine too'))
    expect(libs.get(same.id)).toMatchObject({ name: 'std_filters', code: 'mine too' })
    libs.remove(same.id)
    expect(libs.getCode()).toEqual(new Map([['std_filters', 'standard']]))
    expect(libs.restore(same).name).toBe('std_filters 2')
  })

  test('are found by their exact names', () => {
    const storage = new FakeStorage()
    new PatchLibrary(storage, libKind).create('STD_filters', content('mine'))
    expect(create(storage).getCode()).toEqual(new Map([['std_filters', 'standard'], ['STD_filters', 'mine']]))
  })
})

describe('removing', () => {
  test('finds the neighbor, also of a patch that is gone', () => {
    const library = new PatchLibrary(new FakeStorage())
    const [a, b, c] = ['A', 'B', 'C'].map((name) => library.create(name, content('')))
    expect(library.findNeighbor(b!)).toBe(c!)
    expect(library.findNeighbor(c!)).toBe(b!)
    expect(library.findNeighbor(a!, ({ name }) => name !== 'B')).toBe(c!)
    library.remove(a!.id)
    expect(library.findNeighbor(a!)).toBe(b!)
    library.remove(b!.id)
    expect(library.findNeighbor(c!)).toBeUndefined()
  })

  test('can be undone', () => {
    const storage = new FakeStorage()
    const library = new PatchLibrary(storage)
    const bass = library.create('Bass', content('a', [['x', 1]]))
    library.remove(bass.id)
    expect(storage.length).toBe(0)
    expect(library.restore(bass)).toEqual(bass)
    expect(new PatchLibrary(storage).get(bass.id)).toEqual(bass)
  })

  test('is undone with another name if its own is taken', () => {
    const library = new PatchLibrary(new FakeStorage())
    const bass = library.create('Bass', content('a'))
    library.remove(bass.id)
    library.create('Bass', content('b'))
    expect(library.restore(bass)).toEqual({ ...bass, name: 'Bass 2' })
  })
})

describe('moving', () => {
  test('keeps the id, the code and the values, also for the next visit', () => {
    const storage = new FakeStorage()
    const [patches, machines] = [new PatchLibrary(storage), new PatchLibrary(storage, machineKind)]
    const { id } = patches.create('Bass', content('a', [['gain', 0.5]]))
    const moved = patches.moveTo(machines, id)
    expect(moved).toEqual({ id, name: 'Bass', ...content('a', [['gain', 0.5]]) })
    expect(new PatchLibrary(storage).list()).toEqual([])
    expect(new PatchLibrary(storage, machineKind).list()).toEqual([moved])
    machines.moveTo(patches, id)
    expect(new PatchLibrary(storage).list()).toEqual([moved])
    expect(new PatchLibrary(storage, machineKind).list()).toEqual([])
  })

  test('gives it another name if its own is taken or has quotes', () => {
    const [patches, machines] = [new PatchLibrary(null), new PatchLibrary(null, machineKind)]
    machines.create('BASS', content(''))
    expect(patches.moveTo(machines, patches.create('"Bass"', content('')).id).name).toBe('Bass 2')
    expect(patches.moveTo(machines, patches.create('"\\"', content('')).id).name).toBe('Machine')
  })

  test('works if there is only room for one of the two', () => {
    const storage = new FakeStorage(200)
    const [patches, machines] = [new PatchLibrary(storage), new PatchLibrary(storage, machineKind)]
    const { id } = patches.create('Bass', content('x'.repeat(80)))
    patches.moveTo(machines, id)
    expect(machines.hasUnsaved).toBe(false)
    expect(new PatchLibrary(storage, machineKind).get(id)!.name).toBe('Bass')
  })
})

describe('two tabs', () => {
  test('do not overwrite each other', () => {
    const storage = new FakeStorage()
    const one = new PatchLibrary(storage)
    const bass = one.create('Bass', content('a'))
    const lead = one.create('Lead', content('b'))
    const two = new PatchLibrary(storage)
    one.update(bass.id, content('a1'))
    two.update(lead.id, content('b1'))
    const saved = new PatchLibrary(storage)
    expect(saved.list().map(({ code }) => code)).toEqual(['a1', 'b1'])
  })

  test('follow changes, new patches and removed ones', () => {
    const storage = new FakeStorage()
    const one = new PatchLibrary(storage)
    const bass = one.create('Bass', content('a'))
    const two = new PatchLibrary(storage)
    const before = two.get(bass.id)
    expect(two.refresh(`yxz1.patch.${bass.id}`)).toBe(false)
    expect(two.get(bass.id)).toBe(before!)

    one.update(bass.id, content('b'))
    expect(two.refresh(`yxz1.patch.${bass.id}`)).toBe(true)
    expect(two.get(bass.id)!.code).toBe('b')
    const lead = one.create('Lead', content('c'))
    one.remove(bass.id)
    expect(two.refresh(null)).toBe(true)
    expect(two.list()).toEqual([lead])
    expect(two.refresh(null)).toBe(false)
    expect(two.refresh('yxz1.current')).toBe(false)
    expect(two.list()).toEqual([lead])
  })
})

describe('when the storage fails', () => {
  test('keeps the patches while the page is open and says so', () => {
    const library = new PatchLibrary(null)
    const { id } = library.create('Bass', content('a'))
    library.update(id, content('b'))
    library.refresh(null)
    expect(library.get(id)!.code).toBe('b')
    expect(library.problem).toContain('does not allow')
  })

  test('tries again once there is room', () => {
    const storage = new FakeStorage(300)
    const library = new PatchLibrary(storage)
    const bass = library.create('Bass', content('a'))
    const lead = library.create('Lead', content('b'))
    expect(library.problem).toBeNull()
    library.update(bass.id, content('x'.repeat(150)))
    expect(library.problem).toContain('full')
    expect(library.hasUnsaved).toBe(true)
    // What was saved before is still there, and what is newer is not replaced by it.
    expect(new PatchLibrary(storage).get(bass.id)!.code).toBe('a')
    library.refresh(null)
    expect(library.get(bass.id)!.code).toHaveLength(150)

    library.remove(lead.id)
    expect(library.problem).toBeNull()
    expect(new PatchLibrary(storage).get(bass.id)!.code).toHaveLength(150)
  })

  test('leaves what it cannot read', () => {
    const storage = new FakeStorage()
    const damaged = ['{"name":"Bass","co', 'null', '[]', '{"name":"Bass"}', '{"name":1,"code":""}']
    damaged.forEach((text, i) => storage.setItem(`yxz1.patch.${i}`, text))
    const library = new PatchLibrary(storage)
    expect(library.list()).toEqual([])
    expect(library.problem).toContain('yxz1.patch.0, yxz1.patch.1')
    library.ensurePatch('initial', 'mine')
    expect(library.list()).toMatchObject([{ code: 'initial' }])
    damaged.forEach((text, i) => expect(storage.getItem(`yxz1.patch.${i}`)).toBe(text))
  })

  test('reads the code even if the positions are damaged', () => {
    const storage = new FakeStorage()
    storage.setItem('yxz1.patch.1', '{"name":"Bass","code":"a","params":{"x":1,"y":null,"z":[],"v":[1,"2"],"w":[1,null]}}')
    storage.setItem('yxz1.patch.2', '{"name":"Lead","code":"b","params":7}')
    const library = new PatchLibrary(storage)
    expect(library.list().map(({ params }) => [...params])).toEqual([[['x', 1]], []])
  })

  test('works with a storage that always throws', () => {
    const fail = () => {
      throw new DOMException('No', 'SecurityError')
    }
    const library = new PatchLibrary({ getItem: fail, setItem: fail, removeItem: fail, key: fail, length: 1 })
    library.ensurePatch('initial', null)
    library.remove(library.create('Bass', content('a')).id)
    expect(names(library)).toEqual(['Patch'])
    expect(library.problem).not.toBeNull()
  })
})
