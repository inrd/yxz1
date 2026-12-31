import type { FileParam } from '../../runtime/abi'
import { createConstant, type IrExpression } from '../ir'
import { creators } from '../language-names'
import type { Call } from '../syntax'
import type { CodeChecker, Place } from './context'
import type { ParamChecker } from './params'
import type { Reporter } from './reporter'
import type { StoreListChecker } from './store-lists'
import { combineConstants, type TableChecker } from './tables'
import type { StoreList, Table } from './values'

const creator = 'createAudioFile'

/** The sides of a stereo file, which a mono file has too, both the same. */
const sides = 2

/**
 * Creates what checks `createAudioFile`. For the patch, it gives a list of two tables that it can only read, which
 * share one in the IR, as those of `createTables` do. The page puts the samples there.
 */
export function createAudioFileChecker(
  current: Place,
  { report }: Reporter,
  { infos, getFullName }: ParamChecker,
  { checkTableOptions, createFileTable }: TableChecker,
  { createList }: StoreListChecker,
  { checkValue }: CodeChecker,
) {
  /** Null if there was an error. */
  function checkAudioFile(name: string, { args, span }: Call): StoreList | null {
    const values = args.map(checkValue)
    const [options] = args
    if (args.length > 1) {
      report(`"${creator}" takes only options, as in "${creators.get(creator)}" or "${creator}({ ends: 'clamp' })"`, span)
      return null
    }
    const ends = !options ? 'wrap' : values[0] && checkTableOptions(creator, values[0], options)
    if (!ends) return null
    current.settings?.fixedNames.set(name, 'an audio file, which')
    const file = infos.filter((info) => info.isFile).length
    infos.push({ isFile: true, name: getFullName(name), file } satisfies FileParam)
    const { table, length } = createFileTable(name, file, sides)
    const items = Array.from({ length: sides }, (_, side): Table => {
      const offset: IrExpression = combineConstants('multiply', createConstant(side), length)
      const { scope, builder, oversampling } = current
      const base = { kind: 'table', list: null, declaration: scope.declaration, isRead: false, isPassedOn: false, builder, block: builder.block, oversampling, pending: null, hasContent: true } as const
      return { ...base, name: `${name}[${side}]`, writes: [], table, offset, length, ends, setBy: 'file' }
    })
    return createList(name, 'table', items)
  }

  return { checkAudioFile }
}
