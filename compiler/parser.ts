import { createError, type Diagnostic, type Span } from './diagnostics'
import type { Token } from './lexer'
import type {
  Assignment,
  BinaryOperator,
  Call,
  CallStatement,
  Declaration,
  Expression,
  MethodCall,
  NumberLiteral,
  Program,
  Reference,
  Statement,
} from './syntax'

/**
 * Keeps statements shallow enough for the parser and the later stages to recurse
 * through them. Opening parentheses and brackets count as operators, because they nest too.
 */
const maxOperators = 1000

/** Operators with a higher precedence bind tighter. */
const precedences: Record<BinaryOperator, number> = { '+': 1, '-': 1, '*': 2, '/': 2 }

/** Builds the syntax tree. Reports at most one error per statement. */
export function parse(tokens: readonly Token[], diagnostics: Diagnostic[]): Program {
  return new Parser(tokens, diagnostics).parseProgram()
}

/** Thrown to abandon a statement, and caught by `parseProgram`. */
class SyntaxFailure {
  constructor(readonly diagnostic: Diagnostic) {}
}

class Parser {
  private position = 0
  /** How many operators the current statement has so far. */
  private operators = 0

  constructor(
    private readonly tokens: readonly Token[],
    private readonly diagnostics: Diagnostic[],
  ) {}

  parseProgram(): Program {
    const statements: Statement[] = []
    while (this.current.kind !== 'end') {
      try {
        statements.push(this.parseStatement())
      } catch (failure) {
        if (!(failure instanceof SyntaxFailure)) throw failure
        this.diagnostics.push(failure.diagnostic)
        this.skipStatement()
      }
    }
    return { statements }
  }

  private parseStatement(): Statement {
    this.operators = 0
    const { kind, text } = this.current
    if (kind === 'keyword' && (text === 'let' || text === 'const')) return this.parseDeclaration(text)
    if (kind === 'name') return this.parseAssignmentOrCall()
    return this.failExpected('a statement')
  }

  private parseDeclaration(keyword: Declaration['keyword']): Declaration {
    const start = this.advance().span
    if (this.current.kind !== 'name') this.failExpected('a name')
    const { text: name, span: nameSpan } = this.advance()
    const value = this.parseValue()
    return { kind: 'declaration', keyword, name, nameSpan, value, span: this.spanFrom(start) }
  }

  private parseAssignmentOrCall(): Assignment | CallStatement {
    const start = this.current.span
    const target = this.parseMethodCalls(this.parseReferenceOrCall(), start)
    if (target.kind === 'reference') {
      const value = this.parseValue()
      return { kind: 'assignment', target, value, span: this.spanFrom(start) }
    }
    if (this.isSymbol('=')) this.fail('A call cannot be assigned', target.span)
    this.expectStatementEnd()
    return { kind: 'callStatement', call: target, span: this.spanFrom(start) }
  }

  /** The rest of a statement, from the equals sign to the semicolon. */
  private parseValue(): Expression {
    this.expectSymbol('=')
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

  /** Stops at the first operator below the minimum precedence, and leaves it to the caller. */
  private parseExpression(minPrecedence = 1): Expression {
    const start = this.current.span
    let left = this.parseOperand()
    while (true) {
      const operator = this.current.text
      if (!isBinaryOperator(operator) || precedences[operator] < minPrecedence) return left
      this.advanceOperator()
      // Operators of the same precedence are left to this loop, which groups them from the left.
      const right = this.parseExpression(precedences[operator] + 1)
      left = { kind: 'binary', operator, left, right, span: this.spanFrom(start) }
    }
  }

  private parseOperand(): Expression {
    // Outside the method calls, so that they bind tighter than the sign.
    if (this.isSymbol('-')) return this.parseNegation()
    const start = this.current.span
    return this.parseMethodCalls(this.parseReceiver(), start)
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

  private parseNegation(): Expression {
    const start = this.current.span
    this.advanceOperator()
    const operand = this.parseOperand()
    return { kind: 'negate', operand, span: this.spanFrom(start) }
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
    const index = this.parseExpression()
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

  private skipStatement(): void {
    while (this.current.kind !== 'end' && !this.isSymbol(';')) this.advance()
    this.advance()
  }
}

function isBinaryOperator(text: string): text is BinaryOperator {
  return Object.hasOwn(precedences, text)
}
