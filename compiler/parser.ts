import { createError, type Diagnostic, type Span } from './diagnostics'
import type { Token } from './lexer'
import type { Assignment, BinaryOperator, Expression, NumberLiteral, Program, Reference } from './syntax'

/** Keeps the tree shallow enough for the later stages to recurse through it. */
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
    const statements: Assignment[] = []
    while (this.current.kind !== 'end') {
      try {
        statements.push(this.parseAssignment())
      } catch (failure) {
        if (!(failure instanceof SyntaxFailure)) throw failure
        this.diagnostics.push(failure.diagnostic)
        this.skipStatement()
      }
    }
    return { statements }
  }

  private parseAssignment(): Assignment {
    this.operators = 0
    if (this.current.kind !== 'name') this.failExpected('a statement')
    const target = this.parseReference()
    this.expectSymbol('=')
    const value = this.parseExpression()
    const end = value.span.end
    // Reported where the semicolon belongs, which can be lines before the next token.
    if (!this.isSymbol(';')) this.fail('Expected ";" at the end of the statement', { start: end, end })
    const semicolon = this.advance()
    return { kind: 'assignment', target, value, span: join(target.span, semicolon.span) }
  }

  /** Stops at the first operator below the minimum precedence, and leaves it to the caller. */
  private parseExpression(minPrecedence = 1): Expression {
    let left = this.parseOperand()
    while (true) {
      const operator = this.current.text
      if (!isBinaryOperator(operator) || precedences[operator] < minPrecedence) return left
      this.advanceOperator()
      // Operators of the same precedence are left to this loop, which groups them from the left.
      const right = this.parseExpression(precedences[operator] + 1)
      left = { kind: 'binary', operator, left, right, span: join(left.span, right.span) }
    }
  }

  private parseOperand(): Expression {
    if (this.current.kind === 'number') return this.parseNumber()
    if (this.current.kind === 'name') return this.parseReference()
    return this.failExpected('a value')
  }

  private parseNumber(): NumberLiteral {
    const { text, span } = this.advance()
    return { kind: 'number', value: Number(text), span }
  }

  private parseReference(): Reference {
    const { text: name, span } = this.advance()
    if (!this.isSymbol('[')) return { kind: 'reference', name, index: null, span }
    this.advance()
    if (!/^\d+$/.test(this.current.text)) this.failExpected('a whole number')
    const index = this.parseNumber()
    const bracket = this.expectSymbol(']')
    return { kind: 'reference', name, index, span: join(span, bracket.span) }
  }

  private get current(): Token {
    return this.tokens[this.position]!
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
      this.fail(`Statement has more than ${maxOperators} operators`, span)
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

function join(first: Span, last: Span): Span {
  return { start: first.start, end: last.end }
}
