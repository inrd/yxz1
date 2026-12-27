import type { Span } from './diagnostics'

/**
 * The syntax tree. Says how the source is written, not whether it makes sense.
 * Parentheses only show in its shape. The span of what they enclose excludes them.
 */
export interface Program {
  statements: Statement[]
}

export type Statement = Declaration | MemberDeclaration | FunctionDeclaration | ReturnStatement | IfStatement | Loop | OversampleStatement | Assignment | CallStatement

export interface Declaration {
  kind: 'declaration'
  keyword: 'let' | 'const'
  name: string
  nameSpan: Span
  value: Expression
  /** Only there with `export` in front of the statement, whose own span is without it. */
  exportSpan?: Span
  span: Span
}

/** `const { name, ... } = value;`, which declares a variable for each of these members of an object. */
export interface MemberDeclaration {
  kind: 'memberDeclaration'
  keyword: Declaration['keyword']
  names: DeclaredName[]
  value: Expression
  /** As in a `Declaration`. */
  exportSpan?: Span
  span: Span
}

export interface DeclaredName {
  name: string
  nameSpan: Span
}

/** `fn name(args) { body }`, or `fn name(args) => value;`, also with a call that gives no value. */
export interface FunctionDeclaration {
  kind: 'function'
  name: string
  nameSpan: Span
  args: Argument[]
  body: Block
  /** As in a `Declaration`. */
  exportSpan?: Span
  span: Span
}

/** `fn(args) { body }` or `fn(args) => value`, which is a value itself. */
export interface FunctionExpression {
  kind: 'functionExpression'
  /** For messages, the name of the variable, member or option that it is given to. Null if there is none. */
  name: string | null
  args: Argument[]
  body: Block
  span: Span
}

export type FunctionNode = FunctionDeclaration | FunctionExpression

/** What stands for a value that a function is called with: a name for it, or names for the members of an object. */
export type Argument = NamedArgument | OptionsArgument

export interface NamedArgument {
  kind: 'name'
  name: string
  span: Span
}

/** `{ option, option = fallback, option: name, option: name = fallback, ... }` */
export interface OptionsArgument {
  kind: 'options'
  options: Option[]
  span: Span
}

export interface Option {
  /** What it is called in the function, which is the same as in a call unless the braces give it another name. */
  name: string
  nameSpan: Span
  /** What it is called in a call. */
  key: string
  keySpan: Span
  /** The value for calls that leave the option out. Null if they have to give it. */
  fallback: Expression | null
}

/** The statements of a function. In the short form, that is a single `return` with what stands after the arrow. */
export interface Block {
  statements: Statement[]
  /** Only there in the short form. A call after the arrow need not give a value, and then stands for a statement. */
  isShort?: true
  /** The closing brace, or the value after the arrow. */
  endSpan: Span
}

/** `return value;` or `return;`, which the syntax allows everywhere. */
export interface ReturnStatement {
  kind: 'return'
  /** Null if there is none. */
  value: Expression | null
  span: Span
}

/** `if (condition) { ... }`, with `else { ... }` behind it or not. */
export interface IfStatement {
  kind: 'if'
  condition: Expression
  whenTrue: Branch
  /** For `else if`, only contains the next `if`. Null if there is no `else`. */
  whenFalse: Branch | null
  span: Span
}

/** What is in the braces of an `if`, an `else` or an `oversample`, or a single statement. */
export interface Branch {
  statements: Statement[]
  span: Span
}

/** `for (header) { body }`, or with a single statement as the body. */
export interface Loop {
  kind: 'loop'
  header: CountHeader | ListHeader
  body: Statement[]
  /** Up to the closing parenthesis of the header. */
  headerSpan: Span
  span: Span
}

/** `oversample (amount) { body }`, or with a single statement as the body. */
export interface OversampleStatement {
  kind: 'oversample'
  /** What is in the parentheses, separated by commas. */
  args: Expression[]
  body: Branch
  /** Up to the closing parenthesis of the header. */
  headerSpan: Span
  span: Span
}

/** `let name = start; name < end; name += step`. `name++` and `name--` have the step 1, as in an `Assignment`. */
export interface CountHeader {
  kind: 'count'
  name: string
  nameSpan: Span
  start: Expression
  /** What has to hold between the counter and the end for another pass. */
  comparison: OrderOperator
  comparisonSpan: Span
  end: Expression
  /** Whether the step is added or subtracted. */
  direction: '+' | '-'
  step: Expression
}

/** `const name of list` */
export interface ListHeader {
  kind: 'list'
  name: string
  nameSpan: Span
  list: Expression
}

/**
 * `target = value`, or with an operator `target operator= value`, which applies it to the old value
 * and this one. `target++` and `target--` have the value 1, with the span of the operator.
 */
export interface Assignment {
  kind: 'assignment'
  target: Reference | NamedOutput
  operator: ArithmeticOperator | null
  value: Expression
  span: Span
}

/** `out.name` or `cv.name`, which only an assignment can have as its target. */
export interface NamedOutput {
  kind: 'namedOutput'
  /** What stands before the dot. Only the outputs of `out` can be heard. */
  owner: 'out' | 'cv'
  /** What stands after the dot. */
  name: string
  span: Span
}

/** A call on its own, without using a value it may give. */
export interface CallStatement {
  kind: 'callStatement'
  call: AnyCall
  span: Span
}

export type Expression =
  | NumberLiteral
  | SymbolLiteral
  | Reference
  | Call
  | MethodCall
  | ResultCall
  | FunctionExpression
  | ObjectExpression
  | ListExpression
  | MemberExpression
  | ItemExpression
  | NegateExpression
  | NotExpression
  | BinaryExpression
  | ConditionalExpression

export interface NumberLiteral {
  kind: 'number'
  value: number
  span: Span
}

/** A name in quotes, which stands for nothing but itself. */
export interface SymbolLiteral {
  kind: 'symbol'
  /** Without the quotes. */
  name: string
  span: Span
}

/** A name, with the index in brackets if there is one, for a channel or an item of a list. */
export interface Reference {
  kind: 'reference'
  name: string
  index: Expression | null
  span: Span
}

/** A name followed by values in parentheses, separated by commas. */
export interface Call {
  kind: 'call'
  name: string
  args: Expression[]
  span: Span
}

/** A call after a dot, as in `receiver.method(args)`. */
export interface MethodCall {
  kind: 'methodCall'
  receiver: Expression
  method: string
  methodSpan: Span
  args: Expression[]
  span: Span
}

/** A call of what another call gives, as in `create(1)(args)`. */
export interface ResultCall {
  kind: 'resultCall'
  callee: Expression
  args: Expression[]
  span: Span
}

export type AnyCall = Call | MethodCall | ResultCall

/** `{ name: value, ... }` */
export interface ObjectExpression {
  kind: 'object'
  members: Member[]
  span: Span
}

/** `name: value`, or only `name`, which has the variable of that name as its value. */
export interface Member {
  name: string
  nameSpan: Span
  value: Expression
}

/** `[value, ...]` */
export interface ListExpression {
  kind: 'list'
  items: Expression[]
  span: Span
}

/** A name after a dot that is not called, as in `receiver.name`. */
export interface MemberExpression {
  kind: 'member'
  receiver: Expression
  name: string
  nameSpan: Span
  span: Span
}

/** An index in brackets after anything else than a name, as in `receiver.name[index]` or `name[index][index]`. */
export interface ItemExpression {
  kind: 'item'
  receiver: Expression
  index: Expression
  span: Span
}

export interface NegateExpression {
  kind: 'negate'
  operand: Expression
  span: Span
}

/** `!operand` */
export interface NotExpression {
  kind: 'not'
  operand: Expression
  span: Span
}

export type BinaryOperator = ArithmeticOperator | ComparisonOperator | '&&' | '||'

export type ArithmeticOperator = '+' | '-' | '*' | '/'

export type ComparisonOperator = OrderOperator | '==' | '!='

/** The operators that compare by size. */
export type OrderOperator = '<' | '<=' | '>' | '>='

export interface BinaryExpression {
  kind: 'binary'
  operator: BinaryOperator
  left: Expression
  right: Expression
  span: Span
}

/** `condition ? whenTrue : whenFalse` */
export interface ConditionalExpression {
  kind: 'conditional'
  condition: Expression
  whenTrue: Expression
  whenFalse: Expression
  span: Span
}
