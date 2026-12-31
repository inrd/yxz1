import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { themes } from './themes'

const read = (file: string) => readFileSync(`${import.meta.dir}/${file}`, 'utf8')
const blocks = [...read('themes.css').matchAll(/^:root(?:\[data-theme='(.+?)'\])? \{([^}]*)\}/gm)]
const colors = new Map(blocks.map(([, id = themes[0].id, body]) => [id, new Map([...body!.matchAll(/--([\w-]+): ([^;]+);/g)].map(([, name, value]) => [name!, value!]))]))

/** From 1 to 21, as the web guidelines for accessibility define it. */
function getContrast(a: string, b: string): number {
  const getLuminance = (color: string) => {
    const [red, green, blue] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!
  }
  const [low, high] = [getLuminance(a), getLuminance(b)].toSorted((a, b) => a - b)
  return (high! + 0.05) / (low! + 0.05)
}

test('each theme of the menu has its colors, in the same order', () => {
  expect([...colors.keys()]).toEqual(themes.map(({ id }) => id))
})

test('every variable of the styles is one of a theme or of the styles themselves', () => {
  const styles = read('style.css')
  const own = new Set([...styles.matchAll(/--([\w-]+):/g)].map(([, name]) => name))
  const used = [...styles.matchAll(/var\(--([\w-]+)\)/g)].map(([, name]) => name!)
  // The script of the page sets these.
  const fromCode = new Set(['turn', 'angle', 'start', 'sweep', 'count', 'position', 'share', 'x', 'y', 'low', 'high', 'line', 'code-size', 'signal', 'cable-opacity', 'columns', 'row-characters', 'column-characters'])
  expect(used.filter((name) => !own.has(name) && !fromCode.has(name) && !colors.get(themes[0].id)!.has(name))).toEqual([])
})

describe.each(themes.map(({ id }) => id))('%s', (id) => {
  const theme = colors.get(id)!

  test('has all colors', () => {
    expect([...theme.keys()]).toEqual([...colors.get(themes[0].id)!.keys()])
  })

  test('has text that can be read', () => {
    const pairs = [
      ...['chassis', 'chassis-light', 'chassis-dark', 'strip', 'strip-sound', 'strip-control', 'strip-gate', 'screen', 'button', 'button-hover', 'button-pressed', 'selection'].map((back) => ['text', back]),
      ...['chassis', 'chassis-light', 'chassis-dark', 'strip', 'strip-sound', 'strip-control', 'strip-gate', 'screen'].map((back) => ['text-dim', back]),
      ...['text-on-plate', 'text-dim-on-plate', 'error-on-plate'].map((text) => [text, 'plate']),
      ...['keyword', 'name', 'number', 'string', 'error', 'comment'].map((text) => [text, 'screen']),
      ...['name', 'keyword', 'ok', 'error', 'warning'].map((text) => [text, 'chassis-dark']),
      ...['chassis', 'chassis-dark', 'selection'].map((back) => ['own', back]),
      ['ok', 'button-pressed'],
      ['on-accent', 'accent'],
    ] as Array<[string, string]>
    const hard = pairs.filter(([text, back]) => getContrast(theme.get(text)!, theme.get(back)!) < 4.5)
    expect(hard.map(([text, back]) => `${text} on ${back}: ${getContrast(theme.get(text)!, theme.get(back)!).toFixed(2)}`)).toEqual([])
  })

  test('has cables and signals that stand out', () => {
    for (const name of ['cable-sound', 'cable-control', 'cable-gate', 'signal-left', 'signal-right']) expect(getContrast(theme.get(name)!, theme.get('screen')!), name).toBeGreaterThan(3)
  })
})
