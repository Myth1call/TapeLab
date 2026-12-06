import type { CandleBook, CompareOp, ConditionLeaf, Decision, Expr, Interval, Leaf, SeriesRef, StrategyIR } from './types'
import { buildSeriesCache, knownIntervals, seriesKey } from './indicators'

export function leafKey(leaf: Leaf): string {
  if (leaf.type === 'pnl') return JSON.stringify({ type: 'pnl', scope: leaf.scope, percent: leaf.percent })
  return JSON.stringify({ left: leaf.left, operator: leaf.operator, right: leaf.right })
}

export function seriesRefsIn(expr: Expr | null | undefined, into: SeriesRef[] = []): SeriesRef[] {
  if (!expr) return into
  if (expr.type === 'condition') {
    into.push(expr.left)
    if (expr.right.type === 'series') into.push(expr.right.series)
    return into
  }
  if (expr.type === 'pnl') return into
  for (const input of expr.inputs) seriesRefsIn(input, into)
  return into
}

export function collectLeaves(ir: StrategyIR): Leaf[] {
  const leaves: Leaf[] = []
  const seen = new Set<string>()
  const walk = (expr: Expr | null | undefined) => {
    if (!expr) return
    if (expr.type === 'condition' || expr.type === 'pnl') {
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
  for (const rule of ir.protections ?? []) walk(rule.signal)
  return leaves
}

export function protectionSignal(ir: StrategyIR): Expr | null {
  const signals = (ir.protections ?? []).flatMap((rule) => (rule.signal ? [rule.signal] : []))
  if (signals.length === 0) return null
  return signals.length === 1 ? signals[0] : { type: 'OR', inputs: signals }
}

export function decisionExprs(ir: StrategyIR): { buy: Expr | null; sell: Expr | null } {
  const signal = protectionSignal(ir)
  const buy = ir.entry?.expr ?? null
  const sell = ir.exit?.expr ?? null
  if (!signal) return { buy, sell }
  if (ir.exit?.sizeMode === 'quote') return { buy: buy ? { type: 'OR', inputs: [buy, signal] } : signal, sell }
  return { buy, sell: sell ? { type: 'OR', inputs: [sell, signal] } : signal }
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
  if (expr.type === 'condition' || expr.type === 'pnl') return values.get(leafKey(expr)) ?? false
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
  const decision = decisionExprs(ir)
  const buy = decision.buy ? evalExpr(decision.buy, values) : false
  const sell = decision.sell ? evalExpr(decision.sell, values) : false
  if (buy && !sell) return 'BUY'
  if (sell && !buy) return 'SELL'
  return 'HOLD'
}

export function leafBitsAt(
  leaves: Leaf[],
  index: number,
  cache: Map<string, (number | null)[]>,
  pnl: Map<string, boolean> = new Map(),
): boolean[] | null {
  const bits: boolean[] = []
  for (const leaf of leaves) {
    if (leaf.type === 'pnl') {
      bits.push(pnl.get(leafKey(leaf)) ?? false)
      continue
    }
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
    if (leaf.type !== 'condition') continue
    refs.push(leaf.left)
    if (leaf.right.type === 'series') refs.push(leaf.right.series)
  }
  return buildSeriesCache(candles, refs, book)
}

export function seriesIntervals(ir: StrategyIR): Interval[] {
  const refs: SeriesRef[] = []
  for (const leaf of collectLeaves(ir)) {
    if (leaf.type !== 'condition') continue
    refs.push(leaf.left)
    if (leaf.right.type === 'series') refs.push(leaf.right.series)
  }
  return knownIntervals(refs)
}

function describeSeries(series: SeriesRef): string {
  const label = seriesLabel(series)
  return series.interval ? `${label} ${series.interval}` : label
}

function seriesLabel(series: SeriesRef): string {
  switch (series.indicator) {
    case 'RSI': {
      const period = series.period ?? 14
      const source = series.source ?? 'close'

      return `RSI(${period}, ${source.toUpperCase()})`
    }
    case 'SMA':
      return `SMA(${series.period ?? 20})`
    case 'EMA':
      return `EMA(${series.period ?? 21})`
    case 'MACD':
      return `MACD(${series.fast ?? 12},${series.slow ?? 26},${series.signal ?? 9})`
    case 'PRICE_CHANGE':
      return `Price change(${series.period ?? 1})`
    case 'VOLUME': {
      const volumeType = series.volumeType ??
        ((series.period ?? 1) <= 1 ? 'current' : 'average')

      if (volumeType === 'relative') {
        return `Relative Volume(${series.period ?? 20})`
      }

      if (volumeType === 'average') {
        return `Average Volume(${series.period ?? 20})`
      }

      return 'Current Volume'
    }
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
    let suffix = ''

    if (leaf.left.indicator === 'PRICE_CHANGE') {
      suffix = '%'
    }

    if (
      leaf.left.indicator === 'VOLUME' &&
      leaf.left.volumeType === 'relative'
    ) {
      suffix = '×'
    }

    return `${leaf.right.value}${suffix}`
  }

  return describeSeries(leaf.right.series)
}

export function describeExpr(expr: Expr): string {
  if (expr.type === 'pnl') return `${expr.scope} PnL ${expr.percent > 0 ? '+' : ''}${expr.percent}%`
  if (expr.type === 'condition' && expr.left.indicator === 'PRICE_CHANGE' && expr.right.type === 'number') {
    const magnitude = Math.abs(expr.right.value)
    const direction = expr.operator === 'GREATER_THAN' ? 'rises' : expr.operator === 'LESS_THAN' ? 'falls' : 'equals'
    return `${describeSeries(expr.left)} ${direction} ${magnitude}%`
  }
  if (
  expr.type === 'condition' &&
  expr.left.indicator === 'PRICE_CHANGE' &&
  expr.right.type === 'number') {
    const value = expr.right.value
    const magnitude = Math.abs(value)

    if (
      expr.operator === 'GREATER_THAN' &&
      value > 0
    ) {
      return `${describeSeries(expr.left)} increases by more than ${magnitude}%`
    }

    if (
      expr.operator === 'LESS_THAN' &&
      value < 0
    ) {
      return `${describeSeries(expr.left)} decreases by more than ${magnitude}%`
    }

    return `${describeSeries(expr.left)} ${OP_TEXT[expr.operator]} ${value}%`
  }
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
  for (const rule of ir.protections ?? []) {
    const name = rule.kind === 'stopLoss' ? 'Stop loss' : 'Take profit'
    if (rule.signal) {
      const target = rule.scope === 'lot' ? 'one open trade' : 'the whole position'
      lines.push(`${name} closes ${target} when ${describeExpr(rule.signal)}`)
      continue
    }
    if (rule.scope == null || rule.percent == null) continue
    const target = rule.percent < 0 || rule.kind !== 'stopLoss' ? rule.percent : -rule.percent
    const signed = `${target > 0 ? '+' : ''}${target}%`
    const scope = rule.scope === 'lot' ? `each open lot that reaches ${signed}` : `the whole position at ${signed}`
    lines.push(`${name} closes ${scope}`)
  }
  lines.push('HOLD when neither side fires, or when both fire together')
  return lines
}

export function indicatorsUsed(ir: StrategyIR): string[] {
  const refs = seriesRefsIn(ir.entry?.expr).concat(seriesRefsIn(ir.exit?.expr))
  return [...new Set(refs.map(describeSeries))]
}
