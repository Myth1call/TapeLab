export const INTERVALS = ['15m', '1h', '4h', '1d'] as const
export type Interval = (typeof INTERVALS)[number]

export const BLOCK_TYPES = [
  'rsi',
  'sma',
  'ema',
  'macd',
  'priceChange',
  'volume',
  'price',
  'pnl',
  'takeProfit',
  'stopLoss',
  'gt',
  'lt',
  'crossAbove',
  'crossBelow',
  'eq',
  'and',
  'or',
  'not',
  'buy',
  'sell',
  'hold',
] as const

export type BlockType = (typeof BLOCK_TYPES)[number]
export type VolumeType = 'current' | 'average' | 'relative'

export type CompareOp =
  | 'GREATER_THAN'
  | 'LESS_THAN'
  | 'CROSSES_ABOVE'
  | 'CROSSES_BELOW'
  | 'EQUALS'

export type IndicatorKind =
  | 'RSI'
  | 'SMA'
  | 'EMA'
  | 'MACD'
  | 'PRICE_CHANGE'
  | 'VOLUME'
  | 'PRICE'

export type PriceSource =
  | 'close'
  | 'open'
  | 'high'
  | 'low'
  | 'hl2'
  | 'hlc3'
  | 'ohlc4'

export interface SeriesRef {
  indicator: IndicatorKind
  period?: number
  fast?: number
  slow?: number
  signal?: number
  interval?: Interval
  volumeType?: VolumeType
  source?: PriceSource
}

export interface ConditionLeaf {
  type: 'condition'
  left: SeriesRef
  operator: CompareOp
  right: { type: 'number'; value: number } | { type: 'series'; series: SeriesRef }
}

export interface PnlLeaf {
  type: 'pnl'
  scope: 'position' | 'lot'
  percent: number
}

export type Leaf = ConditionLeaf | PnlLeaf

export interface LogicExpr {
  type: 'AND' | 'OR' | 'NOT'
  inputs: Expr[]
}

export type Expr = ConditionLeaf | PnlLeaf | LogicExpr

export type SizeMode = 'percent' | 'quote'

export interface OrderSize {
  sizeMode: SizeMode
  size: number
}

export interface OrderRepeat {
  repeat: boolean
  repeatLimit?: number
}

export interface ProtectionRule {
  kind: 'takeProfit' | 'stopLoss'
  scope?: 'position' | 'lot'
  percent?: number
  signal?: Expr
}

export interface StrategyIR {
  version: 1
  name: string
  entry: ({ action: 'BUY'; expr: Expr } & Partial<OrderSize> & Partial<OrderRepeat>) | null
  exit: ({ action: 'SELL'; expr: Expr } & Partial<OrderSize> & Partial<OrderRepeat>) | null
  protections?: ProtectionRule[]
}

export interface BlockParams {
  period?: number
  fast?: number
  slow?: number
  signalPeriod?: number
  operator?: CompareOp | null
  value?: number
  interval?: Interval
  volumeType?: VolumeType
  sizeMode?: SizeMode
  size?: number
  repeat?: boolean
  repeatLimit?: number | null
  pnlScope?: 'position' | 'lot'
  source?: PriceSource
  overbought?: number
  oversold?: number
}

export interface FlowNode {
  id: string
  type: BlockType
  position: { x: number; y: number }
  data: BlockParams
}

export interface FlowEdge {
  id: string
  source: string
  target: string
  sourceHandle?: string | null
  targetHandle?: string | null
}

export interface StrategyGraph {
  nodes: FlowNode[]
  edges: FlowEdge[]
}

export const VENUES = ['okx', 'uniswap'] as const
export type Venue = (typeof VENUES)[number]

export interface StrategySettings {
  venue: Venue
  symbol: string
  symbolLabel?: string | null
  interval: Interval
  initialCapital: number
  feeRate: number
  positionSize: number
  lookbackDays: number
  startTime?: number | null
  endTime?: number | null
}

export interface Candle {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface FillSize {
  mode: SizeMode
  value: number
}

export interface CandleBook {
  byInterval?: Partial<Record<Interval, Candle[]>>
  clockInterval?: Interval
}

export type Decision = 'BUY' | 'SELL' | 'HOLD'

export interface CompiledCircuit {
  netlist: Uint8Array
  netlistHex: string
  nIn: number
  nOut: 2
  gateCount: number
  leaves: Leaf[]
}

export const LIMITS = {
  maxCandles: 3000,
  maxTapeoutCandles: 1500,
} as const

export const DEFAULT_SETTINGS: StrategySettings = {
  venue: 'okx',
  symbol: 'BTC-USDT',
  interval: '1h',
  initialCapital: 1000,
  feeRate: 0.001,
  positionSize: 1,
  lookbackDays: 30,
  startTime: null,
  endTime: null,
}

export interface ClosedTrade {
  entryTime: number
  entryPrice: number
  exitTime: number
  exitPrice: number
  quantity: number
  entryFee: number
  exitFee: number
  pnl: number
  pnlPct: number
  side: 'long' | 'short'
}

export interface OpenPosition {
  entryTime: number
  entryPrice: number
  quantity: number
  markPrice: number
  unrealizedPnl: number
  unrealizedPnlPct: number
  side: 'long' | 'short'
}

export interface EquityPoint {
  time: number
  value: number
}

export interface FillMarker {
  time: number
  side: 'BUY' | 'SELL'
  price: number
}

export interface BacktestMetrics {
  initialCapital: number
  finalCapital: number
  netProfit: number
  totalReturnPct: number
  maxDrawdownPct: number
  totalTrades: number
  winningTrades: number
  losingTrades: number
  winRatePct: number
  profitFactor: number | null
  totalFees: number
  openPosition: OpenPosition | null
  openPositions: OpenPosition[]
}

export interface BacktestSimulation {
  metrics: BacktestMetrics
  trades: ClosedTrade[]
  equity: EquityPoint[]
  fills: FillMarker[]
}
