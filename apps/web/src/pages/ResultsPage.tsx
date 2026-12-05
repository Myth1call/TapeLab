import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Shell } from '@/components/Shell'
import { EquityChart, PriceChart, type ChartTrade } from '@/features/backtesting/Charts'
import { api, type BacktestDetail, type OpenLot } from '@/lib/api'
import { formatNumber, formatPct, formatPrice, formatWhen, shortAddress } from '@/lib/utils'

type Trade = BacktestDetail['trades'][number]
type SortKey = 'side' | 'entryTime' | 'entryPrice' | 'exitTime' | 'exitPrice' | 'quantity' | 'fees' | 'pnl' | 'pnlPct'

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'side', label: 'Side' },
  { key: 'entryTime', label: 'Entry' },
  { key: 'entryPrice', label: 'Entry px' },
  { key: 'exitTime', label: 'Exit' },
  { key: 'exitPrice', label: 'Exit px' },
  { key: 'quantity', label: 'Size' },
  { key: 'fees', label: 'Fees' },
  { key: 'pnl', label: 'PnL' },
  { key: 'pnlPct', label: 'PnL %' },
]

export function ResultsPage() {
  const { id } = useParams()
  const [tab, setTab] = useState<'trades' | 'open' | 'equity' | 'strategy'>('trades')
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'entryTime', dir: 'asc' })
  const [hovered, setHovered] = useState<ChartTrade | null>(null)
  const query = useQuery({ queryKey: ['backtest', id], queryFn: () => api.backtest(id!), enabled: Boolean(id) })
  const trades = useMemo(
    () => (query.data ? sortTrades(query.data.trades, sort.key, sort.dir) : []),
    [query.data, sort.key, sort.dir],
  )
  const openLots = useMemo(() => {
    if (!query.data) return []
    const listed = query.data.metrics.openPositions
    const rows = listed && listed.length > 0 ? listed : query.data.metrics.openPosition ? [query.data.metrics.openPosition] : []
    return [...rows].sort((left, right) => left.entryTime - right.entryTime)
  }, [query.data])

  if (query.isLoading) {
    return <Shell><main className="px-6 py-10 text-sm text-mist">Loading results…</main></Shell>
  }
  if (query.error || !query.data) {
    return <Shell><main className="px-6 py-10 text-sm text-sell">{(query.error as Error)?.message ?? 'Missing result'}</main></Shell>
  }

  const run = query.data
  const metrics = run.metrics
  const tapeout = run.execution.mode === 'tapeout'
  return (
    <Shell flush>
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-4 border-b border-ink-700 px-4">
          <Link to={`/builder/${run.strategy.id}`} className="text-base font-semibold hover:text-mist">{run.execution.symbol}</Link>
          <span className="text-sm text-mist">{run.strategy.name} · {run.execution.interval.toUpperCase()} · {tapeout ? 'TapeOut' : 'Demo'}</span>
          <span className={`ml-auto font-mono text-lg ${metrics.totalReturnPct >= 0 ? 'text-buy' : 'text-sell'}`}>{formatPct(metrics.totalReturnPct)}</span>
        </div>
        <div className="flex shrink-0 gap-6 overflow-auto border-b border-ink-700 px-4 py-2 text-xs">
          <Metric label="Final" value={`${formatNumber(metrics.finalCapital)}`} tone={metrics.netProfit} />
          <Metric label="PnL" value={formatNumber(metrics.netProfit)} tone={metrics.netProfit} />
          <Metric label="Drawdown" value={formatPct(-metrics.maxDrawdownPct)} />
          <Metric label="Trades" value={String(metrics.totalTrades)} />
          <Metric label="Win rate" value={formatPct(metrics.winRatePct)} />
          <Metric label="Profit factor" value={metrics.profitFactor == null ? '∞' : formatNumber(metrics.profitFactor)} />
        </div>
        <div className="min-h-[280px] flex-1">
          <PriceChart candles={run.candles} fills={run.fills} trades={run.trades} hovered={hovered} />
        </div>
        <div className="shrink-0 border-t border-ink-700">
          <div className="flex h-10 items-center gap-5 px-4 text-sm">
            {(['trades', 'open', 'equity', 'strategy'] as const).map((item) => (
              <button key={item} className={tab === item ? 'border-b-2 border-white pb-2 pt-2' : 'text-mist'} onClick={() => setTab(item)}>
                {item === 'trades' ? 'Order history' : item === 'open' ? `Open${openLots.length > 0 ? ` ${openLots.length}` : ''}` : item === 'equity' ? 'Equity' : 'Info'}
              </button>
            ))}
          </div>

          <div className="max-h-56 overflow-auto px-4 pb-4">
            {tab === 'equity' && <EquityChart points={run.equity} />}
            {tab === 'strategy' && (
              <div className="space-y-2 py-2 text-xs text-mist">
                <p>{(run.execution.settings.feeRate * 100).toLocaleString()}% · buy {run.execution.buySize ?? `${(run.execution.settings.positionSize * 100).toLocaleString()}%`} · sell {run.execution.sellSize ?? '100%'} · {formatNumber(run.execution.settings.initialCapital)} USDT</p>
                <p className="font-mono">{run.execution.gateCount} NAND · {run.execution.nIn} in · {run.execution.nOut} out</p>
                <p>Processor {run.execution.processor ? shortAddress(run.execution.processor) : '—'} · circuit {run.execution.circuitId ?? '—'} · block {run.execution.blockNumber ?? '—'} · eval {run.execution.evalCalls}</p>
              </div>
            )}
            {tab === 'trades' && (
              <>
              <table className="w-full min-w-[720px] text-left text-xs">
                <thead className="sticky top-0 bg-black text-mist">
                  <tr>
                    {COLUMNS.map((column) => (
                      <th key={column.key} className="pb-2 pr-3 font-medium" aria-sort={sort.key === column.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                        <button
                          type="button"
                          className={sort.key === column.key ? 'text-white' : 'hover:text-white'}
                          onClick={() => setSort((current) => current.key === column.key ? { key: column.key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key: column.key, dir: 'asc' })}
                        >
                          {column.label}{sort.key === column.key ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {trades.map((trade) => (
                    <tr
                      key={`${trade.side ?? 'long'}-${trade.entryTime}-${trade.exitTime}-${trade.quantity}`}
                      className="border-t border-ink-700"
                      onMouseEnter={() => setHovered(closedHover(trade))}
                      onMouseLeave={() => setHovered(null)}
                    >
                      <td className="py-2 pr-3">{trade.side === 'short' ? 'Short' : 'Long'}</td>
                      <td className="py-2 pr-3"><span className={trade.side === 'short' ? 'text-sell' : 'text-buy'}>{trade.side === 'short' ? 'Sell' : 'Buy'}</span> {formatWhen(trade.entryTime)}</td>
                      <td className="py-2 pr-3 font-mono">{formatPrice(trade.entryPrice)}</td>
                      <td className="py-2 pr-3"><span className={trade.side === 'short' ? 'text-buy' : 'text-sell'}>{trade.side === 'short' ? 'Buy' : 'Sell'}</span> {formatWhen(trade.exitTime)}</td>
                      <td className="py-2 pr-3 font-mono">{formatPrice(trade.exitPrice)}</td>
                      <td className="py-2 pr-3 font-mono">{formatNumber(trade.quantity, 6)}</td>
                      <td className="py-2 pr-3 font-mono">{formatNumber(trade.entryFee + trade.exitFee, 4)}</td>
                      <td className={`py-2 pr-3 font-mono ${trade.pnl >= 0 ? 'text-buy' : 'text-sell'}`}>{formatNumber(trade.pnl)}</td>
                      <td className={`py-2 font-mono ${trade.pnlPct >= 0 ? 'text-buy' : 'text-sell'}`}>{formatPct(trade.pnlPct)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </>
            )}
            {tab === 'open' && (
              openLots.length === 0 ? (
                <p className="py-3 text-xs text-mist">No open position.</p>
              ) : (
                <table className="w-full min-w-[640px] text-left text-xs">
                  <thead className="sticky top-0 bg-black text-mist">
                    <tr>
                      {['Side', 'Entry', 'Entry px', 'Size', 'Mark', 'Unrealized', 'Unrealized %'].map((label) => (
                        <th key={label} className="pb-2 pr-3 font-medium">{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {openLots.map((lot) => (
                      <tr
                        key={`${lot.side ?? 'long'}-${lot.entryTime}-${lot.quantity}`}
                        className="border-t border-ink-700"
                        onMouseEnter={() => setHovered(openHover(lot, run.candles[run.candles.length - 1]?.[0] ?? lot.entryTime))}
                        onMouseLeave={() => setHovered(null)}
                      >
                        <td className="py-2 pr-3">{lot.side === 'short' ? 'Short' : 'Long'}</td>
                        <td className="py-2 pr-3"><span className={lot.side === 'short' ? 'text-sell' : 'text-buy'}>{lot.side === 'short' ? 'Sell' : 'Buy'}</span> {formatWhen(lot.entryTime)}</td>
                        <td className="py-2 pr-3 font-mono">{formatPrice(lot.entryPrice)}</td>
                        <td className="py-2 pr-3 font-mono">{formatNumber(lot.quantity, 6)}</td>
                        <td className="py-2 pr-3 font-mono">{formatPrice(lot.markPrice)}</td>
                        <td className={`py-2 pr-3 font-mono ${lot.unrealizedPnl >= 0 ? 'text-buy' : 'text-sell'}`}>{formatNumber(lot.unrealizedPnl)}</td>
                        <td className={`py-2 font-mono ${lot.unrealizedPnl >= 0 ? 'text-buy' : 'text-sell'}`}>{lot.unrealizedPnlPct == null ? '—' : formatPct(lot.unrealizedPnlPct)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}
          </div>
        </div>
      </div>
    </Shell>
  )
}

function closedHover(trade: Trade): ChartTrade {
  return {
    entryTime: trade.entryTime,
    entryPrice: trade.entryPrice,
    exitTime: trade.exitTime,
    exitPrice: trade.exitPrice,
    side: trade.side,
  }
}

function openHover(lot: OpenLot, lastTime: number): ChartTrade {
  return {
    entryTime: lot.entryTime,
    entryPrice: lot.entryPrice,
    exitTime: lastTime,
    exitPrice: lot.markPrice,
    side: lot.side,
    open: true,
  }
}

function sortTrades(trades: Trade[], key: SortKey, dir: 'asc' | 'desc'): Trade[] {
  const sign = dir === 'asc' ? 1 : -1
  return [...trades].sort((left, right) => {
    const a = sortValue(left, key)
    const b = sortValue(right, key)
    if (a < b) return -1 * sign
    if (a > b) return 1 * sign
    return 0
  })
}

function sortValue(trade: Trade, key: SortKey): number | string {
  if (key === 'side') return trade.side === 'short' ? 'short' : 'long'
  if (key === 'fees') return trade.entryFee + trade.exitFee
  return trade[key]
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: number }) {
  const color = tone == null ? 'text-white' : tone >= 0 ? 'text-buy' : 'text-sell'
  return (
    <div className="shrink-0">
      <div className="text-mist">{label}</div>
      <div className={`font-mono ${color}`}>{value}</div>
    </div>
  )
}
