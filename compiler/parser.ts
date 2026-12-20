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
  DeclaredName,
  Expression,
  FunctionDeclaration,
  FunctionExpression,
  ItemExpression,
  ListExpression,
  Member,
  MemberDeclaration,
  MemberExpression,
  MethodCall,
  NumberLiteral,
  ObjectExpression,
  Option,
  OptionsArgument,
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

/** As how many operators a function in braces counts for what it contains, because it nests about as deeply. */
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
  private isInBody = false
  /** The position of the outermost brace in the current statement that is not closed yet, apart from that of a body. */
  private outerBrace: number | null = null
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
      if (this.isPunctuator('}')) this.skipClosingBrace()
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
      this.skipStatement(failure.isStatementOver)
    }
  }

  /** An error before this one is the likely reason why nothing is left to close. */
  private skipClosingBrace(): void {
    const { span } = this.advance()
    if (this.diagnostics.length === 0) this.diagnostics.push(createError('This "}" closes nothing', span))
  }

  private parseStatement(): Statement {
    this.operators = this.outerOperators
    this.outerBrace = null
    const { kind, text } = this.current
    if (kind === 'keyword' && (text === 'let' || text === 'const')) return this.parseDeclaration(text)
    if (kind === 'keyword' && text === 'fn') return this.parseFunction()
    if (kind === 'keyword' && text === 'return') return this.parseReturn()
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
    if (this.isInBody) this.fail(`A function inside another one has to be a value, as in "const ${name} = fn(x) { return x * 2; };"`, start)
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
      ':': '":" cannot give an option its default. Write "=" instead',
    })
    const span = this.spanFrom(start)
    if (options.length === 0) this.fail('The braces have to name the options, as in "{ gain = 1 }"', span)
    return { kind: 'options', options, span }
  }

  private parseOption(isClosed: boolean): Option {
    const { text: name, span: nameSpan } = this.advance()
    if (!this.isPunctuator('=')) return { name, nameSpan, fallback: null }
    this.advance()
    return { name, nameSpan, fallback: nameFunction(this.parseValueInBraces(isClosed), name) }
  }

  private parseBody(name: string | null): Block {
    if (this.isPunctuator('=>')) return this.parseShortBody()
    if (!this.isPunctuator('{')) this.failExpected('"{" or "=>"')
    return this.parseBlock(name)
  }

  /** A single value after an arrow, which stands for a body that only returns it. */
  private parseShortBody(): Block {
    const arrow = this.current.span
    this.advanceOperator()
    if (startsBlock(this.tokens, this.position)) {
      this.fail('"=>" is only for a single value. In front of statements in braces, leave it out, as in "fn(x) { return x * 2; }"', arrow)
    }
    // Not a whole expression, because what encloses the function can better tell what an equals sign means.
    const value = this.parseConditional()
    return { statements: [{ kind: 'return', value, span: value.span }], endSpan: value.span }
  }

  /**
   * The statements of a function in braces. Without the closing one, they end where the function most
   * likely should: after a `return`, or before the next function. What follows can then be read as usual.
   */
  private parseBlock(name: string | null): Block {
    const isClosed = this.closingBraces.has(this.position)
    const { span: opening } = this.expectPunctuator('{')
    const { operators, outerOperators, isInBody, outerBrace } = this
    this.outerOperators = operators + operatorsPerBody
    this.isInBody = true
    const statements: Statement[] = []
    while (this.current.kind !== 'end' && !this.isPunctuator('}')) {
      if (!isClosed && (this.current.text === 'fn' || statements.at(-1)?.kind === 'return')) break
      this.parseStatementInto(statements)
    }
    Object.assign(this, { operators, outerOperators, isInBody, outerBrace })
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
    const value = this.parseValue()
    return { kind: 'return', value, span: this.spanFrom(start) }
  }

  private parseAssignmentOrCall(): Assignment | CallStatement {
    const start = this.current.span
    const target = this.parseDots(this.parseReferenceOrCall(), start)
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
    const args: Expression[] = []
    if (!this.isPunctuator(')')) {
      args.push(this.parseExpression())
      while (this.isPunctuator(',')) {
        this.advance()
        args.push(this.parseExpression())
      }
    }
    this.expectPunctuator(')')
    this.operators -= extraOperatorsPerNesting
    return args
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
      this.fail(`Statement has more than ${maxOperators} operators, parentheses and brackets`, span)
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
    return (text === 'return' && next?.text !== ';') || ((text === 'fn' || text === 'let' || text === 'const') && next?.kind === 'name')
  }
}

/** What can follow an operand without an operator. */
type Dotted = MethodCall | MemberExpression | ItemExpression | ResultCall

interface OpenBrace {
  position: number
  /** Whether it starts the body of a function, and not a part of a statement. */
  isBody: boolean
  /** Whether the function has no name, so that the statement goes on after its body. */
  isInStatement: boolean
  /** Whether the current statement of the body is a `return`. */
  isInReturn: boolean
}

/**
 * Finds the closing brace of each opening one. While an object is being typed, its closing brace is
 * missing, and must not be taken from the body around it. So an object ends at the latest where the
 * next statement starts. The same goes for a function without a name, which ends after its `return`.
 */
function matchBraces(tokens: readonly Token[]): Map<number, number> {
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
      const brace = { position, isBody, isInStatement: isBody && isUnnamed, isInReturn: false }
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
      const body = open.at(-1)
      // Nothing but the end of the body can follow a "return", so if something else does, that end is missing.
      const isEndMissing = body?.isInReturn && body.isInStatement && open.length > 1 && next?.text !== '}'
      if (isEndMissing) close()
      const statementBody = isEndMissing && text === ';' ? undefined : open.at(-1)
      if (statementBody?.isBody) statementBody.isInReturn = text === 'return'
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

/** Whether an opening brace after a token starts an object, as far as that can be told. */
function isBeforeObject(token: Token | undefined): boolean {
  if (token?.kind === 'keyword') return token.text !== 'fn'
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
  return expression.kind === 'list' || expression.kind === 'member' || expression.kind === 'conditional' || isCall(expression) || isItem(expression)
}

function getAssignmentProblem({ kind }: Dotted | Call): string {
  if (kind === 'member') return 'A member cannot be assigned, because an object never changes'
  return kind === 'item' ? 'An item of a list cannot be assigned, because a list never changes' : 'A call cannot be assigned'
}

function isBinaryOperator(text: string): text is BinaryOperator {
  return Object.hasOwn(precedences, text)
}
