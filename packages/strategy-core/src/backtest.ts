import { circuitDecision } from './compiler'
import { compileCircuit } from './compiler'
import { leafBitsAt, seriesCacheForIr } from './expr'
import type { BacktestSimulation, Candle, CandleBook, ClosedTrade, Decision, EquityPoint, FillMarker, StrategyIR } from './types'

export function decideLocal(candles: Candle[], ir: StrategyIR, book?: CandleBook): Decision[] {
  const circuit = compileCircuit(ir)
  const cache = seriesCacheForIr(ir, candles, book)
  return candles.map((_, index) => {
    const bits = leafBitsAt(circuit.leaves, index, cache)
    if (!bits) return 'HOLD'
    return circuitDecision(circuit, bits)
  })
}

export function inputBits(candles: Candle[], ir: StrategyIR, book?: CandleBook): { index: number; bits: boolean[] }[] {
  const circuit = compileCircuit(ir)
  const cache = seriesCacheForIr(ir, candles, book)
  const rows: { index: number; bits: boolean[] }[] = []
  candles.forEach((_, index) => {
    const bits = leafBitsAt(circuit.leaves, index, cache)
    if (bits) rows.push({ index, bits })
  })
  return rows
}

export function runBacktest(input: {
  candles: Candle[]
  decisions: Decision[]
  initialCapital: number
  feeRate: number
  positionSize: number
}): BacktestSimulation {
  const { candles, decisions, initialCapital, feeRate, positionSize } = input
  if (candles.length < 2) throw new Error('A backtest needs at least two candles')
  if (decisions.length !== candles.length) throw new Error('Decisions and candles are different lengths')
  if (!(initialCapital > 0)) throw new Error('Initial capital must be positive')
  if (!(feeRate >= 0 && feeRate < 1)) throw new Error('Fee rate must be between 0 and 1')
  if (!(positionSize > 0 && positionSize <= 1)) throw new Error('Position size must be between 0 and 100%')

  let cash = initialCapital
  let position: {
    entryTime: number
    entryPrice: number
    quantity: number
    entryFee: number
    quoteSpent: number
  } | null = null
  const trades: ClosedTrade[] = []
  const fills: FillMarker[] = []
  const equity: EquityPoint[] = [{ time: candles[0].time, value: initialCapital }]

  const mark = (price: number) => cash + (position ? position.quantity * price : 0)

  for (let i = 0; i < candles.length - 1; i++) {
    const signal = decisions[i]
    const fill = candles[i + 1]
    if (signal === 'BUY' && !position && fill.open > 0) {
      const budget = cash * positionSize
      const fee = budget * feeRate
      const net = budget - fee
      if (net > 0) {
        cash -= budget
        position = {
          entryTime: fill.time,
          entryPrice: fill.open,
          quantity: net / fill.open,
          entryFee: fee,
          quoteSpent: budget,
        }
        fills.push({ time: fill.time, side: 'BUY', price: fill.open })
      }
    } else if (signal === 'SELL' && position && fill.open > 0) {
      const gross = position.quantity * fill.open
      const fee = gross * feeRate
      const net = gross - fee
      cash += net
      const pnl = net - position.quoteSpent
      trades.push({
        entryTime: position.entryTime,
        entryPrice: position.entryPrice,
        exitTime: fill.time,
        exitPrice: fill.open,
        quantity: position.quantity,
        entryFee: position.entryFee,
        exitFee: fee,
        pnl,
        pnlPct: position.quoteSpent === 0 ? 0 : (pnl / position.quoteSpent) * 100,
      })
      fills.push({ time: fill.time, side: 'SELL', price: fill.open })
      position = null
    }
    equity.push({ time: fill.time, value: mark(fill.close) })
  }

  const finalCapital = equity[equity.length - 1]?.value ?? initialCapital
  const last = candles[candles.length - 1]
  const wins = trades.filter((trade) => trade.pnl > 0)
  const losses = trades.filter((trade) => trade.pnl < 0)
  const grossWin = wins.reduce((sum, trade) => sum + trade.pnl, 0)
  const grossLoss = losses.reduce((sum, trade) => sum + Math.abs(trade.pnl), 0)
  const totalFees = trades.reduce((sum, trade) => sum + trade.entryFee + trade.exitFee, 0) + (position?.entryFee ?? 0)

  return {
    metrics: {
      initialCapital,
      finalCapital,
      netProfit: finalCapital - initialCapital,
      totalReturnPct: ((finalCapital - initialCapital) / initialCapital) * 100,
      maxDrawdownPct: maxDrawdown(equity) * 100,
      totalTrades: trades.length,
      winningTrades: wins.length,
      losingTrades: losses.length,
      winRatePct: trades.length === 0 ? 0 : (wins.length / trades.length) * 100,
      profitFactor: grossLoss === 0 ? null : grossWin / grossLoss,
      totalFees,
      openPosition: position
        ? {
            entryTime: position.entryTime,
            entryPrice: position.entryPrice,
            quantity: position.quantity,
            markPrice: last.close,
            unrealizedPnl: position.quantity * last.close - position.quoteSpent,
          }
        : null,
    },
    trades,
    equity,
    fills,
  }
}

export function maxDrawdown(equity: EquityPoint[]): number {
  let peak = 0
  let max = 0
  for (const point of equity) {
    if (point.value > peak) peak = point.value
    if (peak > 0) {
      const drawdown = (peak - point.value) / peak
      if (drawdown > max) max = drawdown
    }
  }
  return max
}
