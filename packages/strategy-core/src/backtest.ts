import { circuitDecision, compileCircuit } from './compiler'
import { collectLeaves, evalExpr, leafBitsAt, leafKey, seriesCacheForIr } from './expr'
import type { BacktestSimulation, Candle, CandleBook, ClosedTrade, Decision, EquityPoint, FillMarker, FillSize, Leaf, OpenPosition, StrategyIR } from './types'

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
  let coveredShort = false
  let short: {
    entryTime: number
    entryPrice: number
    quantity: number
    entryFee: number
    quoteSpent: number
  } | null = null

  const mark = (price: number) => cash + (position ? position.quantity * price : 0) + (short ? shortValue(short, price) : 0)
  const underLimit = (count: number, limit?: number) => limit == null || count < limit

  for (let i = 0; i < candles.length - 1; i++) {
    const signal = decisions[i]
    const fill = candles[i + 1]
    if (signal === 'BUY' && fill.open > 0 && underLimit(buyFills, entryLimit) && short && entrySize?.mode === 'percent' && (entryRepeat || !coveredShort)) {
      const covered = sellQuantity(short.quantity, fill.open, entrySize)
      if (covered > 0) {
        const fraction = covered / short.quantity
        const spent: number = short.quoteSpent * fraction
        const soldEntryFee: number = short.entryFee * fraction
        const exitFee = covered * fill.open * feeRate
        const cashBack = spent - soldEntryFee + (short.entryPrice - fill.open) * covered - exitFee
        cash += cashBack
        const profit = cashBack - spent
        trades.push({
          entryTime: short.entryTime,
          entryPrice: short.entryPrice,
          exitTime: fill.time,
          exitPrice: fill.open,
          quantity: covered,
          entryFee: soldEntryFee,
          exitFee,
          pnl: profit,
          pnlPct: spent === 0 ? 0 : (profit / spent) * 100,
          side: 'short',
        })
        fills.push({ time: fill.time, side: 'BUY', price: fill.open })
        buyFills += 1
        coveredShort = true
        const leftQuantity: number = short.quantity - covered
        if (leftQuantity <= short.quantity * 1e-8) {
          short = null
          coveredShort = false
        } else {
          short = {
            entryTime: short.entryTime,
            entryPrice: short.entryPrice,
            quantity: leftQuantity,
            quoteSpent: short.quoteSpent - spent,
            entryFee: short.entryFee - soldEntryFee,
          }
        }
      }
    } else if (signal === 'BUY' && fill.open > 0 && underLimit(buyFills, entryLimit) && (entryRepeat || !position)) {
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
    } else if (signal === 'SELL' && fill.open > 0 && underLimit(sellFills, exitLimit) && exitSize?.mode === 'quote' && (exitRepeat || !short)) {
      const budget = Math.min(cash, buyBudget(cash, positionSize, exitSize))
      const fee = budget * feeRate
      const net = budget - fee
      if (net > 0) {
        cash -= budget
        const added = net / fill.open
        if (!short) coveredShort = false
        if (short) {
          const nextQuantity: number = short.quantity + added
          short = {
            entryTime: short.entryTime,
            entryPrice: (short.entryPrice * short.quantity + fill.open * added) / nextQuantity,
            quantity: nextQuantity,
            entryFee: short.entryFee + fee,
            quoteSpent: short.quoteSpent + budget,
          }
        } else {
          short = { entryTime: fill.time, entryPrice: fill.open, quantity: added, entryFee: fee, quoteSpent: budget }
        }
        sellFills += 1
        fills.push({ time: fill.time, side: 'SELL', price: fill.open })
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
          side: 'long',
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
  const totalFees = trades.reduce((sum, trade) => sum + trade.entryFee + trade.exitFee, 0) + (position?.entryFee ?? 0) + (short?.entryFee ?? 0)
  const openPositions = [
    position ? describeOpen({ ...position, side: 'long' }, last.close) : null,
    short ? describeOpen({ ...short, side: 'short' }, last.close) : null,
  ].filter((item): item is OpenPosition => item != null)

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
      openPosition: openPositions[0] ?? null,
      openPositions,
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
  side: 'long' | 'short'
  entryTime: number
  entryPrice: number
  quantity: number
  entryFee: number
  quoteSpent: number
}

export function usesPnl(ir: StrategyIR): boolean {
  return collectLeaves(ir).some((leaf) => leaf.type === 'pnl')
}

export function usesSequential(ir: StrategyIR): boolean {
  return usesPnl(ir) || (ir.protections?.length ?? 0) > 0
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
  let coveredShort = false
  const underLimit = (count: number, limit?: number) => limit == null || count < limit

  function valuesAt(index: number): Map<string, boolean> | null {
    const mark = input.candles[index].close
    const pnl = new Map<string, boolean>()
    for (const leaf of circuit.leaves) {
      if (leaf.type !== 'pnl') continue
      pnl.set(leafKey(leaf), pnlOn(leaf, mark, lots))
    }
    const bits = leafBitsAt(circuit.leaves, index, cache, pnl)
    if (!bits) return null
    return new Map(circuit.leaves.map((leaf, bit) => [leafKey(leaf), bits[bit]]))
  }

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
      if (fill && fill.open > 0) applyProtections(input.candles[index].close, fill)
      const newest = lots[lots.length - 1]
      const longs = lots.filter((lot) => lot.side === 'long')
      const shorts = lots.filter((lot) => lot.side === 'short')
      const longBook = positionOf(longs)
      const shortBook = positionOf(shorts)
      const handled = Boolean(fill && fill.open > 0 && closeFromSignal(index, signal, fill))
      if (!handled && signal === 'BUY' && fill && fill.open > 0 && underLimit(buyFills, input.entryLimit)) {
        const coverLot = Boolean(lotSell && newest?.side === 'short')
        const coverBook = !coverLot && shorts.length > 0 && input.entrySize?.mode !== 'quote'
        if ((coverLot || coverBook) && shortBook && (entryRepeat || !coveredShort)) {
          const quantity = coverLot ? newest.quantity : sellQuantity(shortBook.quantity, fill.open, input.entrySize)
          const taken = consumeSide(lots, 'short', quantity)
          if (taken) {
            const exitFee = taken.quantity * fill.open * input.feeRate
            const cashBack = taken.cost - taken.entryFee + (taken.entryPrice - fill.open) * taken.quantity - exitFee
            cash += cashBack
            const profit = cashBack - taken.cost
            trades.push({
              entryTime: taken.entryTime,
              entryPrice: taken.entryPrice,
              exitTime: fill.time,
              exitPrice: fill.open,
              quantity: taken.quantity,
              entryFee: taken.entryFee,
              exitFee,
              pnl: profit,
              pnlPct: taken.cost === 0 ? 0 : (profit / taken.cost) * 100,
              side: 'short',
            })
            fills.push({ time: fill.time, side: 'BUY', price: fill.open })
            buyFills += 1
            coveredShort = lots.some((lot) => lot.side === 'short')
          }
        } else if (input.entrySize && (entryRepeat || longs.length === 0)) {
          const budget = Math.min(cash, buyBudget(cash, input.positionSize, input.entrySize))
          const fee = budget * input.feeRate
          const net = budget - fee
          if (net > 0) {
            cash -= budget
            if (longs.length === 0) soldThisPosition = false
            lots.push({
              side: 'long',
              entryTime: fill.time,
              entryPrice: fill.open,
              quantity: net / fill.open,
              entryFee: fee,
              quoteSpent: budget,
            })
            buyFills += 1
            fills.push({ time: fill.time, side: 'BUY', price: fill.open })
          }
        }
      } else if (!handled && signal === 'SELL' && fill && fill.open > 0 && underLimit(sellFills, input.exitLimit)) {
        const closeLot = Boolean(lotSell && newest?.side === 'long')
        if (closeLot && longBook && (exitRepeat || !soldThisPosition)) {
          const taken = consumeSide(lots, 'long', newest.quantity)
          if (taken) settleLong(taken, fill)
        } else if (input.exitSize?.mode === 'quote' && (exitRepeat || shorts.length === 0)) {
          const budget = Math.min(cash, buyBudget(cash, input.positionSize, input.exitSize))
          const fee = budget * input.feeRate
          const net = budget - fee
          if (net > 0) {
            cash -= budget
            if (shorts.length === 0) coveredShort = false
            lots.push({
              side: 'short',
              entryTime: fill.time,
              entryPrice: fill.open,
              quantity: net / fill.open,
              entryFee: fee,
              quoteSpent: budget,
            })
            sellFills += 1
            fills.push({ time: fill.time, side: 'SELL', price: fill.open })
          }
        } else if (longBook && (exitRepeat || !soldThisPosition)) {
          const taken = consumeSide(lots, 'long', sellQuantity(longBook.quantity, fill.open, input.exitSize))
          if (taken) settleLong(taken, fill)
        }
      }
      if (fill) equity.push({ time: fill.time, value: markedEquity(cash, lots, fill.close) })

      function closeFromSignal(bar: number, decision: Decision, filled: Candle): boolean {
        if (decision !== 'BUY' && decision !== 'SELL') return false
        const values = valuesAt(bar)
        if (!values) return false
        const rules = (input.ir.protections ?? []).filter((rule) => rule.signal && evalExpr(rule.signal, values))
        if (rules.length === 0) return false
        const side = input.ir.exit?.sizeMode === 'quote' ? 'short' : 'long'
        if (side === 'short' && decision !== 'BUY') return false
        if (side === 'long' && decision !== 'SELL') return false
        const native = side === 'short' ? input.ir.entry?.expr : input.ir.exit?.expr
        if (native && evalExpr(native, values)) return false
        const scope = rules.every((rule) => rule.scope === 'lot') ? 'lot' : 'position'
        const book = lots.filter((lot) => lot.side === side)
        if (book.length === 0) return true
        if (scope === 'lot') {
          const oldest = lots.find((lot) => lot.side === side)
          const taken = oldest ? takeLot(lots, oldest) : null
          if (!taken) return true
          if (side === 'short') settleShort(taken, filled)
          else settleLong(taken, filled)
          return true
        }
        const position = positionOf(book)
        if (!position) return true
        const taken = consumeSide(lots, side, position.quantity)
        if (!taken) return true
        if (side === 'short') settleShort(taken, filled)
        else settleLong(taken, filled)
        return true
      }

      function applyProtections(mark: number, filled: Candle) {
        const rules = input.ir.protections ?? []
        if (rules.length === 0 || !(mark > 0)) return
        for (const lot of [...lots]) {
          const pct = profitPct(lot, mark)
          const hit = rules.find((rule) => !rule.signal && rule.scope === 'lot' && rule.percent != null && pnlReached(pct, rule.kind, rule.percent))
          if (!hit) continue
          const taken = takeLot(lots, lot)
          if (!taken) continue
          if (lot.side === 'long') settleLong(taken, filled)
          else settleShort(taken, filled)
        }
        for (const rule of rules) {
          if (rule.signal || rule.scope !== 'position' || rule.percent == null) continue
          for (const side of ['short', 'long'] as const) {
            const book = lots.filter((lot) => lot.side === side)
            const pct = bookProfitPct(book, mark)
            if (pct == null || !pnlReached(pct, rule.kind, rule.percent)) continue
            const position = positionOf(book)
            if (!position) continue
            const taken = consumeSide(lots, side, position.quantity)
            if (!taken) continue
            if (side === 'long') settleLong(taken, filled)
            else settleShort(taken, filled)
          }
        }
      }

      function settleShort(taken: NonNullable<ReturnType<typeof consumeSide>>, filled: Candle) {
        const exitFee = taken.quantity * filled.open * input.feeRate
        const cashBack = taken.cost - taken.entryFee + (taken.entryPrice - filled.open) * taken.quantity - exitFee
        cash += cashBack
        trades.push({
          entryTime: taken.entryTime,
          entryPrice: taken.entryPrice,
          exitTime: filled.time,
          exitPrice: filled.open,
          quantity: taken.quantity,
          entryFee: taken.entryFee,
          exitFee,
          pnl: cashBack - taken.cost,
          pnlPct: taken.cost === 0 ? 0 : ((cashBack - taken.cost) / taken.cost) * 100,
          side: 'short',
        })
        fills.push({ time: filled.time, side: 'BUY', price: filled.open })
        coveredShort = lots.some((lot) => lot.side === 'short')
      }

      function settleLong(taken: NonNullable<ReturnType<typeof consumeSide>>, filled: Candle) {
        const gross = taken.quantity * filled.open
        const exitFee = gross * input.feeRate
        const net = gross - exitFee
        cash += net
        const profit = net - taken.cost
        trades.push({
          entryTime: taken.entryTime,
          entryPrice: taken.entryPrice,
          exitTime: filled.time,
          exitPrice: filled.open,
          quantity: taken.quantity,
          entryFee: taken.entryFee,
          exitFee,
          pnl: profit,
          pnlPct: taken.cost === 0 ? 0 : (profit / taken.cost) * 100,
          side: 'long',
        })
        fills.push({ time: filled.time, side: 'SELL', price: filled.open })
        sellFills += 1
        soldThisPosition = true
      }
    },
    finish(): BacktestSimulation {
      const last = input.candles[input.candles.length - 1]
      const newest = lots[lots.length - 1]
      const shown = newest ? lots.filter((lot) => lot.side === newest.side) : []
      const position = positionOf(shown)
      const wins = trades.filter((trade) => trade.pnl > 0)
      const losses = trades.filter((trade) => trade.pnl < 0)
      const grossWin = wins.reduce((sum, trade) => sum + trade.pnl, 0)
      const grossLoss = losses.reduce((sum, trade) => sum + Math.abs(trade.pnl), 0)
      const totalFees = trades.reduce((sum, trade) => sum + trade.entryFee + trade.exitFee, 0) + lots.reduce((sum, lot) => sum + lot.entryFee, 0)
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
          openPosition: position && newest
            ? describeOpen(
                {
                  side: newest.side,
                  entryTime: position.entryTime,
                  entryPrice: position.entryPrice,
                  quantity: position.quantity,
                  entryFee: position.entryFee,
                  quoteSpent: position.quoteSpent,
                },
                last.close,
                newest.side === 'short'
                  ? shown.reduce((sum, lot) => sum + shortValue(lot, last.close) - lot.quoteSpent, 0)
                  : undefined,
              )
            : null,
          openPositions: lots.map((lot) => describeOpen(lot, last.close)),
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

function pnlReached(profit: number, kind: 'takeProfit' | 'stopLoss', percent: number): boolean {
  const target = percent < 0 || kind !== 'stopLoss' ? percent : -percent
  return target < 0 ? profit <= target : profit >= target
}

function thresholdReached(profit: number, percent: number): boolean {
  return percent < 0 ? profit <= percent : profit >= percent
}

function pnlOn(leaf: Leaf, mark: number, lots: Lot[]): boolean {
  if (leaf.type !== 'pnl' || lots.length === 0 || !(mark > 0)) return false
  if (leaf.scope === 'lot') return thresholdReached(profitPct(lots[lots.length - 1], mark), leaf.percent)
  const position = positionOf(lots)
  if (!position) return false
  const move = ((mark - position.entryPrice) / position.entryPrice) * 100
  const sides = new Set(lots.map((lot) => lot.side))
  const profit = sides.size === 1 && lots[0].side === 'short' ? -move : move
  return thresholdReached(profit, leaf.percent)
}

function profitPct(lot: Lot, mark: number): number {
  if (!(lot.entryPrice > 0)) return 0
  const move = ((mark - lot.entryPrice) / lot.entryPrice) * 100
  return lot.side === 'short' ? -move : move
}

function bookProfitPct(lots: Lot[], mark: number): number | null {
  const position = positionOf(lots)
  if (!position || !(position.entryPrice > 0) || !(mark > 0)) return null
  const move = ((mark - position.entryPrice) / position.entryPrice) * 100
  return lots[0]?.side === 'short' ? -move : move
}

function takeLot(lots: Lot[], lot: Lot) {
  const index = lots.indexOf(lot)
  if (index < 0) return null
  lots.splice(index, 1)
  return {
    cost: lot.quoteSpent,
    entryFee: lot.entryFee,
    entryPrice: lot.entryPrice,
    entryTime: lot.entryTime,
    quantity: lot.quantity,
  }
}

function consumeSide(lots: Lot[], side: 'long' | 'short', quantity: number) {
  let left = quantity
  let cost = 0
  let entryFee = 0
  let weighted = 0
  let taken = 0
  let entryTime = 0
  for (let index = lots.length - 1; index >= 0 && left > 1e-12; index--) {
    const lot = lots[index]
    if (lot.side !== side) continue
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
    if (part >= lot.quantity * (1 - 1e-8)) lots.splice(index, 1)
    else {
      lot.quantity -= part
      lot.quoteSpent -= spent
      lot.entryFee -= fee
    }
  }
  if (!(taken > 0)) return null
  return { cost, entryFee, entryPrice: weighted / taken, entryTime, quantity: taken }
}

function describeOpen(
  lot: { side: 'long' | 'short'; entryTime: number; entryPrice: number; quantity: number; entryFee: number; quoteSpent: number },
  mark: number,
  unrealizedPnl = lot.side === 'short' ? shortValue(lot, mark) - lot.quoteSpent : lot.quantity * mark - lot.quoteSpent,
): OpenPosition {
  return {
    entryTime: lot.entryTime,
    entryPrice: lot.entryPrice,
    quantity: lot.quantity,
    markPrice: mark,
    unrealizedPnl,
    unrealizedPnlPct: lot.quoteSpent === 0 ? 0 : (unrealizedPnl / lot.quoteSpent) * 100,
    side: lot.side,
  }
}

function shortValue(lot: { entryPrice: number; quantity: number; entryFee: number; quoteSpent: number }, mark: number): number {
  return lot.quoteSpent - lot.entryFee + (lot.entryPrice - mark) * lot.quantity
}

function markedEquity(cash: number, lots: Lot[], mark: number): number {
  return cash + lots.reduce((sum, lot) => sum + (lot.side === 'long' ? lot.quantity * mark : shortValue(lot, mark)), 0)
}
