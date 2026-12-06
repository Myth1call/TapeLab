import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { Shell } from '@/components/Shell'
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
          <Stat label="Strategies" value={stats.data ? String(stats.data.strategies) : '—'} hint="Saved in TapeLab" />
          <Stat label="Backtests" value={stats.data ? String(stats.data.backtests) : '—'} hint="Runs stored in TapeLab" />
          <Stat label="Processors" value={tapeout.data ? tapeout.data.cpuCount : '—'} hint="TapeOut processors created on X Layer" />
          <Stat label="Block" value={tapeout.data ? tapeout.data.blockNumber : '—'} hint="Latest X Layer block" />
        </div>
        {tapeout.error && <p className="mt-3 text-sm text-sell">{(tapeout.error as Error).message}</p>}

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

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="px-1 py-3">
      <div className="text-xs text-mist">{label}</div>
      <div className="mt-1 text-lg">{value}</div>
      <div className="mt-1 text-[11px] leading-4 text-mist">{hint}</div>
    </div>
  )
}
