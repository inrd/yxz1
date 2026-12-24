import { translateBend, translateBentPosition } from '../../runtime/curve'
import { choose, combine, createConstant, type IrExpression } from '../ir'
import type { MethodCall } from '../syntax'
import type { CodeChecker, Place } from './context'
import { describePath, getReadExample } from './messages'
import type { Reporter } from './reporter'
import type { ValueTracker } from './value-tracker'
import type { Curve } from './values'

export type CurveChecker = ReturnType<typeof createCurveChecker>

/** Creates what checks how a patch reads a curve. `param-curves.ts` creates one. */
export function createCurveChecker(current: Place, { reportUse }: Reporter, { shareValue }: ValueTracker, { checkExpression }: CodeChecker) {
  /** Null if there was an error. */
  function checkCurveRead(curve: Curve, { receiver, args, span }: MethodCall): IrExpression | null {
    curve.isRead = true
    const values = args.map(checkExpression)
    if (values.length !== 1) {
      const path = describePath(receiver) ?? curve.name
      reportUse(`"${path}.read" takes one value, the position from 0 to 1, as in "${getReadExample('curve', path)}"`, span)
      return null
    }
    return values[0] ? translateRead(curve, values[0]) : null
  }

  /**
   * The height at a position. Finds the last point that is not after it, and only computes the segment from
   * there to the next one. This never leads out of the range, whatever the params are, also if the points are not in
   * order. As with `segments`, NaN as the position gives NaN.
   */
  function translateRead({ positions, heights, bends }: Curve, position: IrExpression): IrExpression {
    const readAt = (table: number, index: IrExpression) => shareValue({ kind: 'readTable', type: 'sample', table, index })
    const x = shareValue(position)
    // The position with the index i is that of the point i + 1, because the first one is always at 0.
    let index = createConstant(0)
    for (const step of [8, 4, 2, 1]) {
      const next = readAt(positions, combine('add', index, createConstant(step - 1)))
      index = shareValue(combine('add', index, choose(combine('lessOrEqual', next, x), createConstant(step), createConstant(0))))
    }
    const start = shareValue(choose(combine('equal', index, createConstant(0)), createConstant(0), readAt(positions, combine('subtract', index, createConstant(1)))))
    const end = readAt(positions, index)
    const height = readAt(heights, index)
    const nextHeight = readAt(heights, combine('add', index, createConstant(1)))
    const fraction = shareValue(combine('divide', combine('subtract', x, start), combine('subtract', end, start)))
    const bent = bendFraction(fraction, readAt(bends, index))
    const value = combine('add', height, combine('multiply', combine('subtract', nextHeight, height), bent))
    // After the last point there is no segment, and the next height is that of the last one.
    const limited = choose(combine('greaterOrEqual', x, end), nextHeight, value)
    return shareValue(choose(combine('lessThan', x, createConstant(0)), readAt(heights, createConstant(0)), limited))
  }

  /** Bending takes longer than all the rest, so it only happens in a segment that has a bend. */
  function bendFraction(fraction: IrExpression, bend: IrExpression): IrExpression {
    const { builder } = current
    const local = builder.addLocal()
    builder.block.body.push({ kind: 'setLocal', local, value: fraction })
    const outer = builder.openBlock()
    builder.block.body.push({ kind: 'setLocal', local, value: translateBentPosition(fraction, translateBend(bend, shareValue), shareValue) })
    const whenTrue = builder.closeBlock(outer)
    builder.block.body.push({ kind: 'if', condition: bend, whenTrue, whenFalse: [] })
    return { kind: 'local', type: 'sample', local }
  }

  return { checkCurveRead }
}
