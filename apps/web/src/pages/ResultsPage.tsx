import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Shell } from '@/components/Shell'
import { EquityChart, PriceChart } from '@/features/backtesting/Charts'
import { api } from '@/lib/api'
import { formatNumber, formatPct, formatPrice, formatWhen, shortAddress } from '@/lib/utils'

export function ResultsPage() {
  const { id } = useParams()
  const [tab, setTab] = useState<'trades' | 'equity' | 'strategy'>('trades')
  const query = useQuery({ queryKey: ['backtest', id], queryFn: () => api.backtest(id!), enabled: Boolean(id) })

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
          <PriceChart candles={run.candles} fills={run.fills} />
        </div>
        <div className="shrink-0 border-t border-ink-700">
          <div className="flex h-10 items-center gap-5 px-4 text-sm">
            {(['trades', 'equity', 'strategy'] as const).map((item) => (
              <button key={item} className={tab === item ? 'border-b-2 border-white pb-2 pt-2 capitalize' : 'capitalize text-mist'} onClick={() => setTab(item)}>
                {item === 'trades' ? 'Order history' : item === 'equity' ? 'Equity' : 'Info'}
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
                <thead className="text-mist">
                  <tr>
                    {['Entry', 'Entry px', 'Exit', 'Exit px', 'Size', 'Fees', 'PnL', 'PnL %'].map((heading) => (
                      <th key={heading} className="pb-2 pr-3 font-medium">{heading}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {run.trades.map((trade) => (
                    <tr key={`${trade.entryTime}-${trade.exitTime}`} className="border-t border-ink-700">
                      <td className="py-2 pr-3">{formatWhen(trade.entryTime)}</td>
                      <td className="py-2 pr-3 font-mono">{formatPrice(trade.entryPrice)}</td>
                      <td className="py-2 pr-3">{formatWhen(trade.exitTime)}</td>
                      <td className="py-2 pr-3 font-mono">{formatPrice(trade.exitPrice)}</td>
                      <td className="py-2 pr-3 font-mono">{formatNumber(trade.quantity, 6)}</td>
                      <td className="py-2 pr-3 font-mono">{formatNumber(trade.entryFee + trade.exitFee, 4)}</td>
                      <td className={`py-2 pr-3 font-mono ${trade.pnl >= 0 ? 'text-buy' : 'text-sell'}`}>{formatNumber(trade.pnl)}</td>
                      <td className={`py-2 font-mono ${trade.pnlPct >= 0 ? 'text-buy' : 'text-sell'}`}>{formatPct(trade.pnlPct)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {metrics.openPosition && (
                <p className="pt-3 text-xs text-mist">
                  Open {formatWhen(metrics.openPosition.entryTime)} · {formatPrice(metrics.openPosition.entryPrice)} · {formatNumber(metrics.openPosition.unrealizedPnl)} USDT
                </p>
              )}
              </>
            )}
          </div>
        </div>
      </div>
    </Shell>
  )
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
