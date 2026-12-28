import { join } from 'node:path'
import { standardMachines } from '../machines'
import { machineGroups, readLabels } from '../machines/groups'
import { standardSources } from '../ui/code-sources'
import { readMachine } from '../ui/machine-info'
import { describeUsage, listEntryItems } from '../ui/machine-usage'

export const machineDocsPath = join(import.meta.dir, '../docs/machines.md')

const [start, end] = ['<!-- code -->', '<!-- /code -->']

/**
 * Writes what the code of the standard machines says about them into the page that describes them: a section for each
 * group, with an entry for each machine by the alphabet. What stands before the first entry of a section and below the
 * second comment in an entry is written by hand, and stays as it is, also if the machine has changed its group.
 */
export function updateMachineDocs(page: string): string {
  const [intro = '', ...sections] = page.split(/^(?=## )/m)
  const groupTexts = new Map<string, string>()
  const notes = new Map<string, string>()
  for (const section of sections) {
    const [text = '', ...entries] = section.split(/^(?=### )/m)
    groupTexts.set(/^## (.*)$/m.exec(text)![1]!, text)
    for (const entry of entries) {
      const name = /^### `(.*)`$/m.exec(entry)?.[1]
      if (name === undefined || !standardMachines.has(name)) throw new Error(`machines.md has an entry for "${name ?? entry.split('\n')[0]}", which is not a standard machine`)
      const [, note] = entry.split(end)
      if (note === undefined) throw new Error(`machines.md: the entry of "${name}" needs the comments "${start}" and "${end}"`)
      notes.set(name, note)
    }
  }
  const unknown = Array.from(groupTexts.keys()).find((group) => !machineGroups.includes(group))
  if (unknown !== undefined) throw new Error(`machines.md has a section for "${unknown}", which is not a group`)
  const parts = machineGroups.flatMap((group) => {
    const names = Array.from(standardMachines.keys()).filter((name) => readLabels(standardMachines.get(name)!.code).group === group)
    return [groupTexts.get(group) ?? `## ${group}`, ...names.sort((a, b) => a.localeCompare(b, 'en')).map((name) => `### \`${name}\`\n\n${start}\n\n${describe(name)}\n\n${end}\n\n${(notes.get(name) ?? '').trim()}`)]
  })
  return `${[intro, ...parts].map((part) => part.trim()).join('\n\n')}\n`
}

function describe(name: string): string {
  const info = readMachine(name, standardSources)!
  const lists = listEntryItems(info).map(({ title, items }) => {
    const lines = items.map(({ name, comment, details }) => `- \`${name}\`: ${[escape(comment), details && `*${capitalize(details)}.*`].filter((text) => text !== '').join(' ')}`)
    return `${title}:\n\n${lines.join('\n')}`
  })
  return [`\`${describeUsage(name, info)}\``, escape(info.summary), ...lists].join('\n\n')
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Keeps what is not in backticks from being read as markdown. */
function escape(text: string): string {
  return text.replace(/`[^`]*`|[\\*_<>[\]&]/g, (match) => (match.length > 1 ? match : `\\${match}`))
}

if (import.meta.main) await Bun.write(machineDocsPath, updateMachineDocs(await Bun.file(machineDocsPath).text()))
