import { createError, type Diagnostic, type Span } from './diagnostics'
import type { Token } from './lexer'
import type {
  Argument,
  ArithmeticOperator,
  Assignment,
  BinaryOperator,
  Block,
  Branch,
  Call,
  CallStatement,
  ComparisonOperator,
  CountHeader,
  Declaration,
  DeclaredName,
  Expression,
  FunctionDeclaration,
  FunctionExpression,
  IfStatement,
  ItemExpression,
  ListExpression,
  ListHeader,
  Loop,
  Member,
  MemberDeclaration,
  MemberExpression,
  MethodCall,
  NamedOutput,
  NumberLiteral,
  ObjectExpression,
  Option,
  OptionsArgument,
  OrderOperator,
  OversampleStatement,
  Program,
  Reference,
  ResultCall,
  ReturnStatement,
  Statement,
  SymbolLiteral,
} from './syntax'

/**
 * Keeps statements shallow enough for the parser and the later stages to recurse through them.
 * Opening parentheses, brackets and braces and the dots of members count as operators, because they nest too.
 */
const maxOperators = 1000
const tooManyOperators = `Statement has more than ${maxOperators} operators, parentheses and brackets`

/** As how many operators a function in braces, a loop, an `if` or an `oversample` counts for what it contains, because it nests about as deeply. */
const operatorsPerBody = 5

/** As how many more operators the parentheses of a call, the braces of an object and the brackets of an index count for what they contain, for the same reason. */
const extraOperatorsPerNesting = 1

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

const orderOperators: ReadonlySet<string> = new Set<OrderOperator>(['<', '<=', '>', '>='])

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

/** A likely way to write a comparison wrong, and the right one. The lexer splits it into two punctuators. */
const misspelledComparisons = new Map<string, ComparisonOperator>([['=<', '<=']])

const countExample = 'for (let i = 0; i < 4; i++)'
const listExample = 'for (const x of list)'

const ifExample = 'if (x > 0) { ... }'

const oversampleExample = 'oversample (4) { ... }'

/** Statements of other languages that there are not, with what follows each of them and what to say instead. */
const statementHints = new Map([
  ['break', { next: ';', hint: 'There is no "break". A loop always goes through all of its passes, but an "if" can leave out the rest, as in "if (i < count) { ... }"' }],
  ['continue', { next: ';', hint: 'There is no "continue". To leave something out in a pass, put it into an "if", as in "if (i != 2) { ... }"' }],
  ['while', { next: '(', hint: `There is no "while". How often a loop repeats has to be known while compiling, as in "${countExample}"` }],
  ['switch', { next: '(', hint: `There is no "switch". Write "if (mode == 'a') { ... } else if (mode == 'b') { ... }" instead` }],
])

/** How other languages write `else if`. */
const misspelledElseIfs: ReadonlySet<string> = new Set(['elif', 'elseif', 'elsif'])

/** What can come before a condition or the header of a loop or an `oversample`. */
const headerKeywords: ReadonlySet<string> = new Set(['for', 'if', 'oversample', ...misspelledElseIfs])

/** Builds the syntax tree. Reports at most one error per statement. */
export function parse(tokens: readonly Token[], diagnostics: Diagnostic[]): Program {
  return new Parser(tokens, diagnostics).parseProgram()
}

/** Thrown to abandon a statement, and caught by `parseStatements`. */
class SyntaxFailure {
  constructor(
    readonly diagnostic: Diagnostic,
    /** Whether the next token most likely starts another statement, so that nothing has to be skipped. */
    readonly isStatementOver = false,
  ) {}
}

class Parser {
  private position = 0
  /** How many operators the current statement has so far. Within a function that is a part of it, also those before that. */
  private operators = 0
  /** How many operators the statements in the current body start with. */
  private outerOperators = 0
  /** The innermost function, loop, branch of an `if` or `oversample` that the current statement is in. */
  private body: 'function' | 'loop' | 'branch' | 'oversample' | null = null
  /** The position of the outermost brace in the current statement that is not closed yet, apart from that of a body. */
  private outerBrace: number | null = null
  /** The position of the closing brace for that of each opening one that has one. */
  private readonly closingBraces: ReadonlyMap<number, number>
  /** The position of the closing parenthesis of each header that has one, by that of its keyword. */
  private readonly headerEnds: ReadonlyMap<number, number>

  constructor(
    private readonly tokens: readonly Token[],
    private readonly diagnostics: Diagnostic[],
  ) {
    this.headerEnds = findHeaderEnds(tokens)
    this.closingBraces = matchBraces(tokens, this.headerEnds)
  }

  parseProgram(): Program {
    const statements: Statement[] = []
    while (this.current.kind !== 'end') {
      if (this.isPunctuator('}')) this.skipClosingBrace()
      else this.parseStatementInto(statements)
    }
    return { statements }
  }

  private parseStatementInto(statements: Statement[]): void {
    try {
      const statement = this.parseStatement()
      if (statement) statements.push(statement)
    } catch (failure) {
      if (!(failure instanceof SyntaxFailure)) throw failure
      this.diagnostics.push(failure.diagnostic)
      this.skipStatement(failure.isStatementOver)
    }
  }

  /** An error before this one is the likely reason why nothing is left to close. */
  private skipClosingBrace(): void {
    const { span } = this.advance()
    if (this.diagnostics.length === 0) this.diagnostics.push(createError('This "}" closes nothing', span))
  }

  /** Null for a loop, an `if` or an `oversample` with an error in its parentheses, which has been reported. */
  private parseStatement(): Statement | null {
    this.operators = this.outerOperators
    this.outerBrace = null
    const { kind, text } = this.current
    if (kind === 'keyword' && (text === 'let' || text === 'const')) return this.parseDeclaration(text)
    if (kind === 'keyword' && text === 'fn') return this.parseFunction()
    if (kind === 'keyword' && text === 'export') return this.parseExport()
    if (kind === 'keyword' && text === 'return') return this.parseReturn()
    if (kind === 'keyword' && text === 'for') return this.parseLoop()
    if (kind === 'keyword' && text === 'if') return this.parseIf()
    if (kind === 'keyword' && text === 'oversample') return this.parseOversample()
    if (kind === 'keyword' && text === 'else') return this.parseMisplacedElse()
    const statementHint = statementHints.get(text)
    // Anywhere else, it can be a name of the patch.
    if (statementHint && this.tokens[this.position + 1]?.text === statementHint.next) this.fail(statementHint.hint, this.current.span)
    if (kind === 'name') return this.parseAssignmentOrCall()
    if (steps.has(text)) this.fail(`"${text}" has to come after what it changes, as in "i${text};"`, this.current.span)
    return this.failExpected('a statement')
  }

  private parseDeclaration(keyword: Declaration['keyword']): Declaration | MemberDeclaration {
    const start = this.advance().span
    if (this.isPunctuator('{')) return this.parseMemberDeclaration(keyword, start)
    if (this.current.kind !== 'name') this.failExpected('a name')
    const { text: name, span: nameSpan } = this.advance()
    this.expectPunctuator('=')
    const value = nameFunction(this.parseValue(), name)
    return { kind: 'declaration', keyword, name, nameSpan, value, span: this.spanFrom(start) }
  }

  /** Whether something can be exported here at all depends on whether this is a lib, which the parser does not know. */
  private parseExport(): Declaration | MemberDeclaration | FunctionDeclaration {
    const { span: exportSpan } = this.advance()
    if (this.body) this.fail('"export" cannot stand inside of a function, a loop, an "if" or an "oversample"', exportSpan)
    const { text } = this.current
    if (text === 'let') this.fail('A "let" variable cannot be exported. Use const instead', this.current.span)
    if (text !== 'const' && text !== 'fn') this.failExpected('"fn" or "const"')
    return { ...(text === 'fn' ? this.parseFunction() : this.parseDeclaration('const')), exportSpan }
  }

  private parseMemberDeclaration(keyword: Declaration['keyword'], start: Span): MemberDeclaration {
    const opening = this.current.span
    const names = this.parseBraces((): DeclaredName => {
      const { text: name, span: nameSpan } = this.advance()
      return { name, nameSpan }
    }, {
      ':': `A member keeps its name here. For another one, write "${keyword} name = object.member;"`,
      '=': 'A member that is read here has to exist, so it cannot have a default',
    })
    if (names.length === 0) this.fail('The braces have to name the members to read, as in "const { low, high } = bands;"', this.spanFrom(opening))
    this.expectPunctuator('=')
    const value = this.parseValue()
    return { kind: 'memberDeclaration', keyword, names, value, span: this.spanFrom(start) }
  }

  private parseFunction(): FunctionDeclaration {
    const start = this.advance().span
    if (this.current.kind !== 'name') this.failExpected('a name')
    const { text: name, span: nameSpan } = this.advance()
    const place = this.body === 'loop' ? 'a loop' : this.body === 'branch' ? 'an "if"' : this.body === 'oversample' ? 'an "oversample"' : 'another one'
    if (this.body) this.fail(`A function inside ${place} has to be a value, as in "const ${name} = fn(x) { return x * 2; };"`, start)
    const args = this.parseArgumentList()
    const isShort = this.isPunctuator('=>')
    const body = this.parseBody(name)
    if (isShort) this.expectStatementEnd()
    return { kind: 'function', name, nameSpan, args, body, span: this.spanFrom(start) }
  }

  private parseFunctionExpression(): FunctionExpression {
    const start = this.current.span
    this.advanceOperator()
    const args = this.parseArgumentList()
    const body = this.parseBody(null)
    return { kind: 'functionExpression', name: null, args, body, span: this.spanFrom(start) }
  }

  private parseArgumentList(): Argument[] {
    this.expectPunctuator('(')
    const args: Argument[] = []
    if (!this.isPunctuator(')')) {
      args.push(this.parseArgument())
      while (this.isPunctuator(',')) {
        this.advance()
        args.push(this.parseArgument())
      }
    }
    this.expectPunctuator(')')
    return args
  }

  private parseArgument(): Argument {
    if (this.isPunctuator('{')) return this.parseOptions()
    if (this.current.kind !== 'name') this.failExpected('a name')
    const { text: name, span } = this.advance()
    return { kind: 'name', name, span }
  }

  private parseOptions(): OptionsArgument {
    const start = this.current.span
    const options = this.parseBraces((isClosed) => this.parseOption(isClosed), {
      ':': '":" gives an option another name inside of the function, as in "{ min: low }". For a default, write "=" instead',
    })
    const span = this.spanFrom(start)
    if (options.length === 0) this.fail('The braces have to name the options, as in "{ gain = 1 }"', span)
    return { kind: 'options', options, span }
  }

  private parseOption(isClosed: boolean): Option {
    const { text: key, span: keySpan } = this.advance()
    if (this.isBeforeOptionName()) {
      this.advance()
      this.advance()
    }
    const { text: name, span: nameSpan } = this.tokens[this.position - 1]!
    const names = { name, nameSpan, key, keySpan }
    if (!this.isPunctuator('=')) return { ...names, fallback: null }
    this.advance()
    return { ...names, fallback: nameFunction(this.parseValueInBraces(isClosed), name) }
  }

  /** Whether another name for an option follows, and not a value, which is rather meant as its default. */
  private isBeforeOptionName(): boolean {
    const [next, afterNext] = [this.tokens[this.position + 1], this.tokens[this.position + 2]]
    return this.isPunctuator(':') && next?.kind === 'name' && ['=', ',', '}'].includes(afterNext?.text ?? '')
  }

  private parseBody(name: string | null): Block {
    if (this.isPunctuator('=>')) return this.parseShortBody()
    if (!this.isPunctuator('{')) this.failExpected('"{" or "=>"')
    return this.parseBlock(name)
  }

  /** A single value after an arrow, which stands for a body that only returns it, or a call that gives none. */
  private parseShortBody(): Block {
    const arrow = this.current.span
    this.advanceOperator()
    if (startsBlock(this.tokens, this.position)) {
      this.fail('"=>" is only for a single value. In front of statements in braces, leave it out, as in "fn(x) { return x * 2; }"', arrow)
    }
    // Not a whole expression, because what encloses the function can better tell what an equals sign means.
    const value = this.parseConditional()
    return { statements: [{ kind: 'return', value, span: value.span }], isShort: true, endSpan: value.span }
  }

  /**
   * The statements of a function in braces. Without the closing one, they end where the function most
   * likely should: after a `return`, or before the next function. What follows can then be read as usual.
   */
  private parseBlock(name: string | null): Block {
    const isClosed = this.closingBraces.has(this.position)
    const { span: opening } = this.expectPunctuator('{')
    const { operators, outerOperators, body, outerBrace } = this
    this.outerOperators = operators + operatorsPerBody
    this.body = 'function'
    const statements: Statement[] = []
    while (this.current.kind !== 'end' && !this.isPunctuator('}')) {
      if (!isClosed && (this.current.text === 'fn' || this.current.text === 'export' || statements.at(-1)?.kind === 'return')) break
      this.parseStatementInto(statements)
    }
    Object.assign(this, { operators, outerOperators, body, outerBrace })
    if (isClosed) return { statements, endSpan: this.advance().span }
    const end = this.previousEnd
    const endSpan = statements.at(-1)?.kind === 'return' ? { start: end, end } : opening
    if (name === null) {
      // The rest of the statement that the function is a part of is missing too, unless a punctuator goes on with it.
      throw new SyntaxFailure(createError('This function has no "}" at its end', endSpan), this.current.kind !== 'punctuator')
    }
    this.diagnostics.push(createError(`The body of "${name}" has no "}" at its end`, endSpan))
    return { statements, endSpan }
  }

  private parseReturn(): ReturnStatement {
    const start = this.advance().span
    const value = this.isPunctuator(';') ? null : this.parseValue()
    if (!value) this.advance()
    return { kind: 'return', value, span: this.spanFrom(start) }
  }

  /** Null if the header has an error. It has been reported then, and the body has been checked all the same. */
  private parseLoop(): Loop | null {
    const keyword = this.position
    const { span: start } = this.advance()
    this.rejectNesting(keyword)
    const header = this.parseHeader(this.headerEnds.get(keyword))
    const headerSpan = this.spanFrom(start)
    const { outerOperators, body: outerBody } = this
    this.outerOperators += operatorsPerBody
    this.body = 'loop'
    try {
      const body = this.parseLoopBody()
      return header && { kind: 'loop', header, body, headerSpan, span: this.spanFrom(start) }
    } finally {
      Object.assign(this, { outerOperators, body: outerBody })
    }
  }

  /** Reports a loop, an `if` or an `oversample` that is nested in too many others. */
  private rejectNesting(keyword: number): void {
    if (this.outerOperators + operatorsPerBody <= maxOperators) return
    // So that those in this one are not taken for others after it.
    for (let next = keyword; this.headerEnds.has(next); next = this.position) this.position = this.headerEnds.get(next)! + 1
    this.fail(tooManyOperators, this.tokens[keyword]!.span)
  }

  /** What is in the parentheses of a loop, of which the closing one is at `end`. Without it, an error leaves the loop. */
  private parseHeader(end: number | undefined): CountHeader | ListHeader | null {
    try {
      if (!this.isPunctuator('(')) this.failExpected(`"(" after "for", as in "${countExample}"`)
      this.advanceOperator()
      const header = this.parseHeaderParts()
      this.expectPunctuator(')')
      return header
    } catch (failure) {
      if (!(failure instanceof SyntaxFailure)) throw failure
      if (end === undefined) {
        this.skipHeader()
        throw failure
      }
      this.diagnostics.push(failure.diagnostic)
      this.position = end + 1
      return null
    }
  }

  private parseHeaderParts(): CountHeader | ListHeader {
    const { text: keyword, span } = this.current
    if (keyword !== 'let' && keyword !== 'const') this.failExpected(`"let" or "const", as in "${countExample}" or "${listExample}"`)
    this.advance()
    if (this.current.kind !== 'name') this.failExpected('a name')
    const { text: name, span: nameSpan } = this.advance()
    if (this.current.text === 'of') {
      if (keyword === 'let') this.fail(`The items of a list cannot be changed, so "const" has to declare them, as in "for (const ${name} of list)"`, span)
      this.advance()
      return { kind: 'list', name, nameSpan, list: this.parseExpression() }
    }
    if (this.current.text === 'in') this.fail(`To go through a list, write "of", as in "for (const ${name} of list)"`, this.current.span)
    if (!this.isPunctuator('=')) this.failExpected(keyword === 'let' ? '"="' : '"of"')
    if (keyword === 'const') this.fail(`A loop that counts needs "let", as in "for (let ${name} = 0; ${name} < 4; ${name}++)"`, span)
    this.advance()
    const start = this.parseExpression()
    this.expectPunctuator(';')
    const { comparison, comparisonSpan, end } = this.parseCondition(name)
    this.expectPunctuator(';')
    return { kind: 'count', name, nameSpan, start, comparison, comparisonSpan, end, ...this.parseStep(name) }
  }

  /** The condition of a loop that counts, which can only compare the counter with its end. */
  private parseCondition(name: string): Pick<CountHeader, 'comparison' | 'comparisonSpan' | 'end'> {
    const problem = `The condition has to compare "${name}" with its end, using "<", "<=", ">" or ">=", as in "${name} < 4"`
    if (this.current.text !== name) this.fail(problem, this.current.span)
    this.advance()
    const { text, span } = this.current
    if (!isOrderOperator(text)) this.fail(problem, span)
    this.advanceOperator()
    const end = this.parseOperation(precedences[text] + 1)
    if (isBinaryOperator(this.current.text) || this.isPunctuator('?')) this.fail(`${problem}. Nothing else can follow`, this.current.span)
    return { comparison: text, comparisonSpan: span, end }
  }

  /** The last part of a loop that counts, which can only add a fixed step to the counter or subtract one. */
  private parseStep(name: string): Pick<CountHeader, 'direction' | 'step'> {
    const problem = `After the condition, "${name}" has to change by a fixed step, as in "${name}++", "${name}--", "${name} += 2" or "${name} -= 2"`
    if (this.current.text !== name) this.fail(problem, this.current.span)
    this.advance()
    const { text, span } = this.current
    const direction = steps.get(text) ?? compoundAssignments.get(text)
    if (direction !== '+' && direction !== '-') this.fail(problem, span)
    this.advanceOperator()
    return { direction, step: steps.has(text) ? { kind: 'number', value: 1, span } : this.parseExpression() }
  }

  /**
   * Skips what most likely belongs to a header without a closing parenthesis, so that its
   * semicolons do not look like the ends of statements.
   */
  private skipHeader(): void {
    for (let position = this.position; position < this.tokens.length; position++) {
      const { kind, text } = this.tokens[position]!
      // Without the opening parenthesis, the first one can still belong to the header.
      if ((kind === 'keyword' && position > this.position) || text === '{' || text === '}') return
      if (text !== ';') continue
      const operator = this.tokens[position + 2]?.text ?? ''
      if (this.tokens[position + 1]?.kind !== 'name' || (!orderOperators.has(operator) && !steps.has(operator))) return
      this.position = position + 1
    }
  }

  private parseLoopBody(): Statement[] {
    if (!this.isPunctuator('{')) {
      const problem = 'This loop has nothing to repeat. A statement or a block in braces has to follow'
      if (this.isPunctuator(';')) this.fail(problem, this.current.span)
      const end = this.previousEnd
      // Most likely the statement after the loop, which is still being typed.
      if (['', '}', 'fn', 'return'].includes(this.current.text)) throw new SyntaxFailure(createError(problem, { start: end, end }), true)
      const statement = this.parseStatement()
      return statement ? [statement] : []
    }
    const { statements, opening, isClosed } = this.parseBracedStatements(['fn', 'export', 'return'])
    if (isClosed) return statements
    if (this.current.text === 'return') this.diagnostics.push(createError('A loop cannot contain "return". If the loop is meant to end before, its "}" is missing', this.current.span))
    else this.diagnostics.push(createError('This loop has no "}" at its end', opening))
    return statements
  }

  /** The statements of a loop, a branch or an `oversample`. Without the closing brace, they end before one of these keywords. */
  private parseBracedStatements(ends: string[]): { statements: Statement[]; opening: Span; isClosed: boolean } {
    const isClosed = this.closingBraces.has(this.position)
    const { span: opening } = this.advance()
    const statements: Statement[] = []
    while (this.current.kind !== 'end' && !this.isPunctuator('}')) {
      if (!isClosed && ends.includes(this.current.text)) break
      this.parseStatementInto(statements)
    }
    if (isClosed) this.advance()
    return { statements, opening, isClosed }
  }

  /** Null if there is an error in a condition. It has been reported then, and the branches have been checked all the same. */
  private parseIf(): IfStatement | null {
    const keyword = this.position
    const { span: start } = this.advance()
    this.rejectNesting(keyword)
    const { outerOperators, body: outerBody } = this
    this.operators = outerOperators
    const condition = this.parseInParentheses(`"(" after "if", as in "${ifExample}"`, this.headerEnds.get(keyword), () => this.parseExpression())
    this.outerOperators += operatorsPerBody
    this.body = 'branch'
    try {
      const whenTrue = this.parseBranch('if', condition !== null)
      const whenFalse = this.parseElse()
      return condition && whenFalse !== 'invalid' ? { kind: 'if', condition, whenTrue, whenFalse, span: this.spanFrom(start) } : null
    } finally {
      Object.assign(this, { outerOperators, body: outerBody })
    }
  }

  /** Null if there is an error in the parentheses. It has been reported then, and the body has been checked all the same. */
  private parseOversample(): OversampleStatement | null {
    const keyword = this.position
    const { span: start } = this.advance()
    this.rejectNesting(keyword)
    const { outerOperators, body: outerBody } = this
    this.operators = outerOperators
    const args = this.parseInParentheses(`"(" after "oversample", as in "${oversampleExample}"`, this.headerEnds.get(keyword), () => this.parseValues())
    const headerSpan = this.spanFrom(start)
    this.outerOperators += operatorsPerBody
    this.body = 'oversample'
    try {
      const body = this.parseBranch('oversample', args !== null)
      return args && { kind: 'oversample', args, body, headerSpan, span: this.spanFrom(start) }
    } finally {
      Object.assign(this, { outerOperators, body: outerBody })
    }
  }

  /**
   * What `parse` reads in the parentheses after a keyword, of which the closing one is at `end`. Null if there is an
   * error, which has been reported.
   */
  private parseInParentheses<Result>(expected: string, end: number | undefined, parse: () => Result): Result | null {
    try {
      if (!this.isPunctuator('(')) this.failExpected(expected)
      this.advanceOperator()
      const result = parse()
      this.expectPunctuator(')')
      return result
    } catch (failure) {
      if (!(failure instanceof SyntaxFailure)) throw failure
      this.diagnostics.push(failure.diagnostic)
      if (end !== undefined) this.position = end + 1
      // Otherwise, whatever comes before the body most likely belongs to the parentheses.
      else while (this.current.kind !== 'end' && this.current.kind !== 'keyword' && !['{', '}', ';'].includes(this.current.text)) this.advance()
      return null
    }
  }

  /** Without what is right in the parentheses, it is no further error if nothing follows. */
  private parseBranch(keyword: 'if' | 'else' | 'oversample', isHeaderRight = true): Branch {
    const start = this.current.span
    if (this.isPunctuator('{')) {
      const { statements, opening, isClosed } = this.parseBracedStatements(['fn', 'export', 'else'])
      if (!isClosed) this.diagnostics.push(createError(`This "${keyword}" has no "}" at its end`, opening))
      return { statements, span: this.spanFrom(start) }
    }
    const statements: Statement[] = []
    const problem = `This "${keyword}" has nothing to do. A statement or a block in braces has to follow`
    if (this.isPunctuator(';')) {
      if (isHeaderRight) this.fail(problem, start)
      this.advance()
    } else if (['', '}', 'fn', 'export', 'else'].includes(this.current.text)) {
      const end = this.previousEnd
      // Most likely the statement after this one, which is still being typed.
      if (isHeaderRight) throw new SyntaxFailure(createError(problem, { start: end, end }), true)
    } else {
      this.parseStatementInto(statements)
    }
    return { statements, span: this.spanFrom(start) }
  }

  /** What comes after the first branch. Null if there is no `else`. */
  private parseElse(): Branch | null | 'invalid' {
    const { text, span } = this.current
    const next = this.tokens[this.position + 1]?.text
    if (text === ';' && next === 'else') {
      this.diagnostics.push(createError('There cannot be a ";" in front of "else"', span))
      this.advance()
    }
    const isMisspelled = misspelledElseIfs.has(text) && next === '('
    if (isMisspelled) this.diagnostics.push(createError(`There is no "${text}". Write "else if" instead`, span))
    else if (this.current.text === 'else') this.advance()
    else return null
    if (!isMisspelled && this.current.text !== 'if') return this.parseBranch('else')
    const start = this.current.span
    const statement = this.parseIf()
    return statement && !isMisspelled ? { statements: [statement], span: this.spanFrom(start) } : 'invalid'
  }

  /** An error before this one is the likely reason why it belongs to nothing. */
  private parseMisplacedElse(): null {
    const { span } = this.current
    const hint = this.body === 'branch' ? '. If it belongs to the one around it, the "}" of that is missing' : ''
    if (this.diagnostics.length === 0) this.diagnostics.push(createError(`This "else" has no "if" right before it${hint}`, span))
    this.parseElse()
    return null
  }

  private parseAssignmentOrCall(): Assignment | CallStatement {
    const start = this.current.span
    const target = toOutput(this.parseDots(this.parseReferenceOrCall(), start))
    const step = steps.get(this.current.text)
    const operator = step ?? compoundAssignments.get(this.current.text) ?? null
    const isAssignable = target.kind === 'reference' || target.kind === 'namedOutput'
    if (isAssignable && step) {
      const { span } = this.advance()
      this.expectStatementEnd()
      return { kind: 'assignment', target, operator: step, value: { kind: 'number', value: 1, span }, span: this.spanFrom(start) }
    }
    if (isAssignable) {
      this.rejectMisspelling(misspelledAssignments)
      if (operator) this.advanceOperator()
      else this.expectPunctuator('=')
      const value = this.parseValue()
      return { kind: 'assignment', target, operator, value, span: this.spanFrom(start) }
    }
    if (operator || this.isPunctuator('=')) this.fail(getAssignmentProblem(target), target.span)
    // Most likely a method that is still being typed.
    if (target.kind === 'member' || target.kind === 'item') this.failExpected('"("')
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
    if (!this.isPunctuator(';')) this.fail('Expected ";" at the end of the statement', { start: end, end })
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
    if (!this.isPunctuator('?')) return condition
    this.advanceOperator()
    const whenTrue = this.parseExpression()
    if (!this.isPunctuator(':')) this.failExpected('":" and a second value after "?"')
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
    if (text === '=>') this.fail('"=>" can only follow the arguments of a function, as in "fn(x) => x * 2". To compare, write ">="', span)
    if (compoundAssignments.has(text)) this.fail(`"${text}" can only assign at the start of a statement`, span)
    if (!this.isPunctuator('=')) return
    this.rejectMisspelling(misspelledComparisons)
    this.fail('"=" can only assign at the start of a statement. To compare, write "=="', span)
  }

  /** Reports the current punctuator and the one right after it if they are a likely mistake. */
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
    // Outside the dots, so that they bind tighter than the prefix.
    if (this.isPunctuator('-')) return this.parsePrefix('negate')
    if (this.isPunctuator('!')) return this.parsePrefix('not')
    const start = this.current.span
    const operand = this.parseDots(this.parseReceiver(), start)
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
    if (this.current.kind === 'symbol') return this.parseSymbol()
    if (this.current.kind === 'name') return this.parseReferenceOrCall()
    if (this.isPunctuator('(')) return this.parseGroup()
    if (this.isPunctuator('{')) return this.parseObject()
    if (this.isPunctuator('[')) return this.parseList()
    if (this.isFunctionExpression()) return this.parseFunctionExpression()
    if (this.current.text === 'oversample') {
      this.fail('An "oversample" gives no value. Assign a variable in it that is declared above, as in "let y = 0; oversample (4) { y = tanh(x); }"', this.advance().span)
    }
    if (this.current.text === 'if') this.fail('An "if" gives no value. To choose between two, write "a ? b : c"', this.advance().span)
    return this.failExpected('a value')
  }

  /**
   * The method calls, the members, the items and the calls of a result that follow an operand, if any.
   * The operand starts at `start`, with its parentheses.
   */
  private parseDots<Operand extends Expression>(operand: Operand, start: Span): Operand | Dotted {
    let receiver: Operand | Dotted = operand
    while (true) {
      if (this.isPunctuator('(') && (isCall(receiver) || isItem(receiver))) {
        const args = this.parseArguments()
        receiver = { kind: 'resultCall', callee: receiver, args, span: this.spanFrom(start) }
        continue
      }
      if (this.isPunctuator('[') && canHaveItems(receiver)) {
        const index = this.parseIndex()
        receiver = { kind: 'item', receiver, index, span: this.spanFrom(start) }
        continue
      }
      if (!this.isPunctuator('.')) return receiver
      this.advance()
      if (this.current.kind !== 'name') this.failExpected('a name')
      const { text: name, span: nameSpan } = this.advance()
      if (this.isPunctuator('(')) {
        const args = this.parseArguments()
        receiver = { kind: 'methodCall', receiver, method: name, methodSpan: nameSpan, args, span: this.spanFrom(start) }
      } else {
        this.countOperator(nameSpan)
        receiver = { kind: 'member', receiver, name, nameSpan, span: this.spanFrom(start) }
      }
    }
  }

  private parseObject(): ObjectExpression {
    const start = this.current.span
    const members = this.parseBraces((isClosed) => this.parseMember(isClosed), {
      '=': '"=" cannot give a member its value. Write ":" instead',
    })
    return { kind: 'object', members, span: this.spanFrom(start) }
  }

  private parseMember(isClosed: boolean): Member {
    const { text: name, span: nameSpan } = this.advance()
    if (!this.isPunctuator(':')) return { name, nameSpan, value: { kind: 'reference', name, index: null, span: nameSpan } }
    this.advance()
    return { name, nameSpan, value: nameFunction(this.parseValueInBraces(isClosed), name) }
  }

  /** Without a closing brace, an equals sign after the value rather belongs to the next statement. */
  private parseValueInBraces(isClosed: boolean): Expression {
    return isClosed ? this.parseExpression() : this.parseConditional()
  }

  /**
   * What braces enclose if they are not those of a body: names, with what may follow each of them,
   * separated by commas. `misplaced` has messages for punctuators that are a likely mistake after a name.
   */
  private parseBraces<Item>(parseItem: (isClosed: boolean) => Item, misplaced: Record<string, string>): Item[] {
    const opening = this.position
    const closing = this.closingBraces.get(opening)
    const isClosed = closing !== undefined
    // Without a closing brace, whatever comes instead of it is less helpful, unless the statement ends there.
    const failExpected = (expected: string) => {
      if (isClosed || this.isPunctuator(';')) this.failExpected(expected)
      this.fail('This "{" has no "}"', this.tokens[opening]!.span)
    }
    this.outerBrace ??= opening
    this.advanceOperator()
    this.operators += extraOperatorsPerNesting
    const items: Item[] = []
    while (this.position !== closing) {
      if (this.current.kind !== 'name') failExpected(items.length > 0 ? 'a name' : 'a name or "}"')
      items.push(parseItem(isClosed))
      if (this.position === closing) break
      const { text, span } = this.current
      if (isClosed && Object.hasOwn(misplaced, text)) this.fail(misplaced[text]!, span)
      if (text !== ',') failExpected('"," or "}"')
      this.advance()
    }
    this.advance()
    this.operators -= extraOperatorsPerNesting
    if (this.outerBrace === opening) this.outerBrace = null
    return items
  }

  private parseList(): ListExpression {
    const opening = this.current.span
    this.advanceOperator()
    const items: Expression[] = []
    while (!this.isPunctuator(']')) {
      this.rejectOpenList(opening)
      items.push(this.parseExpression())
      if (this.isPunctuator(']')) break
      this.rejectOpenList(opening)
      if (!this.isPunctuator(',')) this.failExpected('"," or "]"')
      this.advance()
    }
    this.advance()
    return { kind: 'list', items, span: this.spanFrom(opening) }
  }

  /** Reports that the closing bracket is missing if what comes instead cannot be a part of the list. */
  private rejectOpenList(opening: Span): void {
    const { kind, text } = this.current
    if (this.isFunctionExpression()) return
    if (kind === 'end' || kind === 'keyword' || [';', ')', '}'].includes(text)) this.fail('This "[" has no "]"', opening)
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
    this.expectPunctuator(')')
    return expression
  }

  private parseNumber(): NumberLiteral {
    const { text, span } = this.advance()
    return { kind: 'number', value: Number(text), span }
  }

  private parseSymbol(): SymbolLiteral {
    const { text, span } = this.advance()
    return { kind: 'symbol', name: text.slice(1, -1), span }
  }

  private parseReferenceOrCall(): Reference | Call {
    const next = this.tokens[this.position + 1]!
    return next.kind === 'punctuator' && next.text === '(' ? this.parseCall() : this.parseReference()
  }

  private parseCall(): Call {
    const { text: name, span } = this.advance()
    const args = this.parseArguments()
    return { kind: 'call', name, args, span: this.spanFrom(span) }
  }

  /** Values in parentheses, separated by commas. */
  private parseArguments(): Expression[] {
    if (!this.isPunctuator('(')) this.failExpected('"("')
    this.advanceOperator()
    this.operators += extraOperatorsPerNesting
    const args = this.parseValues()
    this.expectPunctuator(')')
    this.operators -= extraOperatorsPerNesting
    return args
  }

  /** Any number of values up to a closing parenthesis, separated by commas. */
  private parseValues(): Expression[] {
    const values: Expression[] = []
    if (this.isPunctuator(')')) return values
    values.push(this.parseExpression())
    while (this.isPunctuator(',')) {
      this.advance()
      values.push(this.parseExpression())
    }
    return values
  }

  private parseReference(): Reference {
    const { text: name, span } = this.advance()
    if (!this.isPunctuator('[')) return { kind: 'reference', name, index: null, span }
    const index = this.parseIndex()
    return { kind: 'reference', name, index, span: this.spanFrom(span) }
  }

  /** A value in brackets. */
  private parseIndex(): Expression {
    this.advanceOperator()
    this.operators += extraOperatorsPerNesting
    // Not a whole expression, because an equals sign after it rather means that the bracket is missing.
    const index = this.parseConditional()
    this.expectPunctuator(']')
    this.operators -= extraOperatorsPerNesting
    return index
  }

  /** Whether a function without a name starts here, and not the declaration of one, in front of which something is missing. */
  private isFunctionExpression(): boolean {
    if (this.current.text !== 'fn') return false
    const [next, afterNext] = [this.tokens[this.position + 1], this.tokens[this.position + 2]]
    return next?.kind !== 'name' || afterNext?.text !== '('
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

  private isPunctuator(text: string): boolean {
    return this.current.kind === 'punctuator' && this.current.text === text
  }

  /** Returns the current token and moves on, but never past the end. */
  private advance(): Token {
    const token = this.current
    if (token.kind !== 'end') this.position++
    return token
  }

  private advanceOperator(): void {
    this.countOperator(this.advance().span)
  }

  private countOperator(span: Span): void {
    if (++this.operators > maxOperators) {
      this.fail(tooManyOperators, span)
    }
  }

  private expectPunctuator(text: string): Token {
    if (!this.isPunctuator(text)) this.failExpected(`"${text}"`)
    return this.advance()
  }

  private failExpected(expected: string): never {
    const { kind, text, span } = this.current
    // A symbol has quotes of its own.
    const found = kind === 'end' ? 'the end of the code' : kind === 'symbol' ? text : `"${text}"`
    this.fail(`Expected ${expected}, found ${found}`, span)
  }

  private fail(message: string, span: Span): never {
    throw new SyntaxFailure(createError(message, span))
  }

  /**
   * Skips to after the next semicolon, or after the next block in braces if a statement can follow
   * there. Stops in front of the closing brace of a body and of a statement that starts with a keyword, which the caller goes on with.
   * With `isOver`, only skips what is left in braces.
   */
  private skipStatement(isOver: boolean): void {
    // What is left in braces belongs to the statement, so it must not be taken for the next one.
    const closingOuterBrace = this.outerBrace === null ? undefined : this.closingBraces.get(this.outerBrace)
    if (closingOuterBrace !== undefined) this.position = closingOuterBrace + 1
    else if (isOver) return
    while (this.current.kind !== 'end' && !this.isPunctuator('}') && !this.isStatementStart()) {
      const closingBrace = this.closingBraces.get(this.position)
      if (closingBrace !== undefined) this.position = closingBrace
      const { text } = this.advance()
      if (text === ';' || (text === '}' && this.current.kind !== 'punctuator')) return
    }
  }

  /** Whether a keyword followed by what belongs to it shows that the next statement starts here. */
  private isStatementStart(): boolean {
    const { text } = this.current
    const next = this.tokens[this.position + 1]
    if (text === 'for' || text === 'if' || text === 'oversample') return next?.text === '('
    if (text === 'else') return true
    if (text === 'export') return next?.kind === 'keyword'
    return (text === 'return' && next?.text !== ';') || ((text === 'fn' || text === 'let' || text === 'const') && next?.kind === 'name')
  }
}

/** What can follow an operand without an operator. */
type Dotted = MethodCall | MemberExpression | ItemExpression | ResultCall

interface OpenBrace {
  position: number
  /** Whether it starts the body of a function, a loop or a branch, and not a part of a statement. */
  isBody: boolean
  isLoop: boolean
  /** Whether the function has no name, so that the statement goes on after its body. */
  isInStatement: boolean
  /** Whether the current statement of the body is a `return`. */
  isInReturn: boolean
}

/**
 * Finds the closing brace of each opening one. While an object is being typed, its closing brace is
 * missing, and must not be taken from the body around it. So an object ends at the latest where the
 * next statement starts. The same goes for a function without a name, which ends after its `return`,
 * and for a loop, which ends before one.
 */
function matchBraces(tokens: readonly Token[], headerEnds: ReadonlyMap<number, number>): Map<number, number> {
  /** What is right after a header or an `else`, by the keyword. */
  const branches = new Map(Array.from(headerEnds, ([keyword, end]) => [end + 1, tokens[keyword]!.text]))
  for (const [position, { text }] of tokens.entries()) if (text === 'else') branches.set(position + 1, text)
  const closingBraces = new Map<number, number>()
  const open: OpenBrace[] = []
  const openBodies: OpenBrace[] = []
  /** Whether the last function that started has no name. */
  let isUnnamed = false
  const close = () => {
    const brace = open.pop()
    if (brace?.isBody) openBodies.pop()
    return brace
  }
  const dropObjects = () => {
    while (open.at(-1)?.isBody === false) open.pop()
  }
  for (const [position, { kind, text }] of tokens.entries()) {
    const next = tokens[position + 1]
    const afterNext = tokens[position + 2]
    if (text === 'fn') isUnnamed = next?.text === '('
    if (text === '{') {
      const isBody = !isBeforeObject(tokens[position - 1]) || (tokens[position - 1]?.text === '=>' && startsBlock(tokens, position))
      const isLoop = branches.get(position) === 'for'
      const brace = { position, isBody, isLoop, isInStatement: isBody && !branches.has(position) && isUnnamed, isInReturn: false }
      open.push(brace)
      if (isBody) openBodies.push(brace)
    }
    // Before another member or the end of the object, a semicolon only stands in the place of a comma.
    const isInObject =
      open.at(-1)?.isBody === false &&
      (text === ';' ? afterNext?.text === ':' || (next?.text === '}' && afterNext?.text === ';') : next?.text === ':')
    const isStatementStart = kind === 'keyword' && !(text === 'fn' && isUnnamed)
    if ((isStatementStart || text === ';') && !isInObject) {
      dropObjects()
      // A single one that a condition decides about does not end what is around it.
      const isReturn = text === 'return' && (branches.get(position) ?? 'for') === 'for'
      if (isReturn) while (open.at(-1)?.isLoop) close()
      const body = open.at(-1)
      // Nothing but the end of the body can follow a "return", so if something else does, that end is missing.
      const isEndMissing = body?.isInReturn && body.isInStatement && open.length > 1 && next?.text !== '}'
      if (isEndMissing) close()
      const statementBody = isEndMissing && text === ';' ? undefined : open.at(-1)
      if (statementBody?.isBody) statementBody.isInReturn = isReturn
    }
    if (text === '}') {
      // For the same reason, this is the end of the body if no object can end here.
      if (openBodies.at(-1)?.isInReturn && next?.kind !== 'punctuator') dropObjects()
      const opening = close()
      if (opening) closingBraces.set(opening.position, position)
    }
  }
  return closingBraces
}

/** Finds the closing parenthesis of each header, which is that of a loop, a condition or an `oversample`, by the position of its keyword. */
function findHeaderEnds(tokens: readonly Token[]): Map<number, number> {
  const headerEnds = new Map<number, number>()
  const open: number[] = []
  for (const [position, { kind, text }] of tokens.entries()) {
    if (kind !== 'punctuator') continue
    if (text === '(') open.push(position)
    if (text !== ')') continue
    const keyword = (open.pop() ?? 0) - 1
    if (headerKeywords.has(tokens[keyword]?.text ?? '')) headerEnds.set(keyword, position)
  }
  return headerEnds
}

/** Whether an opening brace after a token starts an object, as far as that can be told. */
function isBeforeObject(token: Token | undefined): boolean {
  if (token?.kind === 'keyword') return token.text !== 'fn' && token.text !== 'else'
  return token?.kind === 'punctuator' && !')]};'.includes(token.text)
}

/** Whether an opening brace encloses statements although it stands in the place of a value. */
function startsBlock(tokens: readonly Token[], position: number): boolean {
  return tokens[position]?.text === '{' && tokens[position + 1]?.kind === 'keyword' && tokens[position + 2]?.text !== ':'
}

/** Lets messages about a function without a name use that of what holds it. */
function nameFunction(value: Expression, name: string): Expression {
  if (value.kind === 'functionExpression') value.name ??= name
  return value
}

function isCall(expression: Expression): expression is Call | MethodCall | ResultCall {
  return expression.kind === 'call' || expression.kind === 'methodCall' || expression.kind === 'resultCall'
}

/** Whether an expression is an item of a list, going by how it is written. The brackets of `in` and `out` select a channel. */
function isItem(expression: Expression): boolean {
  if (expression.kind === 'reference') return expression.index !== null && expression.name !== 'in' && expression.name !== 'out'
  return expression.kind === 'item'
}

/** Whether an index can follow. After anything else, a semicolon or an operator is missing instead. */
function canHaveItems(expression: Expression): boolean {
  return expression.kind === 'list' || expression.kind === 'object' || expression.kind === 'member' || expression.kind === 'conditional' || isCall(expression) || isItem(expression)
}

/** Turns what is written like the member of an object into an output, if it is one of `out` or `cv`. */
function toOutput<Target extends Expression>(target: Target): Target | NamedOutput {
  if (target.kind !== 'member' || target.receiver.kind !== 'reference' || target.receiver.index) return target
  const owner = target.receiver.name
  return owner === 'out' || owner === 'cv' ? { kind: 'namedOutput', owner, name: target.name, span: target.span } : target
}

function getAssignmentProblem(target: Dotted | Call): string {
  const { kind } = target
  if (kind === 'member' && target.receiver.kind === 'reference' && target.receiver.name === 'in') return 'Inputs cannot be assigned'
  if (kind === 'item' && target.receiver.kind === 'member') {
    const output = toOutput(target.receiver)
    if (output.kind === 'namedOutput') return `One side of a pair cannot be assigned by itself. Assign both at once, as in "${output.owner}.${output.name} = [left, right];"`
  }
  if (kind === 'member' || (kind === 'item' && target.index.kind === 'symbol')) return 'A member cannot be assigned, because an object never changes'
  return kind === 'item' ? 'An item of a list cannot be assigned, because a list never changes' : 'A call cannot be assigned'
}

function isOrderOperator(text: string): text is OrderOperator {
  return orderOperators.has(text)
}

function isBinaryOperator(text: string): text is BinaryOperator {
  return Object.hasOwn(precedences, text)
}
