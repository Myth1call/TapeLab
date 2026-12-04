import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { Shell } from '@/components/Shell'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { formatWhen, shortAddress } from '@/lib/utils'
import { useBuilderStore } from '@/stores/builder'

export function StrategiesPage() {
  const navigate = useNavigate()
  const reset = useBuilderStore((state) => state.reset)
  const queryClient = useQueryClient()
  const strategies = useQuery({ queryKey: ['strategies'], queryFn: api.strategies })
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteStrategy(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['strategies'] })
      queryClient.invalidateQueries({ queryKey: ['stats'] })
    },
  })

  return (
    <Shell>
      <main className="px-4 py-4">
        <div className="flex h-12 items-center justify-between">
          <h1 className="text-xl font-semibold">Strategies</h1>
          <Button onClick={() => { reset(); navigate('/builder') }}>Builder</Button>
        </div>
        <div className="overflow-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-mist">
              <tr className="border-b border-ink-700">
                <th className="py-2 font-medium">Name</th>
                <th className="py-2 font-medium">Circuit</th>
                <th className="py-2 font-medium">Updated</th>
                <th className="py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {(strategies.data ?? []).map((strategy) => (
                <tr key={strategy.id} className="border-b border-ink-700 hover:bg-ink-800">
                  <td className="py-3">
                    <Link to={`/builder/${strategy.id}`} className="font-medium hover:text-mist">{strategy.name}</Link>
                    <div className="font-mono text-[11px] text-mist">{strategy.gateCount} NAND · {strategy.nIn} inputs</div>
                  </td>
                  <td className="py-3">
                    {strategy.circuitId ? (
                      <div>
                        <Badge tone="tape">#{strategy.circuitId}</Badge>
                        <div className="mt-1 font-mono text-[11px] text-mist">{strategy.processorAddress ? shortAddress(strategy.processorAddress) : ''}</div>
                      </div>
                    ) : (
                      <Badge>Not published</Badge>
                    )}
                  </td>
                  <td className="py-3 text-mist">{formatWhen(new Date(strategy.updatedAt).getTime())}</td>
                  <td className="py-3 text-right">
                    <Button size="sm" variant="danger" onClick={() => remove.mutate(strategy.id)}>Delete</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {strategies.data?.length === 0 && <p className="px-4 py-8 text-sm text-mist">Nothing saved yet.</p>}
        </div>
      </main>
    </Shell>
  )
}
