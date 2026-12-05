import { circuitDecision, compileCircuit } from './compiler'
import { collectLeaves, leafBitsAt, leafKey, seriesCacheForIr } from './expr'
import type { BacktestSimulation, Candle, CandleBook, ClosedTrade, Decision, EquityPoint, FillMarker, FillSize, Leaf, StrategyIR } from './types'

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
  decisions?: Decision[]
  ir?: StrategyIR
  book?: CandleBook
  initialCapital: number
  feeRate: number
  positionSize: number
  entrySize?: FillSize
  exitSize?: FillSize
  entryRepeat?: boolean
  exitRepeat?: boolean
  entryLimit?: number
  exitLimit?: number
}): BacktestSimulation {
  const { candles, decisions, initialCapital, feeRate, positionSize, entrySize, exitSize, entryRepeat = false, exitRepeat = true, entryLimit, exitLimit } = input
  if (candles.length < 2) throw new Error('A backtest needs at least two candles')
  if (!input.ir && (!decisions || decisions.length !== candles.length)) throw new Error('Decisions and candles are different lengths')
  if (!(initialCapital > 0)) throw new Error('Initial capital must be positive')
  if (!(feeRate >= 0 && feeRate < 1)) throw new Error('Fee rate must be between 0 and 1')
  if (!(positionSize > 0 && positionSize <= 1)) throw new Error('Position size must be between 0 and 100%')
  if (input.ir) return runFromRules(input)
  if (!decisions) throw new Error('Decisions and candles are different lengths')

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
  let buyFills = 0
  let sellFills = 0
  let soldThisPosition = false

  const mark = (price: number) => cash + (position ? position.quantity * price : 0)
  const underLimit = (count: number, limit?: number) => limit == null || count < limit

  for (let i = 0; i < candles.length - 1; i++) {
    const signal = decisions[i]
    const fill = candles[i + 1]
    if (signal === 'BUY' && fill.open > 0 && underLimit(buyFills, entryLimit) && (entryRepeat || !position)) {
      const budget = Math.min(cash, buyBudget(cash, positionSize, entrySize))
      const fee = budget * feeRate
      const net = budget - fee
      if (net > 0) {
        cash -= budget
        const added = net / fill.open
        if (position) {
          const nextQuantity: number = position.quantity + added
          position = {
            entryTime: position.entryTime,
            entryPrice: (position.entryPrice * position.quantity + fill.open * added) / nextQuantity,
            quantity: nextQuantity,
            entryFee: position.entryFee + fee,
            quoteSpent: position.quoteSpent + budget,
          }
        } else {
          soldThisPosition = false
          position = {
            entryTime: fill.time,
            entryPrice: fill.open,
            quantity: added,
            entryFee: fee,
            quoteSpent: budget,
          }
        }
        buyFills += 1
        fills.push({ time: fill.time, side: 'BUY', price: fill.open })
      }
    } else if (signal === 'SELL' && position && fill.open > 0 && underLimit(sellFills, exitLimit) && (exitRepeat || !soldThisPosition)) {
      const sold = sellQuantity(position.quantity, fill.open, exitSize)
      if (sold > 0) {
        const fraction = sold / position.quantity
        const spent: number = position.quoteSpent * fraction
        const soldEntryFee: number = position.entryFee * fraction
        const gross = sold * fill.open
        const fee = gross * feeRate
        const net = gross - fee
        cash += net
        const profit = net - spent
        trades.push({
          entryTime: position.entryTime,
          entryPrice: position.entryPrice,
          exitTime: fill.time,
          exitPrice: fill.open,
          quantity: sold,
          entryFee: soldEntryFee,
          exitFee: fee,
          pnl: profit,
          pnlPct: spent === 0 ? 0 : (profit / spent) * 100,
        })
        fills.push({ time: fill.time, side: 'SELL', price: fill.open })
        sellFills += 1
        soldThisPosition = true
        const leftQuantity: number = position.quantity - sold
        if (leftQuantity <= position.quantity * 1e-8) {
          position = null
        } else {
          position = {
            entryTime: position.entryTime,
            entryPrice: position.entryPrice,
            quantity: leftQuantity,
            quoteSpent: position.quoteSpent - spent,
            entryFee: position.entryFee - soldEntryFee,
          }
        }
      }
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

export function fillSizeFrom(order: { sizeMode?: FillSize['mode']; size?: number } | null | undefined): FillSize | undefined {
  if (!order?.sizeMode || order.size == null || !Number.isFinite(order.size)) return undefined
  return { mode: order.sizeMode, value: order.size }
}

function buyBudget(cash: number, positionSize: number, entry?: FillSize): number {
  if (!entry) return cash * positionSize
  if (entry.mode === 'quote') return entry.value
  return cash * (entry.value / 100)
}

function sellQuantity(quantity: number, price: number, exit?: FillSize): number {
  if (!(quantity > 0) || !(price > 0)) return 0
  if (!exit || (exit.mode === 'percent' && exit.value >= 100)) return quantity
  if (exit.mode === 'quote') return Math.min(quantity, exit.value / price)
  if (!(exit.value > 0)) return 0
  return Math.min(quantity, quantity * (exit.value / 100))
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

interface Lot {
  entryTime: number
  entryPrice: number
  quantity: number
  entryFee: number
  quoteSpent: number
}

export function usesPnl(ir: StrategyIR): boolean {
  return collectLeaves(ir).some((leaf) => leaf.type === 'pnl')
}

export function startRuleRun(input: {
  candles: Candle[]
  ir: StrategyIR
  book?: CandleBook
  initialCapital: number
  feeRate: number
  positionSize: number
  entrySize?: FillSize
  exitSize?: FillSize
  entryRepeat?: boolean
  exitRepeat?: boolean
  entryLimit?: number
  exitLimit?: number
}) {
  const circuit = compileCircuit(input.ir)
  const cache = seriesCacheForIr(input.ir, input.candles, input.book)
  const entryRepeat = input.entryRepeat === true
  const exitRepeat = input.exitRepeat !== false
  let cash = input.initialCapital
  const lots: Lot[] = []
  const trades: ClosedTrade[] = []
  const fills: FillMarker[] = []
  const equity: EquityPoint[] = [{ time: input.candles[0].time, value: input.initialCapital }]
  let buyFills = 0
  let sellFills = 0
  let soldThisPosition = false
  const underLimit = (count: number, limit?: number) => limit == null || count < limit

  return {
    circuit,
    bitsAt(index: number) {
      const mark = input.candles[index].close
      const pnl = new Map<string, boolean>()
      let lotSell = false
      for (const leaf of circuit.leaves) {
        if (leaf.type !== 'pnl') continue
        const on = pnlOn(leaf, mark, lots)
        pnl.set(leafKey(leaf), on)
        if (on && leaf.scope === 'lot') lotSell = true
      }
      return { bits: leafBitsAt(circuit.leaves, index, cache, pnl), lotSell }
    },
    apply(index: number, signal: Decision, lotSell: boolean) {
      const fill = input.candles[index + 1]
      const position = positionOf(lots)
      if (signal === 'BUY' && fill && fill.open > 0 && underLimit(buyFills, input.entryLimit) && (entryRepeat || !position)) {
        const budget = Math.min(cash, buyBudget(cash, input.positionSize, input.entrySize))
        const fee = budget * input.feeRate
        const net = budget - fee
        if (net > 0) {
          cash -= budget
          if (!position) soldThisPosition = false
          lots.push({
            entryTime: fill.time,
            entryPrice: fill.open,
            quantity: net / fill.open,
            entryFee: fee,
            quoteSpent: budget,
          })
          buyFills += 1
          fills.push({ time: fill.time, side: 'BUY', price: fill.open })
        }
      } else if (signal === 'SELL' && position && fill && fill.open > 0 && underLimit(sellFills, input.exitLimit) && (exitRepeat || !soldThisPosition)) {
        const soldQty = lotSell ? lots[lots.length - 1].quantity : sellQuantity(position.quantity, fill.open, input.exitSize)
        const taken = consumeLots(lots, soldQty)
        if (taken) {
          const gross = taken.quantity * fill.open
          const fee = gross * input.feeRate
          const net = gross - fee
          cash += net
          const profit = net - taken.cost
          trades.push({
            entryTime: taken.entryTime,
            entryPrice: taken.entryPrice,
            exitTime: fill.time,
            exitPrice: fill.open,
            quantity: taken.quantity,
            entryFee: taken.entryFee,
            exitFee: fee,
            pnl: profit,
            pnlPct: taken.cost === 0 ? 0 : (profit / taken.cost) * 100,
          })
          fills.push({ time: fill.time, side: 'SELL', price: fill.open })
          sellFills += 1
          soldThisPosition = true
        }
      }
      const marked = positionOf(lots)
      if (fill) equity.push({ time: fill.time, value: cash + (marked ? marked.quantity * fill.close : 0) })
    },
    finish(): BacktestSimulation {
      const last = input.candles[input.candles.length - 1]
      const position = positionOf(lots)
      const wins = trades.filter((trade) => trade.pnl > 0)
      const losses = trades.filter((trade) => trade.pnl < 0)
      const grossWin = wins.reduce((sum, trade) => sum + trade.pnl, 0)
      const grossLoss = losses.reduce((sum, trade) => sum + Math.abs(trade.pnl), 0)
      const totalFees = trades.reduce((sum, trade) => sum + trade.entryFee + trade.exitFee, 0) + (position?.entryFee ?? 0)
      const finalCapital = equity[equity.length - 1]?.value ?? input.initialCapital
      return {
        metrics: {
          initialCapital: input.initialCapital,
          finalCapital,
          netProfit: finalCapital - input.initialCapital,
          totalReturnPct: ((finalCapital - input.initialCapital) / input.initialCapital) * 100,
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
    },
  }
}

function runFromRules(input: {
  candles: Candle[]
  ir?: StrategyIR
  book?: CandleBook
  initialCapital: number
  feeRate: number
  positionSize: number
  entrySize?: FillSize
  exitSize?: FillSize
  entryRepeat?: boolean
  exitRepeat?: boolean
  entryLimit?: number
  exitLimit?: number
}): BacktestSimulation {
  if (!input.ir) throw new Error('Strategy has no BUY or SELL rule')
  const run = startRuleRun({ ...input, ir: input.ir })
  for (let index = 0; index < input.candles.length - 1; index++) {
    const preview = run.bitsAt(index)
    run.apply(index, preview.bits ? circuitDecision(run.circuit, preview.bits) : 'HOLD', preview.lotSell)
  }
  return run.finish()
}

function positionOf(lots: Lot[]) {
  if (lots.length === 0) return null
  const quantity = lots.reduce((sum, lot) => sum + lot.quantity, 0)
  if (!(quantity > 0)) return null
  return {
    entryTime: lots[0].entryTime,
    entryPrice: lots.reduce((sum, lot) => sum + lot.entryPrice * lot.quantity, 0) / quantity,
    quantity,
    entryFee: lots.reduce((sum, lot) => sum + lot.entryFee, 0),
    quoteSpent: lots.reduce((sum, lot) => sum + lot.quoteSpent, 0),
  }
}

function pnlOn(leaf: Leaf, mark: number, lots: Lot[]): boolean {
  if (leaf.type !== 'pnl' || lots.length === 0 || !(mark > 0)) return false
  if (leaf.scope === 'lot') return ((mark - lots[lots.length - 1].entryPrice) / lots[lots.length - 1].entryPrice) * 100 >= leaf.percent
  const position = positionOf(lots)
  return position != null && ((mark - position.entryPrice) / position.entryPrice) * 100 >= leaf.percent
}

function consumeLots(lots: Lot[], quantity: number) {
  let left = quantity
  let cost = 0
  let entryFee = 0
  let weighted = 0
  let taken = 0
  let entryTime = lots[lots.length - 1]?.entryTime ?? 0
  while (left > 1e-12 && lots.length > 0) {
    const lot = lots[lots.length - 1]
    const part = Math.min(lot.quantity, left)
    const fraction = part / lot.quantity
    const spent = lot.quoteSpent * fraction
    const fee = lot.entryFee * fraction
    cost += spent
    entryFee += fee
    weighted += lot.entryPrice * part
    taken += part
    entryTime = lot.entryTime
    left -= part
    if (part >= lot.quantity * (1 - 1e-8)) lots.pop()
    else {
      lot.quantity -= part
      lot.quoteSpent -= spent
      lot.entryFee -= fee
    }
  }
  if (!(taken > 0)) return null
  return { cost, entryFee, entryPrice: weighted / taken, entryTime, quantity: taken }
}
