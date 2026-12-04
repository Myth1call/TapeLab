import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { formatUnits } from 'viem'
import { Shell } from '@/components/Shell'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { formatPct } from '@/lib/utils'
import { useBuilderStore } from '@/stores/builder'

export function DashboardPage() {
  const navigate = useNavigate()
  const reset = useBuilderStore((state) => state.reset)
  const stats = useQuery({ queryKey: ['stats'], queryFn: api.stats })
  const strategies = useQuery({ queryKey: ['strategies'], queryFn: api.strategies })
  const backtests = useQuery({ queryKey: ['backtests'], queryFn: api.backtests })
  const tapeout = useQuery({ queryKey: ['tapeout-status'], queryFn: api.tapeoutStatus })

  return (
    <Shell>
      <main className="px-4 py-4">
        <div className="flex h-12 items-center justify-between">
          <h1 className="text-xl font-semibold">Dashboard</h1>
          <Button onClick={() => { reset(); navigate('/builder') }}>Builder</Button>
        </div>
        <div className="grid grid-cols-2 border-y border-ink-700 md:grid-cols-4">
          <Stat label="Strategies" value={stats.data ? String(stats.data.strategies) : '—'} />
          <Stat label="Backtests" value={stats.data ? String(stats.data.backtests) : '—'} />
          <Stat label="Processors" value={tapeout.data ? tapeout.data.cpuCount : '—'} />
          <Stat label="Block" value={tapeout.data ? tapeout.data.blockNumber : '—'} />
        </div>

        <section className="mt-6">
          <div className="mb-3 flex items-center gap-4 text-sm">
            <span className="border-b-2 border-white pb-2">TapeOut</span>
          </div>
            {tapeout.isLoading && <p className="text-sm text-mist">Reading X Layer…</p>}
            {tapeout.error && <p className="text-sm text-sell">{(tapeout.error as Error).message}</p>}
            {tapeout.data && (
              <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
                <div className="space-y-2 text-sm">
                  <div className="flex flex-wrap gap-2">
                    <Badge tone={tapeout.data.referenceMatchesDocumentedAnd ? 'buy' : 'sell'}>AND</Badge>
                    <Badge tone={tapeout.data.implementationMatchesTap02 ? 'tape' : 'sell'}>TAP-02</Badge>
                    <Badge>{tapeout.data.factorySealed ? 'Sealed' : 'Open'}</Badge>
                  </div>
                  <p className="font-mono text-xs text-mist">
                    {tapeout.data.tapeoutFeeWei ? `${formatUnits(BigInt(tapeout.data.tapeoutFeeWei), 18)} OKB` : tapeout.data.tapeoutFeeError}
                  </p>
                </div>
                <div>
                  <div className="grid grid-cols-4 gap-2 font-mono text-xs">
                    {tapeout.data.andTruthTable.map((row) => (
                      <div key={row.input} className="rounded-md border border-ink-700 px-2 py-2">
                        <div className="text-mist">{row.input.toString(2).padStart(2, '0')}</div>
                        <div className="text-base text-white">{row.output}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
        </section>

        <div className="mt-8 grid gap-8 lg:grid-cols-2">
          <section>
            <div className="mb-2 flex items-center justify-between text-sm">
              <span className="border-b-2 border-white pb-2">Strategies</span>
              <Link to="/strategies" className="text-mist hover:text-white">All</Link>
            </div>
            {(strategies.data ?? []).slice(0, 6).map((strategy) => (
              <Link key={strategy.id} to={`/builder/${strategy.id}`} className="flex h-12 items-center justify-between border-b border-ink-700 hover:bg-ink-800">
                <div>
                  <div className="text-sm">{strategy.name}</div>
                  <div className="text-[11px] text-mist">{strategy.gateCount} NAND · {strategy.circuitId ? `#${strategy.circuitId}` : 'not published'}</div>
                </div>
                <span className="text-xs text-mist">{strategy.backtestCount ?? 0}</span>
              </Link>
            ))}
            {strategies.data?.length === 0 && <p className="py-6 text-sm text-mist">No strategies yet.</p>}
          </section>
          <section>
            <div className="mb-2 text-sm">
              <span className="border-b-2 border-white pb-2">History</span>
            </div>
            {(backtests.data ?? []).slice(0, 6).map((run) => (
              <Link key={run.id} to={`/results/${run.id}`} className="flex h-12 items-center justify-between border-b border-ink-700 hover:bg-ink-800">
                <div>
                  <div className="text-sm">{run.strategyName}</div>
                  <div className="text-[11px] text-mist">{run.execution.symbol} · {run.execution.interval} · {run.mode}</div>
                </div>
                <div className={`font-mono text-sm ${run.metrics.totalReturnPct >= 0 ? 'text-buy' : 'text-sell'}`}>{formatPct(run.metrics.totalReturnPct)}</div>
              </Link>
            ))}
            {backtests.data?.length === 0 && <p className="py-6 text-sm text-mist">No backtests</p>}
          </section>
        </div>
      </main>
    </Shell>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-1 py-3">
      <div className="text-xs text-mist">{label}</div>
      <div className="mt-1 text-lg">{value}</div>
    </div>
  )
}
