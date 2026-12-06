import { describe, expect, it } from 'vitest'
import { decideLocal, maxDrawdown, runBacktest, startRuleRun } from './backtest'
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
    expect(compiled.summary[0]).toContain('RSI(14, CLOSE) 1h < 30')
    expect(compiled.summary[0]).toContain('Price 1h > SMA(50) 1h')
    expect(compiled.summary[1]).toContain('RSI(14, CLOSE) 1h > 70')
    assertCircuitMatchesBoolean(compiled.ir, compiled.circuit)
    expect(compiled.circuit.nOut).toBe(2)
    expect(compiled.circuit.nIn).toBe(3)
  })

  it('reads take profit and stop loss from the connected PnL block', () => {
    const compiled = compileGraph(
      [
        { id: 'pc', type: 'priceChange', position: { x: 0, y: 0 }, data: { period: 1, operator: 'LESS_THAN', value: -2, interval: '1h' } },
        { id: 'sell', type: 'sell', position: { x: 220, y: 0 }, data: { sizeMode: 'quote', size: 100, repeat: true } },
        { id: 'pnlTp', type: 'pnl', position: { x: 0, y: 120 }, data: { pnlScope: 'lot', value: 5 } },
        { id: 'tp', type: 'takeProfit', position: { x: 220, y: 120 }, data: {} },
        { id: 'pnlSl', type: 'pnl', position: { x: 0, y: 220 }, data: { pnlScope: 'position', value: 3 } },
        { id: 'sl', type: 'stopLoss', position: { x: 220, y: 220 }, data: {} },
      ],
      [
        { id: 'e', source: 'pc', target: 'sell', targetHandle: 'in' },
        { id: 'tpEdge', source: 'pnlTp', target: 'tp', targetHandle: 'in' },
        { id: 'slEdge', source: 'pnlSl', target: 'sl', targetHandle: 'in' },
      ],
      'shorts',
    )
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    expect(compiled.circuit.nOut).toBe(2)
    expect(compiled.circuit.nIn).toBe(1)
    expect(compiled.ir.protections).toEqual([
      { kind: 'takeProfit', scope: 'lot', percent: 5 },
      { kind: 'stopLoss', scope: 'position', percent: 3 },
    ])
    expect(compiled.summary.join('\n')).toContain('Take profit closes each open lot that reaches +5%')
    expect(compiled.summary.join('\n')).toContain('Stop loss closes the whole position at -3%')
  })

  it('keeps a negative PnL percent as a loss threshold', () => {
    const compiled = compileGraph(
      [
        { id: 'rise', type: 'priceChange', position: { x: 0, y: 0 }, data: { period: 1, operator: 'GREATER_THAN', value: 0, interval: '1h' } },
        { id: 'buy', type: 'buy', position: { x: 220, y: 0 }, data: { sizeMode: 'quote', size: 100 } },
        { id: 'pnl', type: 'pnl', position: { x: 0, y: 80 }, data: { pnlScope: 'position', value: -4 } },
        { id: 'sell', type: 'sell', position: { x: 220, y: 80 }, data: { sizeMode: 'percent', size: 100 } },
        { id: 'pnlTp', type: 'pnl', position: { x: 0, y: 160 }, data: { pnlScope: 'lot', value: -2 } },
        { id: 'tp', type: 'takeProfit', position: { x: 220, y: 160 }, data: { pnlScope: 'lot' } },
      ],
      [
        { id: 'e0', source: 'rise', target: 'buy', targetHandle: 'in' },
        { id: 'e', source: 'pnl', target: 'sell', targetHandle: 'in' },
        { id: 'tpEdge', source: 'pnlTp', target: 'tp', targetHandle: 'in' },
      ],
      'loss',
    )
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    expect(compiled.ir.exit?.expr).toEqual({ type: 'pnl', scope: 'position', percent: -4 })
    expect(compiled.ir.protections).toEqual([{ kind: 'takeProfit', scope: 'lot', percent: -2 }])
    expect(compiled.summary.join('\n')).toContain('position PnL -4%')
    expect(compiled.summary.join('\n')).toContain('each open lot that reaches -2%')
  })

  it('rejects a PnL percent of zero', () => {
    const compiled = compileGraph(
      [
        { id: 'pnl', type: 'pnl', position: { x: 0, y: 0 }, data: { pnlScope: 'position', value: 0 } },
        { id: 'sell', type: 'sell', position: { x: 220, y: 0 }, data: { sizeMode: 'percent', size: 100 } },
      ],
      [{ id: 'e', source: 'pnl', target: 'sell', targetHandle: 'in' }],
      'zero',
    )
    expect(compiled.ok).toBe(false)
    if (compiled.ok) return
    expect(compiled.errors.join('\n')).toContain('PnL percent cannot be 0.')
  })

  it('connects a price rise to take profit and publishes that exit', () => {
    const compiled = compileGraph(
      [
        { id: 'fall', type: 'priceChange', position: { x: 0, y: 0 }, data: { period: 1, operator: 'LESS_THAN', value: -5, interval: '1h' } },
        { id: 'sell', type: 'sell', position: { x: 240, y: 0 }, data: { sizeMode: 'quote', size: 100, repeat: true } },
        { id: 'rise', type: 'priceChange', position: { x: 0, y: 120 }, data: { period: 1, operator: 'GREATER_THAN', value: 5, interval: '1h' } },
        { id: 'tp', type: 'takeProfit', position: { x: 240, y: 120 }, data: {} },
      ],
      [
        { id: 'e1', source: 'fall', target: 'sell', targetHandle: 'in' },
        { id: 'e2', source: 'rise', target: 'tp', targetHandle: 'in' },
      ],
      'rise exit',
    )
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    expect(compiled.circuit.nOut).toBe(2)
    expect(compiled.circuit.nIn).toBe(2)
    expect(compiled.ir.protections?.[0].signal?.type).toBe('condition')
    expect(compiled.summary.join('\n')).toContain('Take profit closes the whole position when Price change(1) 1h rises 5%')
    assertCircuitMatchesBoolean(compiled.ir, compiled.circuit)
    const result = runBacktest({
      candles: [candle(0, 100), candle(1, 90), candle(2, 90), candle(3, 99), candle(4, 99), candle(5, 120)],
      ir: compiled.ir,
      initialCapital: 1000,
      feeRate: 0,
      positionSize: 1,
      exitSize: { mode: 'quote', value: 100 },
      exitRepeat: true,
    })
    expect(result.fills.map((fill) => fill.side)).toEqual(['SELL', 'BUY'])
    expect(result.trades.map((trade) => trade.side)).toEqual(['short'])
    expect(result.metrics.openPosition).toBeNull()
  })

  it('closes one short when take profit is set to one trade and leaves the newer short open', () => {
    const compiled = compileGraph(
      [
        { id: 'fall', type: 'priceChange', position: { x: 0, y: 0 }, data: { period: 1, operator: 'LESS_THAN', value: -5, interval: '1h' } },
        { id: 'sell', type: 'sell', position: { x: 240, y: 0 }, data: { sizeMode: 'quote', size: 100, repeat: true } },
        { id: 'rise', type: 'priceChange', position: { x: 0, y: 120 }, data: { period: 1, operator: 'GREATER_THAN', value: 5, interval: '1h' } },
        { id: 'tp', type: 'takeProfit', position: { x: 240, y: 120 }, data: { pnlScope: 'lot' } },
      ],
      [
        { id: 'e1', source: 'fall', target: 'sell', targetHandle: 'in' },
        { id: 'e2', source: 'rise', target: 'tp', targetHandle: 'in' },
      ],
      'one trade',
    )
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    expect(compiled.summary.join('\n')).toContain('Take profit closes one open trade when')
    const result = runBacktest({
      candles: [candle(0, 100), candle(1, 80), candle(2, 80), candle(3, 64), candle(4, 64), candle(5, 80), candle(6, 80)],
      ir: compiled.ir,
      initialCapital: 1000,
      feeRate: 0,
      positionSize: 1,
      exitSize: { mode: 'quote', value: 100 },
      exitRepeat: true,
    })
    expect(result.trades).toHaveLength(1)
    expect(result.trades[0].entryPrice).toBe(80)
    expect(result.trades[0].side).toBe('short')
    expect(result.metrics.openPositions).toHaveLength(1)
    expect(result.metrics.openPositions[0].entryPrice).toBe(64)
  })

  it('closes a long when an indicator is connected to take profit', () => {
    const compiled = compileGraph(
      [
        { id: 'fall', type: 'priceChange', position: { x: 0, y: 0 }, data: { period: 1, operator: 'LESS_THAN', value: -5, interval: '1h' } },
        { id: 'buy', type: 'buy', position: { x: 240, y: 0 }, data: { sizeMode: 'percent', size: 100, repeat: false } },
        { id: 'rise', type: 'priceChange', position: { x: 0, y: 120 }, data: { period: 1, operator: 'GREATER_THAN', value: 5, interval: '1h' } },
        { id: 'tp', type: 'takeProfit', position: { x: 240, y: 120 }, data: {} },
      ],
      [
        { id: 'e1', source: 'fall', target: 'buy', targetHandle: 'in' },
        { id: 'e2', source: 'rise', target: 'tp', targetHandle: 'in' },
      ],
      'long exit',
    )
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    assertCircuitMatchesBoolean(compiled.ir, compiled.circuit)
    const result = runBacktest({
      candles: [candle(0, 100), candle(1, 90), candle(2, 90), candle(3, 99), candle(4, 99)],
      ir: compiled.ir,
      initialCapital: 1000,
      feeRate: 0,
      positionSize: 1,
      entrySize: { mode: 'percent', value: 100 },
    })
    expect(result.fills.map((fill) => fill.side)).toEqual(['BUY', 'SELL'])
    expect(result.trades.map((trade) => trade.side)).toEqual(['long'])
    expect(result.metrics.openPosition).toBeNull()
  })

  it('asks for a threshold when a bare indicator connects to stop loss', () => {
    const compiled = compileGraph(
      [
        { id: 'fall', type: 'priceChange', position: { x: 0, y: 0 }, data: { period: 1, operator: 'LESS_THAN', value: -5, interval: '1h' } },
        { id: 'sell', type: 'sell', position: { x: 240, y: 0 }, data: { sizeMode: 'quote', size: 100, repeat: true } },
        { id: 'sma', type: 'sma', position: { x: 0, y: 120 }, data: { period: 20, operator: null, interval: '1h' } },
        { id: 'sl', type: 'stopLoss', position: { x: 240, y: 120 }, data: {} },
      ],
      [
        { id: 'e1', source: 'fall', target: 'sell', targetHandle: 'in' },
        { id: 'e2', source: 'sma', target: 'sl', targetHandle: 'in' },
      ],
      'bare sma',
    )
    expect(compiled.ok).toBe(false)
    if (compiled.ok) return
    expect(compiled.errors.some((error) => error.includes('threshold'))).toBe(true)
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

  it('buys a fixed amount and sells a fraction of the open position', () => {
    const candles = [candle(0, 10), candle(1, 10), candle(2, 10), candle(3, 20)]
    const result = runBacktest({
      candles,
      decisions: ['BUY', 'SELL', 'SELL', 'HOLD'],
      initialCapital: 1000,
      feeRate: 0,
      positionSize: 1,
      entrySize: { mode: 'quote', value: 100 },
      exitSize: { mode: 'percent', value: 50 },
    })
    expect(result.trades.map((trade) => trade.quantity)).toEqual([5, 2.5])
    expect(result.trades[0].pnl).toBeCloseTo(0)
    expect(result.trades[1].pnl).toBeCloseTo(25)
    expect(result.metrics.openPosition?.quantity).toBeCloseTo(2.5)
    expect(result.metrics.finalCapital).toBeCloseTo(1000 + 25 + 2.5 * 20 - 25, 8)
  })

  it('buys again on each signal until the repeat limit', () => {
    const candles = [candle(0, 10), candle(1, 10), candle(2, 10), candle(3, 10)]
    const result = runBacktest({
      candles,
      decisions: ['BUY', 'BUY', 'BUY', 'HOLD'],
      initialCapital: 1000,
      feeRate: 0,
      positionSize: 1,
      entrySize: { mode: 'quote', value: 100 },
      entryRepeat: true,
      entryLimit: 2,
    })
    expect(result.fills.map((fill) => fill.side)).toEqual(['BUY', 'BUY'])
    expect(result.metrics.openPosition?.quantity).toBeCloseTo(20)
    expect(result.metrics.openPosition?.entryPrice).toBeCloseTo(10)
  })

  it('sells the whole position once its average entry is up by the PnL threshold', () => {
    const ir: StrategyIR = {
      version: 1,
      name: 'position pnl',
      entry: {
        action: 'BUY',
        expr: { type: 'condition', left: { indicator: 'PRICE' }, operator: 'GREATER_THAN', right: { type: 'number', value: 90 } },
        sizeMode: 'quote',
        size: 100,
      },
      exit: { action: 'SELL', expr: { type: 'pnl', scope: 'position', percent: 5 }, sizeMode: 'percent', size: 100 },
    }
    const result = runBacktest({
      candles: [candle(0, 100), candle(1, 80, 84), candle(2, 84)],
      ir,
      initialCapital: 1000,
      feeRate: 0,
      positionSize: 1,
      entrySize: { mode: 'quote', value: 100 },
      exitSize: { mode: 'percent', value: 100 },
    })
    expect(result.fills.map((fill) => fill.side)).toEqual(['BUY', 'SELL'])
    expect(result.trades[0].pnl).toBeCloseTo(5)
    expect(result.trades[0].exitPrice).toBe(84)
    expect(result.metrics.openPosition).toBeNull()
    expect(result.metrics.finalCapital).toBeCloseTo(1005)
  })

  it('sells a long when its PnL reaches a negative percent', () => {
    const ir: StrategyIR = {
      version: 1,
      name: 'loss pnl',
      entry: {
        action: 'BUY',
        expr: { type: 'condition', left: { indicator: 'PRICE' }, operator: 'GREATER_THAN', right: { type: 'number', value: 99 } },
        sizeMode: 'quote',
        size: 100,
      },
      exit: { action: 'SELL', expr: { type: 'pnl', scope: 'position', percent: -5 }, sizeMode: 'percent', size: 100 },
    }
    const result = runBacktest({
      candles: [candle(0, 100), candle(1, 100, 95), candle(2, 95)],
      ir,
      initialCapital: 1000,
      feeRate: 0,
      positionSize: 1,
      entrySize: { mode: 'quote', value: 100 },
      exitSize: { mode: 'percent', value: 100 },
    })
    expect(result.fills.map((fill) => fill.side)).toEqual(['BUY', 'SELL'])
    expect(result.trades[0].exitPrice).toBe(95)
    expect(result.trades[0].pnl).toBeCloseTo(-5)
  })

  it('closes a long at a negative take-profit percent', () => {
    const ir: StrategyIR = {
      version: 1,
      name: 'negative take profit',
      entry: {
        action: 'BUY',
        expr: { type: 'condition', left: { indicator: 'PRICE' }, operator: 'GREATER_THAN', right: { type: 'number', value: 99 } },
        sizeMode: 'quote',
        size: 100,
      },
      exit: null,
      protections: [{ kind: 'takeProfit', scope: 'position', percent: -5 }],
    }
    const result = runBacktest({
      candles: [candle(0, 100), candle(1, 100, 95), candle(2, 95)],
      ir,
      initialCapital: 1000,
      feeRate: 0,
      positionSize: 1,
      entrySize: { mode: 'quote', value: 100 },
    })
    expect(result.fills.map((fill) => fill.side)).toEqual(['BUY', 'SELL'])
    expect(result.trades[0].pnl).toBeCloseTo(-5)
  })

  it('sells the newest lot first when that lot is up 5%', () => {
    const ir: StrategyIR = {
      version: 1,
      name: 'lot pnl',
      entry: {
        action: 'BUY',
        expr: {
          type: 'condition',
          left: { indicator: 'PRICE_CHANGE', period: 1 },
          operator: 'LESS_THAN',
          right: { type: 'number', value: -10 },
        },
        sizeMode: 'quote',
        size: 100,
        repeat: true,
      },
      exit: { action: 'SELL', expr: { type: 'pnl', scope: 'lot', percent: 5 }, sizeMode: 'percent', size: 100, repeat: true },
    }
    const candles = [
      candle(0, 100),
      candle(1, 80),
      candle(2, 80, 70),
      candle(3, 70, 73.5),
      candle(4, 73.5, 84),
      candle(5, 84),
    ]
    const result = runBacktest({
      candles,
      ir,
      initialCapital: 1000,
      feeRate: 0,
      positionSize: 1,
      entrySize: { mode: 'quote', value: 100 },
      exitSize: { mode: 'percent', value: 100 },
      entryRepeat: true,
      exitRepeat: true,
    })
    expect(result.fills.map((fill) => fill.side)).toEqual(['BUY', 'BUY', 'SELL', 'SELL'])
    expect(result.trades.map((trade) => trade.entryPrice)).toEqual([70, 80])
    expect(result.trades[0].exitPrice).toBe(73.5)
    expect(result.trades[1].exitPrice).toBe(84)
    expect(result.trades[0].pnl).toBeCloseTo(5)
    expect(result.trades[1].pnl).toBeCloseTo(5)
    expect(result.trades[0].quantity * result.trades[0].exitPrice).toBeCloseTo(105)
    expect(result.trades[1].quantity * result.trades[1].exitPrice).toBeCloseTo(105)
    expect(result.metrics.openPosition).toBeNull()
  })

  it('opens a 100 USDT short when a quote sell fires with no long', () => {
    const result = runBacktest({
      candles: [candle(0, 100), candle(1, 100), candle(2, 90)],
      decisions: ['SELL', 'HOLD', 'HOLD'],
      initialCapital: 1000,
      feeRate: 0,
      positionSize: 1,
      exitSize: { mode: 'quote', value: 100 },
    })
    expect(result.fills).toEqual([{ time: 1, side: 'SELL', price: 100 }])
    expect(result.metrics.openPosition?.side).toBe('short')
    expect(result.metrics.openPosition?.quantity).toBeCloseTo(1)
    expect(result.metrics.openPosition?.unrealizedPnl).toBeCloseTo(10)
    expect(result.metrics.finalCapital).toBeCloseTo(1010)
  })

  it('covers the newest short lot once it is 5% in profit', () => {
    const ir: StrategyIR = {
      version: 1,
      name: 'short lots',
      entry: { action: 'BUY', expr: { type: 'pnl', scope: 'lot', percent: 5 }, sizeMode: 'percent', size: 100, repeat: true },
      exit: {
        action: 'SELL',
        expr: {
          type: 'condition',
          left: { indicator: 'PRICE_CHANGE', period: 1 },
          operator: 'LESS_THAN',
          right: { type: 'number', value: -10 },
        },
        sizeMode: 'quote',
        size: 100,
        repeat: true,
      },
    }
    const result = runBacktest({
      candles: [
        candle(0, 100),
        candle(1, 80),
        candle(2, 80, 90),
        candle(3, 90, 80),
        candle(4, 80, 76),
        candle(5, 76),
        candle(6, 76),
      ],
      ir,
      initialCapital: 1000,
      feeRate: 0,
      positionSize: 1,
      entrySize: { mode: 'percent', value: 100 },
      exitSize: { mode: 'quote', value: 100 },
      entryRepeat: true,
      exitRepeat: true,
    })
    expect(result.fills.map((fill) => fill.side)).toEqual(['SELL', 'SELL', 'BUY', 'BUY'])
    expect(result.trades.map((trade) => trade.side)).toEqual(['short', 'short'])
    expect(result.trades.map((trade) => trade.entryPrice)).toEqual([80, 80])
    expect(result.trades[0].pnl).toBeCloseTo(5)
    expect(result.trades[1].pnl).toBeCloseTo(5)
    expect(result.metrics.openPosition).toBeNull()
    expect(result.metrics.finalCapital).toBeCloseTo(1010)
  })

  it('lot take profit closes every short that reached 5% on its own entry', () => {
    const ir: StrategyIR = {
      version: 1,
      name: 'short take profit',
      entry: null,
      exit: {
        action: 'SELL',
        expr: {
          type: 'condition',
          left: { indicator: 'PRICE_CHANGE', period: 1 },
          operator: 'LESS_THAN',
          right: { type: 'number', value: -10 },
        },
        sizeMode: 'quote',
        size: 100,
        repeat: true,
      },
      protections: [{ kind: 'takeProfit', scope: 'lot', percent: 5 }],
    }
    const result = runBacktest({
      candles: [
        candle(0, 100),
        candle(1, 80),
        candle(2, 80, 90),
        candle(3, 90, 80),
        candle(4, 80, 76),
        candle(5, 76),
        candle(6, 76),
      ],
      ir,
      initialCapital: 1000,
      feeRate: 0,
      positionSize: 1,
      exitSize: { mode: 'quote', value: 100 },
      exitRepeat: true,
    })
    expect(result.fills.map((fill) => fill.side)).toEqual(['SELL', 'SELL', 'BUY', 'BUY'])
    expect(result.fills.filter((fill) => fill.side === 'BUY').map((fill) => fill.time)).toEqual([5, 5])
    expect(result.trades.map((trade) => trade.side)).toEqual(['short', 'short'])
    expect(result.trades.map((trade) => trade.entryPrice)).toEqual([80, 80])
    expect(result.trades[0].pnl).toBeCloseTo(5)
    expect(result.trades[1].pnl).toBeCloseTo(5)
    expect(result.metrics.openPosition).toBeNull()
  })

  it('lot take profit closes only the short that reached 5% and leaves the newer one open', () => {
    const ir: StrategyIR = {
      version: 1,
      name: 'one short',
      entry: null,
      exit: {
        action: 'SELL',
        expr: {
          type: 'condition',
          left: { indicator: 'PRICE' },
          operator: 'GREATER_THAN',
          right: { type: 'number', value: 0 },
        },
        sizeMode: 'quote',
        size: 100,
        repeat: true,
      },
      protections: [{ kind: 'takeProfit', scope: 'lot', percent: 5 }],
    }
    const candles = [candle(0, 110), candle(1, 100), candle(2, 96), candle(3, 95), candle(4, 95)]
    const run = startRuleRun({
      candles,
      ir,
      initialCapital: 1000,
      feeRate: 0,
      positionSize: 1,
      exitSize: { mode: 'quote', value: 100 },
      exitRepeat: true,
    })
    run.apply(0, 'SELL', false)
    run.apply(1, 'SELL', false)
    run.apply(2, 'HOLD', false)
    run.apply(3, 'HOLD', false)
    const result = run.finish()
    expect(result.trades).toHaveLength(1)
    expect(result.trades[0].side).toBe('short')
    expect(result.trades[0].entryPrice).toBeCloseTo(100)
    expect(result.trades[0].exitPrice).toBeCloseTo(95)
    expect(result.trades[0].pnl).toBeCloseTo(5)
    expect(result.fills.filter((fill) => fill.side === 'BUY')).toEqual([{ time: 4, side: 'BUY', price: 95 }])
    expect(result.metrics.openPosition?.side).toBe('short')
    expect(result.metrics.openPosition?.entryPrice).toBeCloseTo(96)
    expect(result.metrics.openPosition?.quantity).toBeCloseTo(100 / 96)
    expect(result.metrics.openPositions).toHaveLength(1)
    expect(result.metrics.openPositions[0].entryPrice).toBeCloseTo(96)
    expect(result.metrics.openPositions[0].unrealizedPnl).toBeCloseTo(100 / 96)
  })

  it('stop loss covers a short with a buy when price rises 5%', () => {
    const ir: StrategyIR = {
      version: 1,
      name: 'short stop',
      entry: null,
      exit: {
        action: 'SELL',
        expr: {
          type: 'condition',
          left: { indicator: 'PRICE_CHANGE', period: 1 },
          operator: 'LESS_THAN',
          right: { type: 'number', value: -10 },
        },
        sizeMode: 'quote',
        size: 100,
        repeat: true,
      },
      protections: [{ kind: 'stopLoss', scope: 'lot', percent: 5 }],
    }
    const result = runBacktest({
      candles: [candle(0, 100), candle(1, 80), candle(2, 80, 84), candle(3, 84)],
      ir,
      initialCapital: 1000,
      feeRate: 0,
      positionSize: 1,
      exitSize: { mode: 'quote', value: 100 },
      exitRepeat: true,
    })
    expect(result.fills).toEqual([
      { time: 2, side: 'SELL', price: 80 },
      { time: 3, side: 'BUY', price: 84 },
    ])
    expect(result.trades[0].side).toBe('short')
    expect(result.trades[0].pnl).toBeCloseTo(-5)
    expect(result.metrics.openPosition).toBeNull()
  })

  it('position take profit closes every open short in one buy', () => {
    const ir: StrategyIR = {
      version: 1,
      name: 'basket',
      entry: null,
      exit: {
        action: 'SELL',
        expr: {
          type: 'condition',
          left: { indicator: 'PRICE' },
          operator: 'GREATER_THAN',
          right: { type: 'number', value: 0 },
        },
        sizeMode: 'quote',
        size: 100,
        repeat: true,
      },
      protections: [{ kind: 'takeProfit', scope: 'position', percent: 5 }],
    }
    const candles = [candle(0, 100), candle(1, 100), candle(2, 100, 95), candle(3, 95)]
    const run = startRuleRun({
      candles,
      ir,
      initialCapital: 1000,
      feeRate: 0,
      positionSize: 1,
      exitSize: { mode: 'quote', value: 100 },
      exitRepeat: true,
    })
    run.apply(0, 'SELL', false)
    run.apply(1, 'SELL', false)
    run.apply(2, 'HOLD', false)
    const result = run.finish()
    expect(result.fills.map((fill) => fill.side)).toEqual(['SELL', 'SELL', 'BUY'])
    expect(result.trades).toHaveLength(1)
    expect(result.trades[0].side).toBe('short')
    expect(result.trades[0].quantity).toBeCloseTo(2)
    expect(result.trades[0].entryPrice).toBeCloseTo(100)
    expect(result.trades[0].pnl).toBeCloseTo(10)
    expect(result.metrics.openPosition).toBeNull()
  })

  it('lot take profit sells only the long that reached 5% and leaves the newer long open', () => {
    const ir: StrategyIR = {
      version: 1,
      name: 'long lots',
      entry: {
        action: 'BUY',
        expr: {
          type: 'condition',
          left: { indicator: 'PRICE' },
          operator: 'GREATER_THAN',
          right: { type: 'number', value: 0 },
        },
        sizeMode: 'quote',
        size: 100,
        repeat: true,
      },
      exit: null,
      protections: [{ kind: 'takeProfit', scope: 'lot', percent: 5 }],
    }
    const candles = [candle(0, 100), candle(1, 100), candle(2, 102), candle(3, 105), candle(4, 105)]
    const run = startRuleRun({
      candles,
      ir,
      initialCapital: 1000,
      feeRate: 0,
      positionSize: 1,
      entrySize: { mode: 'quote', value: 100 },
      entryRepeat: true,
    })
    run.apply(0, 'BUY', false)
    run.apply(1, 'BUY', false)
    run.apply(2, 'HOLD', false)
    run.apply(3, 'HOLD', false)
    const result = run.finish()
    expect(result.fills.map((fill) => fill.side)).toEqual(['BUY', 'BUY', 'SELL'])
    expect(result.trades).toHaveLength(1)
    expect(result.trades[0].side).toBe('long')
    expect(result.trades[0].entryPrice).toBeCloseTo(100)
    expect(result.trades[0].pnl).toBeCloseTo(5)
    expect(result.metrics.openPosition?.side).toBe('long')
    expect(result.metrics.openPosition?.entryPrice).toBeCloseTo(102)
    expect(result.metrics.openPosition?.quantity).toBeCloseTo(100 / 102)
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

  it('compiles a lot PnL sell as its own circuit input', () => {
    const compiled = compileGraph(
      [
        { id: 'drop', type: 'priceChange', position: { x: 0, y: 0 }, data: { period: 1, operator: 'LESS_THAN', value: -5, interval: '15m' } },
        { id: 'buy', type: 'buy', position: { x: 220, y: 0 }, data: { sizeMode: 'quote', size: 100, repeat: true } },
        { id: 'pnl', type: 'pnl', position: { x: 0, y: 120 }, data: { pnlScope: 'lot', value: 5 } },
        { id: 'sell', type: 'sell', position: { x: 220, y: 120 }, data: { sizeMode: 'percent', size: 100, repeat: true } },
      ],
      [
        { id: 'e1', source: 'drop', target: 'buy', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e2', source: 'pnl', target: 'sell', sourceHandle: 'out', targetHandle: 'in' },
      ],
      'scale out',
    )
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    expect(compiled.circuit.nIn).toBe(2)
    expect(compiled.summary[1]).toContain('lot PnL +5%')
    expect(compiled.ir.entry?.repeat).toBe(true)
    expect(compiled.ir.entry?.sizeMode).toBe('quote')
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
