import { describe, expect, it } from 'vitest'
import { decideLocal, maxDrawdown, runBacktest } from './backtest'
import { assertCircuitMatchesBoolean, circuitDecision, compileCircuit } from './compiler'
import { booleanDecision } from './expr'
import { compileGraph } from './graph'
import { alignSeries, ema, priceChangePct, rsi, sma } from './indicators'
import { DOCUMENTED_AND_HEX, evalNetlist, hexToBytes, packBits, unpackBits } from './netlist'
import { rsiMeanReversionGraph } from './template'
import type { Candle, Expr, StrategyIR } from './types'

function candle(time: number, open: number, close = open, high = Math.max(open, close), low = Math.min(open, close), volume = 1): Candle {
  return { time, open, high, low, close, volume }
}

describe('indicators', () => {
  it('SMA of a constant series is the constant', () => {
    const values = sma([5, 5, 5, 5], 3)
    expect(values[0]).toBeNull()
    expect(values[1]).toBeNull()
    expect(values[2]).toBe(5)
    expect(values[3]).toBe(5)
  })

  it('SMA uses only the current window', () => {
    expect(sma([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5])
  })

  it('EMA is seeded with an SMA and then responds to new prices', () => {
    const values = ema([1, 2, 3, 4], 3)
    expect(values[1]).toBeNull()
    expect(values[2]).toBe(2)
    expect(values[3]).toBeCloseTo(3, 8)
  })

  it('RSI saturates on a one-way move and stays inside 0..100', () => {
    const rising = rsi([1, 2, 3, 4, 5, 6, 7], 3)
    expect(rising[3]).toBe(100)
    expect(rising[6]).toBe(100)
    const falling = rsi([7, 6, 5, 4, 3, 2, 1], 3)
    expect(falling[3]).toBe(0)
    for (const value of rising.concat(falling)) {
      if (value != null) expect(value).toBeGreaterThanOrEqual(0)
      if (value != null) expect(value).toBeLessThanOrEqual(100)
    }
  })

  it('price change does not read future closes', () => {
    expect(priceChangePct([100, 90, 108], 1)).toEqual([null, -10, 20])
  })
})

describe('tapeout netlist', () => {
  it('evaluates the documented AND netlist', () => {
    const bytes = hexToBytes(DOCUMENTED_AND_HEX)
    expect(evalNetlist(bytes, 2, 1, [0, 0])).toEqual([0])
    expect(evalNetlist(bytes, 2, 1, [1, 0])).toEqual([0])
    expect(evalNetlist(bytes, 2, 1, [0, 1])).toEqual([0])
    expect(evalNetlist(bytes, 2, 1, [1, 1])).toEqual([1])
  })

  it('packs bits least-significant-bit first', () => {
    const packed = packBits([1, 0, 1])
    expect(packed[0]).toBe(0b101)
    expect(unpackBits(packed, 3)).toEqual([1, 0, 1])
  })
})

describe('compiler', () => {
  it('matches the boolean expression for random trees', () => {
    const rand = mulberry32(7)
    for (let n = 0; n < 25; n++) {
      const width = 1 + Math.floor(rand() * 4)
      const ir = randomIr(rand, width)
      const circuit = compileCircuit(ir)
      assertCircuitMatchesBoolean(ir, circuit)
    }
  })

  it('holds when buy and sell are both true', () => {
    const ir: StrategyIR = {
      version: 1,
      name: 'conflict',
      entry: { action: 'BUY', expr: { type: 'condition', left: { indicator: 'PRICE' }, operator: 'GREATER_THAN', right: { type: 'number', value: 0 } } },
      exit: { action: 'SELL', expr: { type: 'condition', left: { indicator: 'PRICE' }, operator: 'GREATER_THAN', right: { type: 'number', value: 0 } } },
    }
    const circuit = compileCircuit(ir)
    expect(circuitDecision(circuit, [true])).toBe('HOLD')
    expect(booleanDecision(ir, [true])).toBe('HOLD')
  })

  it('compiles the mean-reversion template', () => {
    const graph = rsiMeanReversionGraph()
    const compiled = compileGraph(graph.nodes, graph.edges, 'RSI Mean Reversion')
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    expect(compiled.summary[0]).toContain('RSI(14) 1h < 30')
    expect(compiled.summary[0]).toContain('Price 1h > SMA(50) 1h')
    expect(compiled.summary[1]).toContain('RSI(14) 1h > 70')
    assertCircuitMatchesBoolean(compiled.ir, compiled.circuit)
    expect(compiled.circuit.nOut).toBe(2)
    expect(compiled.circuit.nIn).toBe(3)
  })
})

describe('backtest', () => {
  it('fills on the next candle open and does not use that close as the signal price', () => {
    const candles = [
      candle(0, 100, 100),
      candle(1, 100, 100),
      candle(2, 100, 100),
      candle(3, 100, 50),
      candle(4, 10, 10),
      candle(5, 10, 12),
    ]
    const ir: StrategyIR = {
      version: 1,
      name: 'drop',
      entry: {
        action: 'BUY',
        expr: {
          type: 'condition',
          left: { indicator: 'PRICE_CHANGE', period: 1 },
          operator: 'LESS_THAN',
          right: { type: 'number', value: -40 },
        },
      },
      exit: null,
    }
    const decisions = decideLocal(candles, ir)
    expect(decisions[3]).toBe('BUY')
    expect(decisions[2]).toBe('HOLD')
    const result = runBacktest({ candles, decisions, initialCapital: 1000, feeRate: 0, positionSize: 1 })
    expect(result.fills).toEqual([{ time: 4, side: 'BUY', price: 10 }])
    expect(result.metrics.openPosition?.entryPrice).toBe(10)
    expect(result.metrics.finalCapital).toBeCloseTo(1200, 8)
  })

  it('charges fees on both sides and refuses a second buy while open', () => {
    const candles = [candle(0, 100), candle(1, 100, 100), candle(2, 100, 100), candle(3, 100, 100)]
    const decisions = ['BUY', 'BUY', 'SELL', 'HOLD'] as const
    const result = runBacktest({
      candles,
      decisions: [...decisions],
      initialCapital: 1000,
      feeRate: 0.001,
      positionSize: 1,
    })
    expect(result.fills.map((fill) => fill.side)).toEqual(['BUY', 'SELL'])
    expect(result.metrics.finalCapital).toBeCloseTo(998.001, 6)
    expect(result.trades[0].pnl).toBeCloseTo(-1.999, 6)
    expect(result.metrics.totalTrades).toBe(1)
    expect(result.metrics.losingTrades).toBe(1)
    expect(result.metrics.openPosition).toBeNull()
  })

  it('ignores a sell while flat and keeps a single long-only position', () => {
    const candles = [candle(0, 50), candle(1, 40), candle(2, 80, 90)]
    const result = runBacktest({
      candles,
      decisions: ['SELL', 'BUY', 'HOLD'],
      initialCapital: 500,
      feeRate: 0,
      positionSize: 1,
    })
    expect(result.fills).toEqual([{ time: 2, side: 'BUY', price: 80 }])
    expect(result.metrics.finalCapital).toBeCloseTo(500 * (90 / 80), 8)
    expect(result.metrics.openPosition?.unrealizedPnl).toBeCloseTo(500 * (90 / 80) - 500, 6)
  })

  it('computes drawdown from the equity peak', () => {
    expect(maxDrawdown([{ time: 0, value: 100 }, { time: 1, value: 150 }, { time: 2, value: 90 }])).toBeCloseTo(0.4, 8)
  })
})

function mulberry32(seed: number) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('candle intervals', () => {
  it('treats the same indicator on two timeframes as two inputs', () => {
    const compiled = compileGraph(
      [
        { id: 'a', type: 'priceChange', position: { x: 0, y: 0 }, data: { period: 1, operator: 'LESS_THAN', value: -5, interval: '15m' } },
        { id: 'b', type: 'priceChange', position: { x: 0, y: 80 }, data: { period: 1, operator: 'LESS_THAN', value: -5, interval: '1d' } },
        { id: 'and', type: 'and', position: { x: 200, y: 40 }, data: {} },
        { id: 'buy', type: 'buy', position: { x: 400, y: 40 }, data: {} },
      ],
      [
        { id: 'e1', source: 'a', target: 'and', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e2', source: 'b', target: 'and', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e3', source: 'and', target: 'buy', sourceHandle: 'out', targetHandle: 'in' },
      ],
      'two clocks',
    )
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    expect(compiled.circuit.nIn).toBe(2)
    expect(compiled.summary[0]).toContain('15m')
    expect(compiled.summary[0]).toContain('1d')
  })

  it('reads a higher timeframe only after that candle has closed', () => {
    const hour = 60 * 60 * 1000
    const day = 24 * hour
    const clock = Array.from({ length: 48 }, (_, i) => candle(i * hour, 100))
    const daily = [candle(0, 100, 100), candle(day, 100, 50)]
    const ir: StrategyIR = {
      version: 1,
      name: 'daily drop',
      entry: {
        action: 'BUY',
        expr: {
          type: 'condition',
          left: { indicator: 'PRICE_CHANGE', period: 1, interval: '1d' },
          operator: 'LESS_THAN',
          right: { type: 'number', value: -40 },
        },
      },
      exit: null,
    }
    const decisions = decideLocal(clock, ir, { byInterval: { '1d': daily }, clockInterval: '1h' })
    expect(decisions[46]).toBe('HOLD')
    expect(decisions[47]).toBe('BUY')
    const aligned = alignSeries(daily, [null, -50], clock, '1d', '1h')
    expect(aligned[46]).toBeNull()
    expect(aligned[47]).toBe(-50)
  })
})

function randomIr(rand: () => number, width: number): StrategyIR {
  const leaf = (index: number): Expr => ({
    type: 'condition',
    left: { indicator: 'PRICE' },
    operator: 'GREATER_THAN',
    right: { type: 'number', value: index },
  })
  const tree = (depth: number): Expr => {
    if (depth <= 0 || rand() < 0.4) return leaf(Math.floor(rand() * width))
    const kind = rand()
    if (kind < 0.2) return { type: 'NOT', inputs: [tree(depth - 1)] }
    const count = 2 + Math.floor(rand() * 2)
    return {
      type: kind < 0.6 ? 'AND' : 'OR',
      inputs: Array.from({ length: count }, () => tree(depth - 1)),
    }
  }
  return {
    version: 1,
    name: 'fuzz',
    entry: { action: 'BUY', expr: tree(3) },
    exit: rand() < 0.7 ? { action: 'SELL', expr: tree(2) } : null,
  }
}
