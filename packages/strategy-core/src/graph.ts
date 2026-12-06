import { compileCircuit } from './compiler'
import type { CompiledCircuit } from './types'
import { describeStrategy } from './expr'
import {
  INTERVALS,
  type BlockParams,
  type BlockType,
  type CompareOp,
  type ConditionLeaf,
  type Expr,
  type FlowEdge,
  type FlowNode,
  type Interval,
  type OrderRepeat,
  type OrderSize,
  type ProtectionRule,
  type SeriesRef,
  type StrategyIR,
} from './types'

const INDICATORS = new Set<BlockType>(['rsi', 'sma', 'ema', 'macd', 'priceChange', 'volume', 'price'])
const CONDITIONS = new Set<BlockType>(['gt', 'lt', 'crossAbove', 'crossBelow', 'eq'])
const LOGIC = new Set<BlockType>(['and', 'or', 'not'])

const CONDITION_OP: Record<string, CompareOp> = {
  gt: 'GREATER_THAN',
  lt: 'LESS_THAN',
  crossAbove: 'CROSSES_ABOVE',
  crossBelow: 'CROSSES_BELOW',
  eq: 'EQUALS',
}

export function defaultParams(type: BlockType): BlockParams {
  switch (type) {
    case 'rsi':
      return { period: 14, source: 'close', overbought: 70, oversold: 30, interval: '1h', operator: null, }
    case 'sma':
      return { period: 50, operator: null, interval: '1h' }
    case 'ema':
      return { period: 21, operator: null, interval: '1h' }
    case 'macd':
      return { fast: 12, slow: 26, signalPeriod: 9, operator: null, interval: '1h' }
    case 'priceChange':
      return { period: 1, operator: 'LESS_THAN', value: -5, interval: '1h' }
    case 'volume':
      return {
        volumeType: 'average',
        period: 20,
        operator: null,
        interval: '1h',
      }
    case 'price':
      return {
        interval: '1h',
      }
    case 'pnl':
      return { pnlScope: 'position', value: 5 }
    case 'takeProfit':
    case 'stopLoss':
      return { pnlScope: 'position' }
    case 'buy':
      return { sizeMode: 'percent', size: 100, repeat: false }
    case 'sell':
      return { sizeMode: 'percent', size: 100, repeat: true }
    case 'gt':
    case 'lt':
    case 'eq':
      return { value: 0 }
    default:
      return {}
  }
}

export function blockTitle(type: BlockType): string {
  const titles: Record<BlockType, string> = {
    rsi: 'RSI',
    sma: 'SMA',
    ema: 'EMA',
    macd: 'MACD',
    priceChange: 'Price Change',
    volume: 'Volume',
    price: 'Price',
    pnl: 'PnL',
    takeProfit: 'Take Profit',
    stopLoss: 'Stop Loss',
    gt: 'Greater Than',
    lt: 'Less Than',
    crossAbove: 'Crosses Above',
    crossBelow: 'Crosses Below',
    eq: 'Equals',
    and: 'AND',
    or: 'OR',
    not: 'NOT',
    buy: 'BUY',
    sell: 'SELL',
    hold: 'HOLD',
  }
  return titles[type]
}

export function blockSubtitle(type: BlockType, data: BlockParams): string {
  if (INDICATORS.has(type)) {
    const interval = data.interval ? data.interval.toUpperCase() : ''
    if (type === 'rsi') {
      const period = data.period ?? 14
      const source = data.source ?? 'close'

      const periodLabel =
        Number.isInteger(period) && period >= 2
          ? String(period)
          : '—'

      if (data.operator) {
        return [
          `RSI(${periodLabel}) ${opSymbol(data.operator)} ${data.value ?? '—'}`,
          interval,
        ]
          .filter(Boolean)
          .join(' · ')
      }

      return [
        periodLabel,
        source.toUpperCase(),
        interval,
      ]
        .filter(Boolean)
        .join(' · ')
    }

    if (type === 'price') {
      const body = data.value != null
        ? `${data.value} USDT`
        : 'Market Price'

      return interval ? `${body} · ${interval}` : body
    }
    
    if (type === 'priceChange') {
      const bars = data.period ?? 1
      const value = data.value ?? -5
      const magnitude = Math.abs(value)

      let body: string

      if (data.operator === 'GREATER_THAN' && value > 0) {
        body = `Increase > ${magnitude}%`
      } else if (data.operator === 'LESS_THAN' && value < 0) {
        body = `Decrease > ${magnitude}%`
      } else {
        body = data.operator
          ? `${opSymbol(data.operator)} ${value}%`
          : 'Series only'
      }

      const periodLabel =
        `${bars} ${bars === 1 ? 'bar' : 'bars'}`

      return [body, periodLabel, interval]
        .filter(Boolean)
        .join(' · ')
    }
    if (type === 'volume') {
      const period = data.period ?? 1

      const volumeType = data.volumeType ??
        (period <= 1 ? 'current' : 'average')

      const periodLabel =
        Number.isInteger(period) && period > 0
          ? String(period)
          : '—'

      const modeLabel =
        volumeType === 'relative'
          ? `Relative (${periodLabel})`
          : volumeType === 'average'
            ? `Average (${periodLabel})`
            : 'Current'

      const suffix =
        volumeType === 'relative' ? '×' : ''

      const body = data.operator
        ? `${modeLabel} ${opSymbol(data.operator)} ${data.value ?? '—'}${suffix}`
        : modeLabel

      return interval ? `${body} · ${interval}` : body
    }
    const head =
      type === 'macd'
        ? `${data.fast ?? 12}/${data.slow ?? 26}/${data.signalPeriod ?? 9}`
        : `${data.period ?? ''}`
    const body = data.operator ? `${head} ${opSymbol(data.operator)} ${data.value ?? 0}` : head
    return interval ? `${body} · ${interval}` : body
  }
  if (type === 'pnl') return `${data.pnlScope === 'lot' ? 'lot' : 'position'} ${signedPercent(Number(data.value ?? 5))}`
  if (type === 'takeProfit' || type === 'stopLoss') return data.pnlScope === 'lot' ? 'one trade' : data.pnlScope === 'position' ? 'position' : ''
  if ((type === 'buy' || type === 'sell') && data.size != null) {
    const sizeLabel = data.sizeMode === 'quote' ? (type === 'sell' ? `${data.size} USDT short` : `${data.size} USDT`) : `${data.size}%`
    const repeatLabel = data.repeat ? 'each' : ''
    const limitLabel = data.repeatLimit ? `×${data.repeatLimit}` : ''
    return [sizeLabel, repeatLabel, limitLabel].filter(Boolean).join(' · ')
  }
  if (CONDITIONS.has(type) && type !== 'crossAbove' && type !== 'crossBelow' && data.value != null) {
    return `B or ${data.value}`
  }
  return ''
}

function opSymbol(op: CompareOp): string {
  if (op === 'GREATER_THAN') return '>'
  if (op === 'LESS_THAN') return '<'
  if (op === 'EQUALS') return '='
  if (op === 'CROSSES_ABOVE') return 'crosses above'
  return 'crosses below'
}

export function outputKind(
  node: FlowNode,
  sourceHandle?: string | null,
): 'series' | 'bool' | 'none' {
  if (
    node.type === 'buy' ||
    node.type === 'sell' ||
    node.type === 'hold'
  ) {
    return 'none'
  }

  if (node.type === 'rsi') {
    if (sourceHandle === 'rsi') {
      return 'series'
    }

    if (
      sourceHandle === 'overbought' ||
      sourceHandle === 'oversold'
    ) {
      return 'bool'
    }

    // Compatibility with old RSI blocks
    if (
      sourceHandle == null ||
      sourceHandle === 'out'
    ) {
      return node.data.operator
        ? 'bool'
        : 'series'
    }

    return 'none'
  }

  if (node.type === 'pnl') return 'bool'
  if (node.type === 'takeProfit' || node.type === 'stopLoss') return 'none'
  if (CONDITIONS.has(node.type) || LOGIC.has(node.type)) return 'bool'
  if (node.type === 'price') return 'series'

  return node.data.operator ? 'bool' : 'series'
}

export function connectionError(
  source: FlowNode,
  target: FlowNode,
  targetHandle: string | null,
  existing: FlowEdge[],
  nodes: FlowNode[] = [],
  sourceHandle?: string | null,
): string | null {
  if (source.id === target.id) return 'A block cannot connect to itself'
  const produced = outputKind(source, sourceHandle)
  if ((target.type === 'takeProfit' || target.type === 'stopLoss') && produced === 'series') {
    return `Set a threshold on ${blockTitle(source.type)}, or connect it through a comparison`
  }
  if (produced === 'none') return `${blockTitle(source.type)} has no output`
  const handle = targetHandle ?? ''
  const expected = expectedInput(target, handle)
  if (!expected) return `${blockTitle(target.type)} does not accept that connection`
  if (produced !== expected) {
    return produced === 'series'
      ? 'A price series has to go into a comparison. Turn on a threshold, or use Greater / Less / Cross.'
      : 'This input expects a price series, not a true/false signal'
  }
  const sameHandle = existing.filter((edge) => edge.target === target.id && (edge.targetHandle ?? '') === handle)
  const allowsMany = (target.type === 'and' || target.type === 'or') && handle === 'in'
  if (!allowsMany && sameHandle.length > 0) return `${blockTitle(target.type)} already has that input connected`
  return null
}

function expectedInput(target: FlowNode, handle: string): 'series' | 'bool' | null {
  if (CONDITIONS.has(target.type)) return handle === 'a' || handle === 'b' ? 'series' : null
  if (target.type === 'and' || target.type === 'or' || target.type === 'not') return handle === 'in' ? 'bool' : null
  if (target.type === 'buy' || target.type === 'sell' || target.type === 'hold' || target.type === 'takeProfit' || target.type === 'stopLoss') return handle === 'in' ? 'bool' : null
  return null
}

export interface CompileSuccess {
  ok: true
  ir: StrategyIR
  circuit: CompiledCircuit
  summary: string[]
  warnings: string[]
}

export interface CompileFailure {
  ok: false
  errors: string[]
  warnings: string[]
}

export type CompileResult = CompileSuccess | CompileFailure

function rsiOutputCondition(
  node: FlowNode,
  sourceHandle: string | null | undefined,
  errors: string[],
  fallbackInterval: Interval,
): ConditionLeaf | null {
  if (
    sourceHandle !== 'overbought' &&
    sourceHandle !== 'oversold'
  ) {
    return null
  }

  const isOverbought =
    sourceHandle === 'overbought'

  const threshold = isOverbought
    ? node.data.overbought ?? 70
    : node.data.oversold ?? 30

  if (
    !Number.isFinite(threshold) ||
    threshold < 0 ||
    threshold > 100
  ) {
    errors.push('RSI threshold must be between 0 and 100.')
    return null
  }

  return {
    type: 'condition',

    left: seriesFrom(
      node,
      errors,
      fallbackInterval,
    ),

    operator: isOverbought
      ? 'GREATER_THAN'
      : 'LESS_THAN',

    right: {
      type: 'number',
      value: threshold,
    },
  }
}

export function compileGraph(nodes: FlowNode[], edges: FlowEdge[], name: string, fallbackInterval: Interval = '1h'): CompileResult {
  const errors: string[] = []
  const warnings: string[] = []
  const byId = new Map<string, FlowNode>()
  for (const node of nodes) {
    if (byId.has(node.id)) errors.push('Duplicate block id')
    byId.set(node.id, node)
  }
  const buys = nodes.filter((node) => node.type === 'buy')
  const sells = nodes.filter((node) => node.type === 'sell')
  if (buys.length === 0 && sells.length === 0) errors.push('Add a BUY or SELL block.')
  if (buys.length > 1) errors.push('Use one BUY block. Combine conditions with AND or OR.')
  if (sells.length > 1) errors.push('Use one SELL block. Combine conditions with AND or OR.')
  if (nodes.some((node) => node.type === 'hold')) {
    warnings.push('HOLD is what the strategy does when neither BUY nor SELL fires. The HOLD block is not part of the circuit.')
  }

  for (const edge of edges) {
    const source = byId.get(edge.source)
    const target = byId.get(edge.target)
    if (!source || !target) {
      errors.push('A connection points at a missing block.')
      continue
    }
    const message = connectionError(
      source,
      target,
      edge.targetHandle ?? null,
      edges.filter((item) => item.id !== edge.id),
      nodes,
      edge.sourceHandle,
    )
    if (message) errors.push(message)
  }

  if (errors.length > 0) return { ok: false, errors: unique(errors), warnings }

  const visiting = new Set<string>()
  const buildExpr = (
    node: FlowNode,
    sourceHandle?: string | null,
  ): Expr | null => {
    if (visiting.has(node.id)) {
      errors.push('The strategy contains a cycle.')
      return null
    }
    visiting.add(node.id)
    try {
      if (node.type === 'rsi') {
        if (
          sourceHandle === 'overbought' ||
          sourceHandle === 'oversold'
        ) {
          return rsiOutputCondition(
            node,
            sourceHandle,
            errors,
            fallbackInterval,
          )
        }

        if (sourceHandle === 'rsi') {
          errors.push(
            'RSI series must be connected to a comparison block.'
          )

          return null
        }
      }
      if (node.type === 'pnl') {
        const percent = readPnlPercent(node.data.value, errors)
        if (percent == null) return null
        return { type: 'pnl', scope: node.data.pnlScope === 'lot' ? 'lot' : 'position', percent }
      }
      if (INDICATORS.has(node.type)) {
        if (!node.data.operator) {
          errors.push(`${blockTitle(node.type)} outputs a series. Connect it to a comparison, or set an operator and a threshold.`)
          return null
        }
        if (node.data.value == null || Number.isNaN(node.data.value)) {
          errors.push(`${blockTitle(node.type)} needs a threshold value.`)
          return null
        }
        const left = seriesFrom(node, errors, fallbackInterval)
        return { type: 'condition', left, operator: node.data.operator, right: { type: 'number', value: node.data.value } }
      }
      if (CONDITIONS.has(node.type)) return conditionFrom(node, byId, edges, errors, fallbackInterval)
      if (node.type === 'and' || node.type === 'or' || node.type === 'not') {
        const inputs = incoming(edges, node.id, 'in')
          .map((edge) => {
            const source = byId.get(edge.source)

            if (!source) {
              errors.push('Logic input is missing.')
              return null
            }

            return buildExpr(
              source,
              edge.sourceHandle,
            )
          })
        if (node.type === 'not' && inputs.length !== 1) errors.push('NOT needs exactly one input.')
        if ((node.type === 'and' || node.type === 'or') && inputs.length < 2) errors.push(`${blockTitle(node.type)} needs at least two inputs.`)
        if (inputs.some((input) => input == null)) return null
        const kind = node.type === 'and' ? 'AND' : node.type === 'or' ? 'OR' : 'NOT'
        return { type: kind, inputs: inputs as Expr[] }
      }
      errors.push('An action block cannot be used as an input.')
      return null
    } finally {
      visiting.delete(node.id)
    }
  }

  const entryExpr = buys[0] ? exprFromAction(buys[0], byId, edges, errors, buildExpr) : null
  const exitExpr = sells[0] ? exprFromAction(sells[0], byId, edges, errors, buildExpr) : null
  const entrySize = buys[0] ? sizingFrom(buys[0], errors) : {}
  const exitSize = sells[0] ? sizingFrom(sells[0], errors) : {}
  const protections = protectionsFrom(nodes, edges, byId, errors, buildExpr)
  if (errors.length > 0 || (!entryExpr && !exitExpr)) {
    if (!entryExpr && !exitExpr && errors.length === 0) errors.push('BUY and SELL need a connected condition.')
    return { ok: false, errors: unique(errors), warnings }
  }

  const ir: StrategyIR = {
    version: 1,
    name: name.trim() || 'Untitled strategy',
    entry: entryExpr ? { action: 'BUY', expr: entryExpr, ...entrySize } : null,
    exit: exitExpr ? { action: 'SELL', expr: exitExpr, ...exitSize } : null,
    ...(protections.length > 0 ? { protections } : {}),
  }
  try {
    const circuit = compileCircuit(ir)
    return { ok: true, ir, circuit, summary: describeStrategy(ir), warnings }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : 'Could not compile the circuit')
    return { ok: false, errors: unique(errors), warnings }
  }
}

function protectionsFrom(
  nodes: FlowNode[],
  edges: FlowEdge[],
  byId: Map<string, FlowNode>,
  errors: string[],
  buildExpr: (node: FlowNode) => Expr | null,
): ProtectionRule[] {
  const rules: ProtectionRule[] = []
  for (const node of nodes) {
    if (node.type !== 'takeProfit' && node.type !== 'stopLoss') continue
    const links = incoming(edges, node.id, 'in')
    const source = links.length === 1 ? byId.get(links[0].source) : undefined
    if (!source) {
      errors.push(`${blockTitle(node.type)} needs a connected signal.`)
      continue
    }
    const scope = closeScope(node, source)
    if (source.type === 'pnl') {
      const percent = readPnlPercent(source.data.value, errors)
      if (percent == null) continue
      rules.push({ kind: node.type, scope, percent })
      continue
    }
    const signal = buildExpr(source)
    if (!signal) continue
    rules.push({ kind: node.type, scope, signal })
  }
  return rules
}

function closeScope(node: FlowNode, source: FlowNode): 'position' | 'lot' {
  if (node.data.pnlScope === 'lot' || node.data.pnlScope === 'position') return node.data.pnlScope
  if (source.type === 'pnl' && source.data.pnlScope === 'lot') return 'lot'
  return 'position'
}

function exprFromAction(
  action: FlowNode,
  byId: Map<string, FlowNode>,
  edges: FlowEdge[],
  errors: string[],
  buildExpr: (
    node: FlowNode,
    sourceHandle?: string | null,
  ) => Expr | null,
): Expr | null {
  const links = incoming(
    edges,
    action.id,
    'in',
  )

  if (links.length !== 1) {
    errors.push(
      `${blockTitle(action.type)} needs exactly one input.`
    )

    return null
  }

  const edge = links[0]
  const source = byId.get(edge.source)

  if (!source) {
    errors.push(
      `${blockTitle(action.type)} input is missing.`
    )

    return null
  }

  return buildExpr(
    source,
    edge.sourceHandle,
  )
}

function conditionFrom(
  node: FlowNode,
  byId: Map<string, FlowNode>,
  edges: FlowEdge[],
  errors: string[],
  fallbackInterval: Interval,
): ConditionLeaf | null {
  const operator = CONDITION_OP[node.type]
  const aLinks = incoming(edges, node.id, 'a')
  const bLinks = incoming(edges, node.id, 'b')
  if (aLinks.length !== 1) {
    errors.push(`${blockTitle(node.type)} needs a series on input A.`)
    return null
  }
  const leftNode = byId.get(aLinks[0].source)
  if (
    !leftNode ||
    outputKind(
      leftNode,
      aLinks[0].sourceHandle,
    ) !== 'series'
  ) {
    errors.push(`${blockTitle(node.type)} input A must be a price series.`)
    return null
  }
  const left = seriesFrom(leftNode, errors, fallbackInterval)
  if (bLinks.length > 1) {
    errors.push(`${blockTitle(node.type)} has more than one series on input B.`)
    return null
  }
  if (bLinks.length === 1) {
    const rightNode = byId.get(bLinks[0].source)
    if (
      !rightNode ||
      outputKind(
        rightNode,
        bLinks[0].sourceHandle,
      ) !== 'series'
    ) {
      errors.push(`${blockTitle(node.type)} input B must be a price series.`)
      return null
    }
    return { type: 'condition', left, operator, right: { type: 'series', series: seriesFrom(rightNode, errors, fallbackInterval) } }
  }
  const hasPriceTarget =
  leftNode.type === 'price' &&
  leftNode.data.value != null

  const threshold = hasPriceTarget
    ? leftNode.data.value
    : node.data.value

  if (
    (operator === 'CROSSES_ABOVE' ||
      operator === 'CROSSES_BELOW') &&
    threshold == null
  ) {
    errors.push(
      `${blockTitle(node.type)} needs a target price or a second series.`
    )
    return null
  }

  if (
    threshold == null ||
    !Number.isFinite(threshold)
  ) {
    errors.push(
      `${blockTitle(node.type)} needs a valid threshold or a second series.`
    )
    return null
  }

  if (hasPriceTarget && threshold <= 0) {
    errors.push('Price must be greater than 0.')
    return null
  }

  return {
    type: 'condition',
    left,
    operator,
    right: {
      type: 'number',
      value: threshold,
    },
  }
}

function seriesFrom(node: FlowNode, errors: string[], fallbackInterval: Interval): SeriesRef {
  const data = node.data
  const interval = blockInterval(data, fallbackInterval)
  switch (node.type) {
    case 'rsi': {
      const period = data.period ?? 14
      const overbought = data.overbought ?? 70
      const oversold = data.oversold ?? 30
      const source = data.source ?? 'close'

      if (
        !Number.isInteger(period) ||
        period < 2
      ) {
        errors.push(
          'RSI period must be an integer of at least 2.'
        )
      }

      if (
        !Number.isFinite(overbought) ||
        !Number.isFinite(oversold) ||
        oversold < 0 ||
        overbought > 100 ||
        oversold >= overbought
      ) {
        errors.push(
          'RSI levels must satisfy 0 <= Oversold < Overbought <= 100.'
        )
      }

      const sources = [
        'close',
        'open',
        'high',
        'low',
        'hl2',
        'hlc3',
        'ohlc4',
      ]

      if (!sources.includes(source)) {
        errors.push('Invalid RSI price source.')
      }

      return {
        indicator: 'RSI',
        period,
        interval,
        source,
      }
    }
    case 'sma': {
      const period = finite(data.period, 50)
      if (period < 1) errors.push('SMA period must be at least 1.')
      return { indicator: 'SMA', period, interval }
    }
    case 'ema': {
      const period = finite(data.period, 21)
      if (period < 1) errors.push('EMA period must be at least 1.')
      return { indicator: 'EMA', period, interval }
    }
    case 'priceChange': {
      const period = finite(data.period, 1)
      if (period < 1) errors.push('Price change period must be at least 1.')
      return { indicator: 'PRICE_CHANGE', period, interval }
    }
    case 'volume': {
      const volumeType = data.volumeType ??
        ((data.period ?? 1) <= 1 ? 'current' : 'average')

      const period =
        volumeType === 'current'
          ? 1
          : finite(data.period, 20)

      if (
        volumeType !== 'current' &&
        volumeType !== 'average' &&
        volumeType !== 'relative'
      ) {
        errors.push('Invalid volume type.')
      }

      if (!Number.isInteger(period) || period < 1) {
        errors.push('Volume period must be a positive integer.')
      }

      return {
        indicator: 'VOLUME',
        period,
        interval,
        volumeType,
      }
    }
    case 'macd': {
      const fast = finite(data.fast, 12)
      const slow = finite(data.slow, 26)
      const signal = finite(data.signalPeriod, 9)
      if (fast < 1 || slow < 1 || signal < 1) errors.push('MACD periods must be at least 1.')
      if (fast >= slow) errors.push('MACD fast period must be shorter than the slow period.')
      return { indicator: 'MACD', fast, slow, signal, interval }
    }
    case 'price':
      return { indicator: 'PRICE', interval }
    default:
      errors.push(`${blockTitle(node.type)} is not a series.`)
      return { indicator: 'PRICE', interval }
  }
}

function blockInterval(data: BlockParams, fallback: Interval): Interval {
  return data.interval && (INTERVALS as readonly string[]).includes(data.interval) ? data.interval : fallback
}

function incoming(edges: FlowEdge[], nodeId: string, handle: string): FlowEdge[] {
  return edges
    .filter((edge) => edge.target === nodeId && (edge.targetHandle ?? '') === handle)
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
}

function sizingFrom(node: FlowNode, errors: string[]): Partial<OrderSize & OrderRepeat> {
  const repeat = repeatFrom(node, errors)
  const mode = node.data.sizeMode
  const size = node.data.size
  if (mode == null && size == null) return repeat
  const label = blockTitle(node.type)
  if (mode !== 'percent' && mode !== 'quote') {
    errors.push(`${label} size must be a percent or a USDT amount.`)
    return repeat
  }
  if (typeof size !== 'number' || !Number.isFinite(size)) {
    errors.push(`${label} needs a size.`)
    return repeat
  }
  if (mode === 'percent' && (size <= 0 || size > 100)) errors.push(`${label} percent must be greater than 0 and at most 100.`)
  if (mode === 'quote' && size <= 0) errors.push(`${label} amount must be greater than 0.`)
  return { sizeMode: mode, size, ...repeat }
}

function repeatFrom(node: FlowNode, errors: string[]): Partial<OrderRepeat> {
  const order: Partial<OrderRepeat> = {}
  const label = blockTitle(node.type)
  if (typeof node.data.repeat === 'boolean') order.repeat = node.data.repeat
  if (node.data.repeatLimit != null) {
    if (!Number.isInteger(node.data.repeatLimit) || node.data.repeatLimit < 1) errors.push(`${label} repeat limit must be at least 1.`)
    else order.repeatLimit = node.data.repeatLimit
  }
  return order
}

function readPnlPercent(value: unknown, errors: string[]): number | null {
  const percent = Number(value ?? 5)
  if (!Number.isFinite(percent) || percent === 0) {
    errors.push('PnL percent cannot be 0.')
    return null
  }
  return percent
}

function signedPercent(percent: number): string {
  if (!Number.isFinite(percent) || percent === 0) return '+5%'
  return `${percent > 0 ? '+' : ''}${percent}%`
}

function finite(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function unique(items: string[]): string[] {
  return [...new Set(items)]
}

export const BLOCK_CATALOG: { category: string; blocks: { type: BlockType; hint: string }[] }[] = [
  {
    category: 'Indicators',
    blocks: [
      { type: 'rsi', hint: 'Relative strength' },
      { type: 'sma', hint: 'Simple moving average' },
      { type: 'ema', hint: 'Exponential moving average' },
      { type: 'macd', hint: 'Histogram vs zero or a level' },
      { type: 'priceChange', hint: 'Percent move' },
      { type: 'volume', hint: 'Current, average or relative trading volume' },
      { type: 'price', hint: 'Closing price and optional target price' },
      { type: 'pnl', hint: 'Profit of the open position' },
    ],
  },
  {
    category: 'Exits',
    blocks: [
      { type: 'takeProfit', hint: 'Close when the connected signal is true' },
      { type: 'stopLoss', hint: 'Close when the connected signal is true' },
    ],
  },
  {
    category: 'Conditions',
    blocks: [
      { type: 'gt', hint: 'A > B, or A > value' },
      { type: 'lt', hint: 'A < B, or A < value' },
      { type: 'crossAbove', hint: 'A crosses above B' },
      { type: 'crossBelow', hint: 'A crosses below B' },
      { type: 'eq', hint: 'A equals B, within tolerance' },
    ],
  },
  {
    category: 'Logic',
    blocks: [
      { type: 'and', hint: 'Every input is true' },
      { type: 'or', hint: 'Any input is true' },
      { type: 'not', hint: 'Inverts one signal' },
    ],
  },
  {
    category: 'Actions',
    blocks: [
      { type: 'buy', hint: 'Open a long next bar' },
      { type: 'sell', hint: 'Open a short, or close a long' },
      { type: 'hold', hint: 'Default. Not wired into the circuit' },
    ],
  },
]
