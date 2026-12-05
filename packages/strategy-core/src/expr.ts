import type { CandleBook, CompareOp, ConditionLeaf, Decision, Expr, Interval, SeriesRef, StrategyIR } from './types'
import { buildSeriesCache, knownIntervals, seriesKey } from './indicators'

export function leafKey(leaf: ConditionLeaf): string {
  return JSON.stringify({ left: leaf.left, operator: leaf.operator, right: leaf.right })
}

export function seriesRefsIn(expr: Expr | null | undefined, into: SeriesRef[] = []): SeriesRef[] {
  if (!expr) return into
  if (expr.type === 'condition') {
    into.push(expr.left)
    if (expr.right.type === 'series') into.push(expr.right.series)
    return into
  }
  for (const input of expr.inputs) seriesRefsIn(input, into)
  return into
}

export function collectLeaves(ir: StrategyIR): ConditionLeaf[] {
  const leaves: ConditionLeaf[] = []
  const seen = new Set<string>()
  const walk = (expr: Expr | null | undefined) => {
    if (!expr) return
    if (expr.type === 'condition') {
      const key = leafKey(expr)
      if (!seen.has(key)) {
        seen.add(key)
        leaves.push(expr)
      }
      return
    }
    for (const input of expr.inputs) walk(input)
  }
  walk(ir.entry?.expr)
  walk(ir.exit?.expr)
  return leaves
}

export function compare(op: CompareOp, a: number | null, b: number | null, prevA: number | null, prevB: number | null): boolean | null {
  if (a == null || b == null) return null
  switch (op) {
    case 'GREATER_THAN':
      return a > b
    case 'LESS_THAN':
      return a < b
    case 'EQUALS':
      return Math.abs(a - b) <= Math.max(1e-8, Math.abs(b) * 1e-6)
    case 'CROSSES_ABOVE':
      if (prevA == null || prevB == null) return null
      return prevA <= prevB && a > b
    case 'CROSSES_BELOW':
      if (prevA == null || prevB == null) return null
      return prevA >= prevB && a < b
    default:
      return null
  }
}

export function leafValue(
  leaf: ConditionLeaf,
  index: number,
  cache: Map<string, (number | null)[]>,
): boolean | null {
  const left = cache.get(seriesKey(leaf.left))
  if (!left) return null
  const current = left[index] ?? null
  const previous = index > 0 ? (left[index - 1] ?? null) : null
  if (leaf.right.type === 'number') {
    const level = leaf.right.value
    const prevLevel = index > 0 ? level : null
    return compare(leaf.operator, current, level, previous, prevLevel)
  }
  const right = cache.get(seriesKey(leaf.right.series))
  if (!right) return null
  return compare(leaf.operator, current, right[index] ?? null, previous, index > 0 ? (right[index - 1] ?? null) : null)
}

export function evalExpr(expr: Expr, values: Map<string, boolean>): boolean {
  if (expr.type === 'condition') return values.get(leafKey(expr)) ?? false
  if (expr.type === 'NOT') return !evalExpr(expr.inputs[0], values)
  if (expr.type === 'AND') return expr.inputs.every((input) => evalExpr(input, values))
  return expr.inputs.some((input) => evalExpr(input, values))
}

export function decodeDecision(outputs: number[]): Decision {
  const buy = outputs[0] === 1
  const sell = outputs[1] === 1
  if (buy && !sell) return 'BUY'
  if (sell && !buy) return 'SELL'
  return 'HOLD'
}

export function booleanDecision(ir: StrategyIR, bits: boolean[]): Decision {
  const leaves = collectLeaves(ir)
  const values = new Map<string, boolean>()
  leaves.forEach((leaf, index) => values.set(leafKey(leaf), bits[index] ?? false))
  const buy = ir.entry ? evalExpr(ir.entry.expr, values) : false
  const sell = ir.exit ? evalExpr(ir.exit.expr, values) : false
  if (buy && !sell) return 'BUY'
  if (sell && !buy) return 'SELL'
  return 'HOLD'
}

export function leafBitsAt(
  leaves: ConditionLeaf[],
  index: number,
  cache: Map<string, (number | null)[]>,
): boolean[] | null {
  const bits: boolean[] = []
  for (const leaf of leaves) {
    const value = leafValue(leaf, index, cache)
    if (value == null) return null
    bits.push(value)
  }
  return bits
}

export function seriesCacheForIr(
  ir: StrategyIR,
  candles: { time: number; open: number; high: number; low: number; close: number; volume: number }[],
  book?: CandleBook,
) {
  const refs: SeriesRef[] = []
  for (const leaf of collectLeaves(ir)) {
    refs.push(leaf.left)
    if (leaf.right.type === 'series') refs.push(leaf.right.series)
  }
  return buildSeriesCache(candles, refs, book)
}

export function seriesIntervals(ir: StrategyIR): Interval[] {
  return knownIntervals([...seriesRefsIn(ir.entry?.expr), ...seriesRefsIn(ir.exit?.expr)])
}

function describeSeries(series: SeriesRef): string {
  const label = seriesLabel(series)
  return series.interval ? `${label} ${series.interval}` : label
}

function seriesLabel(series: SeriesRef): string {
  switch (series.indicator) {
    case 'RSI':
      return `RSI(${series.period ?? 14})`
    case 'SMA':
      return `SMA(${series.period ?? 20})`
    case 'EMA':
      return `EMA(${series.period ?? 21})`
    case 'MACD':
      return `MACD(${series.fast ?? 12},${series.slow ?? 26},${series.signal ?? 9})`
    case 'PRICE_CHANGE':
      return `Price change(${series.period ?? 1})`
    case 'VOLUME':
      return series.period && series.period > 1 ? `Volume SMA(${series.period})` : 'Volume'
    case 'PRICE':
      return 'Price'
    default:
      return series.indicator
  }
}

const OP_TEXT: Record<CompareOp, string> = {
  GREATER_THAN: '>',
  LESS_THAN: '<',
  EQUALS: '=',
  CROSSES_ABOVE: 'crosses above',
  CROSSES_BELOW: 'crosses below',
}

function describeRight(leaf: ConditionLeaf): string {
  if (leaf.right.type === 'number') {
    const suffix = leaf.left.indicator === 'PRICE_CHANGE' ? '%' : ''
    return `${leaf.right.value}${suffix}`
  }
  return describeSeries(leaf.right.series)
}

export function describeExpr(expr: Expr): string {
  if (expr.type === 'condition') {
    return `${describeSeries(expr.left)} ${OP_TEXT[expr.operator]} ${describeRight(expr)}`
  }
  if (expr.type === 'NOT') return `NOT (${describeExpr(expr.inputs[0])})`
  const joiner = expr.type === 'AND' ? ' AND ' : ' OR '
  return expr.inputs.map((input) => (input.type === 'condition' ? describeExpr(input) : `(${describeExpr(input)})`)).join(joiner)
}

export function describeStrategy(ir: StrategyIR): string[] {
  const lines: string[] = []
  if (ir.entry) lines.push(`BUY when ${describeExpr(ir.entry.expr)}`)
  if (ir.exit) lines.push(`SELL when ${describeExpr(ir.exit.expr)}`)
  lines.push('HOLD when neither side fires, or when both fire together')
  return lines
}

export function indicatorsUsed(ir: StrategyIR): string[] {
  const refs = seriesRefsIn(ir.entry?.expr).concat(seriesRefsIn(ir.exit?.expr))
  return [...new Set(refs.map(describeSeries))]
}
