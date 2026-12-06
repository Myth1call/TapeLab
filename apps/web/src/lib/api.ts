import type { StrategySettings } from '@tapelab/strategy-core'

export interface StrategyRecord {
  id: string
  name: string
  graph: { nodes: unknown[]; edges: unknown[] }
  settings: StrategySettings
  summary: string[]
  netlist: string
  nIn: number
  nOut: number
  gateCount: number
  circuitId: string | null
  processorAddress: string | null
  chainId: number | null
  createdAt: string
  updatedAt: string
  backtestCount?: number
}

export interface BacktestListItem {
  id: string
  strategyId: string
  strategyName: string
  mode: 'demo' | 'tapeout'
  createdAt: string
  metrics: {
    finalCapital: number
    totalReturnPct: number
    totalTrades: number
  }
  execution: { symbol?: string; interval?: string }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    const message = typeof body.message === 'string' ? body.message : 'Request failed'
    const error = new Error(message) as Error & { code?: string; details?: unknown }
    error.code = body.error
    error.details = body.details
    throw error
  }
  return body as T
}

export const api = {
  stats: () => request<{ strategies: number; backtests: number }>('/api/stats'),
  strategies: () => request<StrategyRecord[]>('/api/strategies'),
  strategy: (id: string) => request<StrategyRecord>(`/api/strategies/${id}`),
  saveStrategy: (body: unknown, id?: string | null) =>
    request<StrategyRecord>(id ? `/api/strategies/${id}` : '/api/strategies', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(body),
    }),
  deleteStrategy: (id: string) => request<{ ok: boolean }>(`/api/strategies/${id}`, { method: 'DELETE' }),
  backtests: () => request<BacktestListItem[]>('/api/backtests'),
  backtest: (id: string) => request<BacktestDetail>(`/api/backtests/${id}`),
  runBacktest: (id: string, body: unknown) =>
    request<{ id: string }>(`/api/strategies/${id}/backtest`, { method: 'POST', body: JSON.stringify(body) }),
  tapeoutStatus: () => request<TapeoutStatus>('/api/tapeout/status'),
  processor: (address: string) => request<ProcessorInfo>(`/api/tapeout/processor?address=${address}`),
  calldata: (strategyId: string, processor: string) =>
    request<CalldataInfo>(`/api/tapeout/calldata?strategyId=${strategyId}&processor=${processor}`),
  confirmCircuit: (id: string, body: unknown) =>
    request<StrategyRecord & { txHash: string | null }>(`/api/strategies/${id}/publish-result`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  searchPools: (query: string) => request<PoolSearchHit[]>(`/api/pools/search?q=${encodeURIComponent(query)}`),
}

export interface PoolSearchHit {
  symbol: string
  label: string
}

export interface TapeoutStatus {
  chainId: number
  blockNumber: string
  factory: string
  cpuCount: string
  factorySealed: boolean
  implementation: string
  implementationMatchesTap02: boolean
  referenceProcessor: string
  referenceCircuitId: string
  referenceNetlist: string
  referenceMatchesDocumentedAnd: boolean
  referenceInfo: { nIn: number; nOut: number; nState: number; gateCount: number }
  andTruthTable: { input: number; output: number }[]
  tapeoutFeeWei: string | null
  tapeoutFeeError: string | null
  isCpu: boolean
  note: string
}

export interface ProcessorInfo {
  address: string
  isCpu: boolean
  nextId: string | null
  tapeoutFeeWei: string
  chainId: number
}

export interface CalldataInfo {
  processor: string
  feeWei: string
  nIn: number
  nOut: number
  gateCount: number
  netlist: `0x${string}`
  calldata: `0x${string}`
}

export interface OpenLot {
  entryTime: number
  entryPrice: number
  quantity: number
  markPrice: number
  unrealizedPnl: number
  unrealizedPnlPct?: number
  side?: 'long' | 'short'
}

export interface BacktestDetail {
  id: string
  mode: 'demo' | 'tapeout'
  createdAt: string
  metrics: {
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
    openPosition: OpenLot | null
    openPositions?: OpenLot[]
  }
  trades: {
    entryTime: number
    entryPrice: number
    exitTime: number
    exitPrice: number
    quantity: number
    entryFee: number
    exitFee: number
    pnl: number
    pnlPct: number
    side?: 'long' | 'short'
  }[]
  equity: { time: number; value: number }[]
  candles: [number, number, number, number, number][]
  fills: { time: number; side: 'BUY' | 'SELL'; price: number }[]
  summary: string[]
  execution: {
    mode: 'demo' | 'tapeout'
    note: string
    netlist: string
    nIn: number
    nOut: number
    gateCount: number
    processor: string | null
    circuitId: string | null
    blockNumber: string | null
    evalCalls: number
    sampleSource: string
    sampleInput: string | null
    sampleOutput: string | null
    symbol: string
    interval: string
    startTime: number
    endTime: number
    settings: StrategySettings
    buySize?: string
    sellSize?: string
    txHash: string | null
  }
  strategy: StrategyRecord
}
