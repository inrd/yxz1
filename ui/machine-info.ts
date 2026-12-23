import { standardSources } from './code-sources'

/** Whether it comes with the app. A machine of the user can have the name of one that does. */
export function isStandardMachine(name: string, code: string): boolean {
  return standardSources.machines.get(name) === code
}
