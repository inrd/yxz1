import { countFiles, maxListedFiles, type FileParam } from '../../runtime/abi'
import { evaluateConstant } from '../constants'
import { combine, createConstant, type IrExpression } from '../ir'
import { creators } from '../language-names'
import type { AnyCall, Call, Expression } from '../syntax'
import type { CodeChecker, Place } from './context'
import { showMethod } from './messages'
import type { NameChecker } from './names'
import type { ParamChecker } from './params'
import type { Reporter } from './reporter'
import type { SelectorChecker } from './selectors'
import type { ScopeChecker } from './scopes'
import type { StoreListChecker } from './store-lists'
import type { StoreChecker } from './stores'
import { combineConstants, translateLimitedIndex, type TableChecker } from './tables'
import type { ValueTracker } from './value-tracker'
import { isFileList, isStoreList, type AudioFileList, type StoreList, type StoreWrite, type Table } from './values'

/** The sides of a stereo file, which a mono file has too, both the same. */
const sides = 2

/** Something about a file of a table, by its number there. */
const getFileInfo = (table: number, info: 'start' | 'length' | 'count', operand: IrExpression): IrExpression => ({ kind: 'fileInfo', type: 'sample', table, info, operand })

/** What the page knows about the files of a declaration, and the calls that show which place of them plays. */
interface CreatedFiles {
  param: FileParam
  table: number
  writes: StoreWrite[]
}

/**
 * Creates what checks `createAudioFile` and `createAudioFiles`. For the patch, a file is a list of two tables that it can only
 * read. All of the files that are created together share one table in the IR, as those of `createTables` do, so an index that
 * changes only moves where the items start. The page puts the samples there.
 */
export function createAudioFileChecker(
  current: Place,
  { report, reportUse, reportCreation, reportCreationValue, reportValue }: Reporter,
  { isUndecided, requireNumber, shareValue }: ValueTracker,
  { findVariable, checkVariable }: NameChecker,
  { addWrite }: StoreChecker,
  { showFilePlace }: ScopeChecker,
  { infos, getFullName }: ParamChecker,
  { checkTableOptions, createFileTable }: TableChecker,
  { createList }: StoreListChecker,
  { checkParamRange }: SelectorChecker,
  { checkValue, checkExpression }: CodeChecker,
) {
  /** What each declaration has created, by what its variable holds. */
  const created = new Map<StoreList | AudioFileList, CreatedFiles>()

  /** Null if there was an error. */
  function checkAudioFile(name: string, { args, span }: Call): StoreList | null {
    const creator = 'createAudioFile'
    const values = args.map(checkValue)
    const [options] = args
    if (args.length > 1) {
      report(`"${creator}" takes only options, as in "${creators.get(creator)}" or "${creator}({ ends: 'clamp' })"`, span)
      return null
    }
    const ends = !options ? 'wrap' : values[0] && checkTableOptions(creator, values[0], options)
    if (!ends) return null
    const files = addParam(name, 1, 'an audio file, which')
    const length = current.builder.createFixed(getFileInfo(files.table, 'length', createConstant(0)))!
    const list = createSides(name, files.table, createConstant(0), length, ends)
    created.set(list, files)
    return list
  }

  /** Null if there was an error. */
  function checkAudioFiles(name: string, { args, span }: Call): AudioFileList | null {
    const creator = 'createAudioFiles'
    const values = args.map(checkValue)
    const [countExpression, options] = args
    if (!countExpression || args.length > 2) {
      report(`"${creator}" takes how many files there can be, and maybe options, as in "${creators.get(creator)}" or "${creator}(16, { ends: 'clamp' })"`, span)
      return null
    }
    const number = requireNumber(values[0] ?? null, countExpression)
    const ends = !options ? 'wrap' : values[1] && checkTableOptions(creator, values[1], options)
    if (!number || !ends) return null
    const count = evaluateConstant(number)
    if (count === null) {
      reportCreation(name, 'How many files there can be has to be known while compiling, so it has to be constant', countExpression.span)
      return null
    }
    if (!Number.isInteger(count) || count < 1 || count > maxListedFiles) {
      reportCreationValue(name, `How many files there can be has to be a whole number from 1 to ${maxListedFiles}, not ${count}`, countExpression.span)
      return null
    }
    const files = addParam(name, count, 'a list of audio files, which', count)
    const { table } = files
    const length = current.builder.createFixed(getFileInfo(table, 'count', createConstant(0)))!
    const list: AudioFileList = { kind: 'fileList', name, count, length, table, ends, picked: [], isPassedOn: false, oversampling: current.oversampling }
    created.set(list, files)
    return list
  }

  /** Adds the param for one or more files, and their table in the IR. */
  function addParam(name: string, files: number, description: string, count?: number): CreatedFiles {
    current.settings?.fixedNames.set(name, description)
    const file = countFiles(infos)
    const param: FileParam = { isFile: true, name: getFullName(name), file, ...(count !== undefined && { count }) }
    infos.push(param)
    return { param, table: createFileTable(name, file, files, sides), writes: [] }
  }

  /** The two sides of a file, of which the first one starts at an index of its table. */
  function createSides(name: string, table: number, start: IrExpression, length: IrExpression, ends: Table['ends']): StoreList {
    const items = Array.from({ length: sides }, (_, side): Table => {
      const offset = combineConstants('add', start, combineConstants('multiply', createConstant(side), length))
      const { scope, builder, oversampling } = current
      const base = { kind: 'table', list: null, declaration: scope.declaration, isRead: false, isPassedOn: false, builder, block: builder.block, oversampling, pending: null, hasContent: true } as const
      return { ...base, name: `${name}[${side}]`, writes: [], table, offset, length, ends, setBy: 'file' }
    })
    return createList(name, 'table', items)
  }

  /** The file that an index stands for, which goes round within those that are picked. Null if there was an error. */
  function pickFile(list: AudioFileList, name: string, index: Expression): StoreList | null {
    const number = requireNumber(checkValue(index), index)
    if (!number) return null
    const constant = evaluateConstant(number)
    const range = `"${name}" has up to ${list.count === 1 ? 'one file' : `${list.count} files`}, so`
    if (constant !== null && !(Number.isInteger(constant) && constant >= 0 && constant < list.count)) {
      reportValue(`${range} the index has to be ${list.count === 1 ? '0' : `a whole number from 0 to ${list.count - 1}`}, not ${constant}`, index.span)
      return null
    }
    if (constant === null && !isUndecided(number) && !checkParamRange(range, 'index', list.count, index, number)) return null
    // Computed at this point, because the index can change before the file is used.
    const position = translateLimitedIndex({ length: list.length, ends: 'wrap' }, number, shareValue)
    const [start, length] = (['start', 'length'] as const).map((info) => shareValue(getFileInfo(list.table, info, position))) as [IrExpression, IrExpression]
    const picked = createSides(`${list.name}[${constant ?? '...'}]`, list.table, start, length, list.ends)
    list.picked.push(picked)
    return picked
  }

  /** Whether a call shows which place of an audio file plays, as in `samples.show(which, position)`, which this then checks. */
  function checkShow(call: AnyCall): boolean {
    if (call.kind !== 'methodCall' || call.method !== showMethod || call.receiver.kind !== 'reference' || call.receiver.index) return false
    const { receiver, args, span } = call
    const content = findVariable(receiver.name).variable?.content
    const files = isFileList(content) || isStoreList(content) ? created.get(content) : undefined
    if (!files || !checkVariable(receiver)) return false
    const { param, table, writes } = files
    const isListed = isFileList(content)
    if (args.length !== (isListed ? 2 : 1)) {
      reportUse(`"${receiver.name}.show" takes ${isListed ? 'the number of the file and the position in it' : 'one value, the position in the file'}, as in "${receiver.name}.show(${isListed ? 'which, ' : ''}position);"`, span)
      args.forEach(checkExpression)
      return true
    }
    addWrite({ name: receiver.name, list: null, writes }, isListed ? 'a list of audio files' : 'an audio file', call)
    const values = args.map(checkExpression)
    const position = values.at(-1)
    const which = isListed ? values[0] : createConstant(0)
    if (!position || !which) return true
    const item = isListed ? translateLimitedIndex({ length: content.length, ends: 'wrap' }, which, shareValue) : which
    showFilePlace(param, item, combine('divide', position, getFileInfo(table, 'length', item)))
    return true
  }

  return { checkAudioFile, checkAudioFiles, pickFile, checkShow }
}
