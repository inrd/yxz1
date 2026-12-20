import { createError, type Diagnostic, type Span } from './diagnostics'
import type { Token } from './lexer'
import type {
  Argument,
  ArithmeticOperator,
  Assignment,
  BinaryOperator,
  Block,
  Call,
  CallStatement,
  ComparisonOperator,
  Declaration,
  Expression,
  FunctionDeclaration,
  MethodCall,
  NumberLiteral,
  Program,
  Reference,
  ReturnStatement,
  Statement,
} from './syntax'

/**
 * Keeps statements shallow enough for the parser and the later stages to recurse
 * through them. Opening parentheses and brackets count as operators, because they nest too.
 */
const maxOperators = 1000

/** Operators with a higher precedence bind tighter. */
const precedences: Record<BinaryOperator, number> = {
  '||': 1,
  '&&': 2,
  '==': 3,
  '!=': 3,
  '<': 4,
  '<=': 4,
  '>': 4,
  '>=': 4,
  '+': 5,
  '-': 5,
  '*': 6,
  '/': 6,
}

const comparisonOperators: ReadonlySet<string> = new Set<ComparisonOperator>(['<', '<=', '>', '>=', '==', '!='])

/** The assignments that also compute something, with the operator that each applies. */
const compoundAssignments = new Map<string, ArithmeticOperator>([
  ['+=', '+'],
  ['-=', '-'],
  ['*=', '*'],
  ['/=', '/'],
])

/** The assignments that add or subtract 1, with the operator that each applies. */
const steps = new Map<string, ArithmeticOperator>([
  ['++', '+'],
  ['--', '-'],
])

/** Likely ways to write an assignment wrong, and the right one. `=-` is not one, because `a =-1` is valid. */
const misspelledAssignments = new Map([
  ['=+', '+='],
  ['=*', '*='],
  ['=/', '/='],
])

/** Likely ways to write a comparison wrong, and the right one. The lexer splits each into two symbols. */
const misspelledComparisons = new Map<string, ComparisonOperator>([
  ['=<', '<='],
  ['=>', '>='],
])

/** Builds the syntax tree. Reports at most one error per statement. */
export function parse(tokens: readonly Token[], diagnostics: Diagnostic[]): Program {
  return new Parser(tokens, diagnostics).parseProgram()
}

/** Thrown to abandon a statement, and caught by `parseStatements`. */
class SyntaxFailure {
  constructor(readonly diagnostic: Diagnostic) {}
}

class Parser {
  private position = 0
  /** How many operators the current statement has so far. */
  private operators = 0
  private isInBody = false
  /** The position of the closing brace for that of each opening one that has one. */
  private readonly closingBraces: ReadonlyMap<number, number>

  constructor(
    private readonly tokens: readonly Token[],
    private readonly diagnostics: Diagnostic[],
  ) {
    this.closingBraces = matchBraces(tokens)
  }

  parseProgram(): Program {
    const statements: Statement[] = []
    while (this.current.kind !== 'end') {
      if (this.isSymbol('}')) this.skipClosingBrace()
      else this.parseStatementInto(statements)
    }
    return { statements }
  }

  private parseStatementInto(statements: Statement[]): void {
    try {
      statements.push(this.parseStatement())
    } catch (failure) {
      if (!(failure instanceof SyntaxFailure)) throw failure
      this.diagnostics.push(failure.diagnostic)
      this.skipStatement()
    }
  }

  /** An error before this one is the likely reason why nothing is left to close. */
  private skipClosingBrace(): void {
    const { span } = this.advance()
    if (this.diagnostics.length === 0) this.diagnostics.push(createError('This "}" closes nothing', span))
  }

  private parseStatement(): Statement {
    this.operators = 0
    const { kind, text } = this.current
    if (kind === 'keyword' && (text === 'let' || text === 'const')) return this.parseDeclaration(text)
    if (kind === 'keyword' && text === 'fn') return this.parseFunction()
    if (kind === 'keyword' && text === 'return') return this.parseReturn()
    if (kind === 'name') return this.parseAssignmentOrCall()
    if (steps.has(text)) this.fail(`"${text}" has to come after what it changes, as in "i${text};"`, this.current.span)
    return this.failExpected('a statement')
  }

  private parseDeclaration(keyword: Declaration['keyword']): Declaration {
    const start = this.advance().span
    if (this.current.kind !== 'name') this.failExpected('a name')
    const { text: name, span: nameSpan } = this.advance()
    this.expectSymbol('=')
    const value = this.parseValue()
    return { kind: 'declaration', keyword, name, nameSpan, value, span: this.spanFrom(start) }
  }

  private parseFunction(): FunctionDeclaration {
    const start = this.advance().span
    if (this.isInBody) this.fail('A function cannot be declared inside another one', start)
    if (this.current.kind !== 'name') this.failExpected('a name')
    const { text: name, span: nameSpan } = this.advance()
    const args = this.parseArgumentNames()
    const body = this.parseBody(name)
    return { kind: 'function', name, nameSpan, args, body, span: this.spanFrom(start) }
  }

  private parseArgumentNames(): Argument[] {
    this.expectSymbol('(')
    const args: Argument[] = []
    if (!this.isSymbol(')')) {
      args.push(this.parseArgumentName())
      while (this.isSymbol(',')) {
        this.advance()
        args.push(this.parseArgumentName())
      }
    }
    this.expectSymbol(')')
    return args
  }

  private parseArgumentName(): Argument {
    if (this.current.kind !== 'name') this.failExpected('a name')
    const { text: name, span } = this.advance()
    return { name, span }
  }

  /**
   * The body of a function. Without its closing brace, it ends where the function most likely should:
   * after a `return`, or before the next function. What follows can then be read as usual.
   */
  private parseBody(name: string): Block {
    const isClosed = this.closingBraces.has(this.position)
    const { span: opening } = this.expectSymbol('{')
    this.isInBody = true
    const statements: Statement[] = []
    while (this.current.kind !== 'end' && !this.isSymbol('}')) {
      if (!isClosed && (this.current.text === 'fn' || statements.at(-1)?.kind === 'return')) break
      this.parseStatementInto(statements)
    }
    this.isInBody = false
    if (isClosed) return { statements, endSpan: this.advance().span }
    const end = this.previousEnd
    const endSpan = statements.at(-1)?.kind === 'return' ? { start: end, end } : opening
    this.diagnostics.push(createError(`The body of "${name}" has no "}" at its end`, endSpan))
    return { statements, endSpan }
  }

  private parseReturn(): ReturnStatement {
    const start = this.advance().span
    const value = this.parseValue()
    return { kind: 'return', value, span: this.spanFrom(start) }
  }

  private parseAssignmentOrCall(): Assignment | CallStatement {
    const start = this.current.span
    const target = this.parseMethodCalls(this.parseReferenceOrCall(), start)
    const step = steps.get(this.current.text)
    const operator = step ?? compoundAssignments.get(this.current.text) ?? null
    if (target.kind === 'reference' && step) {
      const { span } = this.advance()
      this.expectStatementEnd()
      return { kind: 'assignment', target, operator: step, value: { kind: 'number', value: 1, span }, span: this.spanFrom(start) }
    }
    if (target.kind === 'reference') {
      this.rejectMisspelling(misspelledAssignments)
      if (operator) this.advanceOperator()
      else this.expectSymbol('=')
      const value = this.parseValue()
      return { kind: 'assignment', target, operator, value, span: this.spanFrom(start) }
    }
    if (operator || this.isSymbol('=')) this.fail('A call cannot be assigned', target.span)
    this.expectStatementEnd()
    return { kind: 'callStatement', call: target, span: this.spanFrom(start) }
  }

  /** The rest of a statement, from after the equals sign to the semicolon. */
  private parseValue(): Expression {
    const value = this.parseExpression()
    this.expectStatementEnd()
    return value
  }

  private expectStatementEnd(): void {
    const end = this.previousEnd
    // Reported where the semicolon belongs, which can be lines before the next token.
    if (!this.isSymbol(';')) this.fail('Expected ";" at the end of the statement', { start: end, end })
    this.advance()
  }

  private parseExpression(): Expression {
    const expression = this.parseConditional()
    this.rejectAssignment()
    return expression
  }

  /** An operation, and if a question mark follows, the two values that it chooses from. */
  private parseConditional(): Expression {
    const start = this.current.span
    const condition = this.parseOperation()
    if (!this.isSymbol('?')) return condition
    this.advanceOperator()
    const whenTrue = this.parseExpression()
    if (!this.isSymbol(':')) this.failExpected('":" and a second value after "?"')
    this.advance()
    // Takes any further conditional with it, which groups them from the right.
    const whenFalse = this.parseConditional()
    return { kind: 'conditional', condition, whenTrue, whenFalse, span: this.spanFrom(start) }
  }

  /** Stops at the first operator below the minimum precedence, and leaves it to the caller. */
  private parseOperation(minPrecedence = 1): Expression {
    const start = this.current.span
    let left = this.parseOperand()
    let previous: BinaryOperator | null = null
    while (true) {
      const operator = this.current.text
      if (!isBinaryOperator(operator) || precedences[operator] < minPrecedence) return left
      if (previous && precedences[previous] === precedences[operator]) this.rejectChain(previous, operator)
      this.advanceOperator()
      // Operators of the same precedence are left to this loop, which groups them from the left.
      const right = this.parseOperation(precedences[operator] + 1)
      left = { kind: 'binary', operator, left, right, span: this.spanFrom(start) }
      previous = operator
    }
  }

  /** Comparisons in a row would compare the 1 or 0 of the first one, which is hardly ever meant. */
  private rejectChain(first: BinaryOperator, second: BinaryOperator): void {
    if (!comparisonOperators.has(second)) return
    this.fail(
      `Comparisons cannot be chained, because each gives 1 or 0. To check both, write "a ${first} b && b ${second} c"`,
      this.current.span,
    )
  }

  /** Explains an assignment right after an expression, where none can be. */
  private rejectAssignment(): void {
    const { text, span } = this.current
    if (compoundAssignments.has(text)) this.fail(`"${text}" can only assign at the start of a statement`, span)
    if (!this.isSymbol('=')) return
    this.rejectMisspelling(misspelledComparisons)
    this.fail('"=" can only assign at the start of a statement. To compare, write "=="', span)
  }

  /** Reports the current symbol and the one right after it if they are a likely mistake. */
  private rejectMisspelling(misspellings: ReadonlyMap<string, string>): void {
    const { text, span } = this.current
    const next = this.tokens[this.position + 1]
    if (!next || next.span.start !== span.end) return
    const written = text + next.text
    const meant = misspellings.get(written)
    if (meant) this.fail(`Unknown operator "${written}". Write "${meant}" instead`, { start: span.start, end: next.span.end })
  }

  private parseOperand(): Expression {
    this.rejectStep(true)
    // Outside the method calls, so that they bind tighter than the prefix.
    if (this.isSymbol('-')) return this.parsePrefix('negate')
    if (this.isSymbol('!')) return this.parsePrefix('not')
    const start = this.current.span
    const operand = this.parseMethodCalls(this.parseReceiver(), start)
    const next = this.tokens[this.position + 1]
    this.rejectStep(next?.kind === 'name' || next?.kind === 'number' || next?.text === '(' || next?.text === '!')
    return operand
  }

  /** Explains `++` or `--` before or after an operand. Before a value, `--` can be meant as two minus signs. */
  private rejectStep(isBeforeValue: boolean): void {
    const { text, span } = this.current
    if (!steps.has(text)) return
    const hint = text === '--' && isBeforeValue ? '. For two minus signs, write "- -"' : ''
    this.fail(`"${text}" gives no value, so it has to be a statement of its own, as in "i${text};"${hint}`, span)
  }

  private parseReceiver(): Expression {
    if (this.current.kind === 'number') return this.parseNumber()
    if (this.current.kind === 'name') return this.parseReferenceOrCall()
    if (this.isSymbol('(')) return this.parseGroup()
    return this.failExpected('a value')
  }

  /** The method calls that follow an operand, if any. The operand starts at `start`, with its parentheses. */
  private parseMethodCalls<Operand extends Expression>(operand: Operand, start: Span): Operand | MethodCall {
    let receiver: Operand | MethodCall = operand
    while (this.isSymbol('.')) {
      this.advance()
      if (this.current.kind !== 'name') this.failExpected('a name')
      const { text: method, span: methodSpan } = this.advance()
      const args = this.parseArguments()
      receiver = { kind: 'methodCall', receiver, method, methodSpan, args, span: this.spanFrom(start) }
    }
    return receiver
  }

  private parsePrefix(kind: 'negate' | 'not'): Expression {
    const start = this.current.span
    this.advanceOperator()
    const operand = this.parseOperand()
    return { kind, operand, span: this.spanFrom(start) }
  }

  private parseGroup(): Expression {
    this.advanceOperator()
    const expression = this.parseExpression()
    this.expectSymbol(')')
    return expression
  }

  private parseNumber(): NumberLiteral {
    const { text, span } = this.advance()
    return { kind: 'number', value: Number(text), span }
  }

  private parseReferenceOrCall(): Reference | Call {
    const next = this.tokens[this.position + 1]!
    return next.kind === 'symbol' && next.text === '(' ? this.parseCall() : this.parseReference()
  }

  private parseCall(): Call {
    const { text: name, span } = this.advance()
    const args = this.parseArguments()
    return { kind: 'call', name, args, span: this.spanFrom(span) }
  }

  /** Values in parentheses, separated by commas. */
  private parseArguments(): Expression[] {
    if (!this.isSymbol('(')) this.failExpected('"("')
    this.advanceOperator()
    const args: Expression[] = []
    if (!this.isSymbol(')')) {
      args.push(this.parseExpression())
      while (this.isSymbol(',')) {
        this.advance()
        args.push(this.parseExpression())
      }
    }
    this.expectSymbol(')')
    return args
  }

  private parseReference(): Reference {
    const { text: name, span } = this.advance()
    if (!this.isSymbol('[')) return { kind: 'reference', name, index: null, span }
    this.advanceOperator()
    // Not a whole expression, because an equals sign after it rather means that the bracket is missing.
    const index = this.parseConditional()
    this.expectSymbol(']')
    return { kind: 'reference', name, index, span: this.spanFrom(span) }
  }

  private get current(): Token {
    return this.tokens[this.position]!
  }

  /** From the start of one span to the end of the last token that was read. */
  private spanFrom({ start }: Span): Span {
    return { start, end: this.previousEnd }
  }

  private get previousEnd(): number {
    return this.tokens[this.position - 1]!.span.end
  }

  private isSymbol(text: string): boolean {
    return this.current.kind === 'symbol' && this.current.text === text
  }

  /** Returns the current token and moves on, but never past the end. */
  private advance(): Token {
    const token = this.current
    if (token.kind !== 'end') this.position++
    return token
  }

  private advanceOperator(): void {
    const { span } = this.advance()
    if (++this.operators > maxOperators) {
      this.fail(`Statement has more than ${maxOperators} operators, parentheses and brackets`, span)
    }
  }

  private expectSymbol(text: string): Token {
    if (!this.isSymbol(text)) this.failExpected(`"${text}"`)
    return this.advance()
  }

  private failExpected(expected: string): never {
    const { kind, text, span } = this.current
    this.fail(`Expected ${expected}, found ${kind === 'end' ? 'the end of the code' : `"${text}"`}`, span)
  }

  private fail(message: string, span: Span): never {
    throw new SyntaxFailure(createError(message, span))
  }

  /**
   * Skips to after the next semicolon, or after the next block in braces if a statement can follow
   * there. Stops in front of a closing brace and of a function, which the caller goes on with.
   */
  private skipStatement(): void {
    while (this.current.kind !== 'end' && !this.isSymbol('}') && !this.isFunctionStart()) {
      const closingBrace = this.closingBraces.get(this.position)
      if (closingBrace !== undefined) this.position = closingBrace
      const { text } = this.advance()
      if (text === ';' || (text === '}' && this.current.kind !== 'symbol')) return
    }
  }

  private isFunctionStart(): boolean {
    return this.current.text === 'fn' && this.tokens[this.position + 1]?.kind === 'name'
  }
}

function matchBraces(tokens: readonly Token[]): Map<number, number> {
  const closingBraces = new Map<number, number>()
  const open: number[] = []
  for (const [position, { text }] of tokens.entries()) {
    if (text === '{') open.push(position)
    if (text === '}' && open.length > 0) closingBraces.set(open.pop()!, position)
  }
  return closingBraces
}

function isBinaryOperator(text: string): text is BinaryOperator {
  return Object.hasOwn(precedences, text)
}
