import {
  BLOCK_CATALOG,
  BLOCK_TYPES,
  INTERVALS,
  blockTitle,
  compileGraph,
  connectionError,
  defaultMarket,
  defaultParams,
  type Venue,
  type BlockType,
  type CompareOp,
  type Interval,
  type SizeMode,
  type FlowEdge,
  type FlowNode,
  type PriceSource,
} from '@tapelab/strategy-core'
import { processorAbi } from '@tapelab/tapeout/abi'
import { xLayer } from '@tapelab/tapeout/chain'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeTypes,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { erc721Abi, formatUnits, parseEventLogs } from 'viem'
import { useAccount, useSwitchChain, useWriteContract } from 'wagmi'
import { waitForTransactionReceipt } from 'wagmi/actions'
import { Shell } from '@/components/Shell'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MarketPicker } from '@/features/markets/MarketPicker'
import { StrategyNode } from '@/features/strategy-builder/nodes'
import { api } from '@/lib/api'
import { wagmiConfig } from '@/lib/wagmi'
import { useBuilderStore, type StrategyFlowNode } from '@/stores/builder'
import { FieldLabel } from '@/components/ui/FieldLabel'
import { NumericInput } from '@/components/ui/NumericInput'

const nodeTypes = Object.fromEntries(BLOCK_TYPES.map((type) => [type, StrategyNode])) as NodeTypes
const VENUE_LABELS: { id: Venue; label: string }[] = [
  { id: 'okx', label: 'OKX' },
  { id: 'uniswap', label: 'Uniswap' },
]

export function BuilderPage() {
  return (
    <Shell flush>
      <ReactFlowProvider>
        <BuilderWorkspace />
      </ReactFlowProvider>
    </Shell>
  )
}

function BuilderWorkspace() {
  const { id } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const loaded = useRef<string | null>(null)
  const store = useBuilderStore()
  const [selected, setSelected] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { address, chainId } = useAccount()
  const { switchChainAsync } = useSwitchChain()
  const { writeContractAsync } = useWriteContract()

  const strategyQuery = useQuery({
    queryKey: ['strategy', id],
    queryFn: () => api.strategy(id!),
    enabled: Boolean(id),
  })
  const strategiesQuery = useQuery({ queryKey: ['strategies'], queryFn: api.strategies })

  useEffect(() => {
    if (!id) {
      if (loaded.current) {
        loaded.current = null
        useBuilderStore.getState().reset()
      }
      return
    }
    if (loaded.current && !loaded.current.startsWith(`${id}:`)) {
      loaded.current = null
      useBuilderStore.getState().reset()
    }
    const data = strategyQuery.data
    if (!data || data.id !== id) return
    const key = `${data.id}:${data.updatedAt}`
    if (loaded.current === key) return
    useBuilderStore.getState().load(data)
    loaded.current = key
    setSelected(null)
  }, [id, strategyQuery.data])

  const compiled = useMemo(
    () => compileGraph(toFlowNodes(store.nodes), toFlowEdges(store.edges), store.name, store.settings.interval),
    [store.nodes, store.edges, store.name, store.settings.interval],
  )
  const selectedNode = store.nodes.find((node) => node.id === selected) ?? null
  const processorReady = /^0x[a-fA-F0-9]{40}$/.test(store.processorAddress)
  const processorQuery = useQuery({
    queryKey: ['processor', store.processorAddress],
    queryFn: () => api.processor(store.processorAddress),
    enabled: processorReady,
    retry: false,
  })

  async function persist() {
    if (!compiled.ok) throw new Error(compiled.errors[0] ?? 'Strategy is not valid')
    const saved = await api.saveStrategy(
      {
        name: store.name,
        graph: {
          nodes: toFlowNodes(store.nodes),
          edges: toFlowEdges(store.edges),
        },
        settings: store.settings,
        processorAddress: store.processorAddress || null,
        circuitId: store.circuitId,
      },
      store.strategyId,
    )
    store.load(saved)
    loaded.current = `${saved.id}:${saved.updatedAt}`
    queryClient.setQueryData(['strategy', saved.id], saved)
    queryClient.invalidateQueries({ queryKey: ['strategies'] })
    if (!id) navigate(`/builder/${saved.id}`, { replace: true })
    return saved
  }

  const saveMutation = useMutation({
    mutationFn: persist,
    onSuccess: () => {
      setError(null)
      setMessage('Strategy saved.')
    },
    onError: (reason: Error) => setError(reason.message),
  })

  const backtestMutation = useMutation({
    mutationFn: async (mode: 'demo' | 'tapeout') => {
      const saved = await persist()
      return api.runBacktest(saved.id, { mode, settings: store.settings })
    },
    onSuccess: (result) => navigate(`/results/${result.id}`),
    onError: (reason: Error) => setError(reason.message),
  })

  const publishMutation = useMutation({
    mutationFn: async () => {
      if (!address) throw new Error('Connect a wallet before publishing.')
      if (!processorQuery.data?.isCpu) throw new Error('That address is not a TapeOut processor on X Layer.')
      const saved = await persist()
      if (chainId !== xLayer.id) await switchChainAsync({ chainId: xLayer.id })
      const call = await api.calldata(saved.id, store.processorAddress)
      const hash = await writeContractAsync({
        address: call.processor as `0x${string}`,
        abi: processorAbi,
        functionName: 'tapeout',
        args: [call.netlist, call.nIn, call.nOut],
        value: BigInt(call.feeWei),
        chainId: xLayer.id,
      })
      const receipt = await waitForTransactionReceipt(wagmiConfig, { hash })
      const transfers = parseEventLogs({ abi: erc721Abi, eventName: 'Transfer', logs: receipt.logs })
      const minted = [...transfers].reverse().find((log) => log.address.toLowerCase() === call.processor.toLowerCase())
      const circuitId = minted?.args.tokenId?.toString()
      if (!circuitId) throw new Error(`Tape-out transaction ${hash} mined, but no circuit id was found in the receipt.`)
      const confirmed = await api.confirmCircuit(saved.id, {
        processorAddress: call.processor,
        circuitId,
        txHash: hash,
      })
      return { confirmed, hash }
    },
    onSuccess: ({ confirmed, hash }) => {
      store.load(confirmed)
      setError(null)
      setMessage(`Published as circuit ${confirmed.circuitId}. Transaction ${hash}`)
    },
    onError: (reason: Error) => setError(reason.message),
  })

  const verifyMutation = useMutation({
    mutationFn: async () => {
      if (!store.strategyId || !store.circuitId) throw new Error('Save the strategy and enter a circuit id first.')
      return api.confirmCircuit(store.strategyId, {
        processorAddress: store.processorAddress,
        circuitId: store.circuitId,
      })
    },
    onSuccess: (confirmed) => {
      store.load(confirmed)
      setError(null)
      setMessage(`Circuit ${confirmed.circuitId} matches this netlist.`)
    },
    onError: (reason: Error) => setError(reason.message),
  })

  const busy = saveMutation.isPending || backtestMutation.isPending || publishMutation.isPending
  const savedStrategies = strategiesQuery.data ?? []

  function openStrategy(nextId: string) {
    setSelected(null)
    setError(null)
    setMessage(null)
    if ((id ?? '') === nextId) return
    navigate(nextId ? `/builder/${nextId}` : '/builder')
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-3 border-b border-ink-700 px-3">
        <select
          aria-label="Venue"
          className="h-7 rounded-md border border-ink-700 bg-black px-2 text-sm text-white outline-none focus:border-white"
          value={store.settings.venue ?? 'okx'}
          onChange={(event) => {
            const venue = event.target.value as Venue
            store.setSettings({ venue, symbol: defaultMarket(venue).id, symbolLabel: null })
          }}
        >
          {VENUE_LABELS.map((venue) => (
            <option key={venue.id} value={venue.id}>{venue.label}</option>
          ))}
        </select>
        <MarketPicker />
        <span className="text-mist">/</span>
        <Input
          aria-label="Strategy name"
          className="h-7 max-w-[220px] px-2"
          value={store.name}
          onChange={(event) => store.setName(event.target.value)}
        />
        <select
          aria-label="Open strategy"
          className="h-7 max-w-[180px] rounded-md border border-ink-700 bg-black px-2 text-sm text-white outline-none focus:border-white"
          value={id ?? ''}
          onChange={(event) => openStrategy(event.target.value)}
        >
          <option value="">New</option>
          {savedStrategies.map((strategy) => (
            <option key={strategy.id} value={strategy.id}>{strategy.name}</option>
          ))}
          {id && !savedStrategies.some((strategy) => strategy.id === id) && (
            <option value={id}>{store.name}</option>
          )}
        </select>
        <button className="text-xs text-mist hover:text-white" onClick={() => store.loadExample()}>Example</button>
        <div className="ml-auto flex items-center gap-2 text-xs">
          {compiled.ok ? (
            <>
              <span className="text-mist">Logic gates burned on tape-out</span>
              <span className="text-buy">{compiled.circuit.gateCount} NAND</span>
            </>
          ) : (
            <span className="text-sell">Incomplete</span>
          )}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <Palette />
        <Canvas onSelect={setSelected} />
        <OrderTicket
          node={selectedNode}
          busy={busy}
          compiled={compiled}
          processorNote={
            processorQuery.data
              ?               processorQuery.data.isCpu
                ? `#${processorQuery.data.nextId} · ${formatUnits(BigInt(processorQuery.data.tapeoutFeeWei), 18)} OKB`
                : 'Not a processor'
              : processorQuery.error
                ? (processorQuery.error as Error).message
                : null
          }
          processorError={Boolean(processorQuery.error)}
          onSave={() => saveMutation.mutate()}
          onDemo={() => backtestMutation.mutate('demo')}
          onTapeout={() => backtestMutation.mutate('tapeout')}
          onPublish={() => publishMutation.mutate()}
          onVerify={() => verifyMutation.mutate()}
          demoPending={backtestMutation.isPending && backtestMutation.variables === 'demo'}
          tapePending={backtestMutation.isPending && backtestMutation.variables === 'tapeout'}
          publishPending={publishMutation.isPending}
          verifyPending={verifyMutation.isPending}
        />
      </div>
      {(error || message) && (
        <div className={`flex h-9 shrink-0 items-center border-t border-ink-700 px-4 text-sm ${error ? 'text-sell' : 'text-mist'}`}>
          <span className="truncate">{error ?? message}</span>
        </div>
      )}
    </div>
  )
}

function Palette() {
  return (
    <aside className="max-h-44 shrink-0 overflow-auto border-b border-ink-700 lg:max-h-none lg:w-[220px] lg:border-b-0 lg:border-r">
      {BLOCK_CATALOG.map((group) => (
        <div key={group.category}>
          <div className="sticky top-0 bg-black px-3 py-2 text-xs text-mist">{group.category}</div>
          {group.blocks.map((block) => (
            <button
              key={block.type}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.setData('application/tapelab', block.type)
                event.dataTransfer.effectAllowed = 'move'
              }}
              className="flex h-8 w-full items-center px-3 text-left text-sm hover:bg-ink-800"
            >
              {blockTitle(block.type)}
            </button>
          ))}
        </div>
      ))}
    </aside>
  )
}

function Canvas({ onSelect }: { onSelect: (id: string | null) => void }) {
  const nodes = useBuilderStore((state) => state.nodes)
  const edges = useBuilderStore((state) => state.edges)
  const onNodesChange = useBuilderStore((state) => state.onNodesChange)
  const onEdgesChange = useBuilderStore((state) => state.onEdgesChange)
  const addNode = useBuilderStore((state) => state.addNode)
  const connect = useBuilderStore((state) => state.connect)
  const strategyId = useBuilderStore((state) => state.strategyId)
  const { screenToFlowPosition, fitView } = useReactFlow()
  useEffect(() => {
    const timer = window.setTimeout(() => fitView({ padding: 0.2 }), 40)
    return () => window.clearTimeout(timer)
  }, [strategyId, fitView])
  const nodesRef = useRef(nodes)
  const edgesRef = useRef(edges)
  nodesRef.current = nodes
  edgesRef.current = edges

  return (
    <div className="relative min-h-[420px] flex-1">
      <ReactFlow
        nodes={nodes as Node[]}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        nodeTypes={nodeTypes}
        onSelectionChange={({ nodes: current }) => onSelect(current[0]?.id ?? null)}
        onDragOver={(event) => {
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
        }}
        onDrop={(event) => {
          event.preventDefault()
          const type = event.dataTransfer.getData('application/tapelab') as BlockType
          if (!type) return
          const position = screenToFlowPosition({ x: event.clientX, y: event.clientY })
          addNode({
            id: crypto.randomUUID(),
            type,
            position,
            data: defaultParams(type),
          })
        }}
        isValidConnection={(connection) => validConnection(connection, nodesRef.current, edgesRef.current)}
        onConnect={(connection) => {
          if (!validConnection(connection, nodesRef.current, edgesRef.current)) return
          connect(addEdge({ ...connection, id: crypto.randomUUID() }, [])[0] as Edge)
        }}
        fitView
        deleteKeyCode={['Backspace', 'Delete']}
        proOptions={{ hideAttribution: false }}
        colorMode="dark"
      >
        <Background gap={24} color="#1a1a1a" />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable maskColor="rgba(0,0,0,0.65)" bgColor="#000000" nodeColor="#3a3a3a" />
      </ReactFlow>
    </div>
  )
}


function BlockSettings({ node }: { node: StrategyFlowNode }) {
  const update = useBuilderStore((state) => state.updateNodeData)
  const fallback = useBuilderStore((state) => state.settings.interval)
  const nodes = useBuilderStore((state) => state.nodes)
  const edges = useBuilderStore((state) => state.edges)
  const data = node.data
  const sourceId = edges.find((edge) => edge.target === node.id)?.source
  const source = nodes.find((item) => item.id === sourceId)
  const exitScope: 'position' | 'lot' =
    data.pnlScope === 'lot' || data.pnlScope === 'position'
      ? data.pnlScope
      : source?.type === 'pnl' && source.data.pnlScope === 'lot'
        ? 'lot'
        : 'position'
  const series = [
    'rsi',
    'sma',
    'ema',
    'priceChange',
    'volume',
    'macd',
    'price',
  ].includes(node.type)
  const indicator = [
    'rsi',
    'sma',
    'ema',
    'priceChange',
    'volume',
    'macd',
  ].includes(node.type)
  const legacyRsi =
    node.type === 'rsi' &&
    (
      Boolean(data.operator) ||
      edges.some(
        (edge) =>
          edge.source === node.id &&
          (edge.sourceHandle == null || edge.sourceHandle === 'out'),
      )
    )
  const comparable =
    ['sma', 'ema', 'volume', 'macd'].includes(node.type) ||
    legacyRsi
  const interval = data.interval ?? fallback

  const volumeType =
    data.volumeType ??
    ((data.period ?? 1) <= 1 ? 'current' : 'average')

  const isComparison = [
    'gt',
    'lt',
    'eq',
    'crossAbove',
    'crossBelow',
  ].includes(node.type)

  const inputA = edges.find(
    (edge) =>
      edge.target === node.id &&
      edge.targetHandle === 'a'
  )

  const inputB = edges.find(
    (edge) =>
      edge.target === node.id &&
      edge.targetHandle === 'b'
  )

  const sourceA = nodes.find(
    (item) => item.id === inputA?.source
  )

  const priceTarget =
    sourceA?.type === 'price' &&
    sourceA.data.value != null &&
    !inputB
      ? sourceA.data.value
      : undefined

  const threshold =
    (
      ['gt', 'lt', 'eq'].includes(node.type) &&
      !inputB &&
      priceTarget == null
    ) ||
    (
      comparable &&
      Boolean(data.operator)
    )

  const selectClass =
    'h-10 w-full rounded-md border border-ink-700 bg-ink-950 px-3 text-sm text-white outline-none focus:border-white'

  return (
    <div className="space-y-5">

      {/* Block title */}
      <div className="flex h-10 items-center border-b border-ink-700 text-sm">
        <span className="border-b-2 border-white px-1 pb-2 pt-2">
          {blockTitle(node.type)}
        </span>
      </div>

      {/* Timeframe */}
      {series && (
        <div className="space-y-2">

          <FieldLabel
            label="Timeframe"
            hint="Time interval of each candle used for calculations."
          />

          <div className="flex gap-2">
            {INTERVALS.map((item) => (
              <button
                key={item}
                type="button"
                className={`rounded-full px-3 py-2 text-xs font-medium transition-colors ${
                  item === interval
                    ? 'bg-[#292929] text-white'
                    : 'text-mist hover:bg-ink-800 hover:text-white'
                }`}
                onClick={() =>
                  update(node.id, {
                    interval: item as Interval,
                  })
                }
              >
                {item.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Price */}
      {node.type === 'price' && (
        <div className="space-y-2">

          <FieldLabel
            label="Price (USDT)"
            hint="Target price used by a connected comparison block. Leave empty to use the market price series."
          />

          <NumericInput
            key={`${node.id}-price`}
            value={data.value}
            min={0.000000000001}
            placeholder="Enter price"
            onChange={(value) =>
              update(node.id, { value })
            }
          />
        </div>
      )}




      {/* Volume type */}
      {node.type === 'volume' && (
        <div className="space-y-2">

          <FieldLabel
            label="Type"
            hint="Current Volume: volume of a single candle. Average Volume: average volume over a period. Relative Volume: current volume divided by the average volume of previous candles."
          />

          <select
            className={selectClass}
            value={volumeType}
            onChange={(event) => {
              const type = event.target.value as
                'current' | 'average' | 'relative'

              update(node.id, {
                volumeType: type,
                period: type === 'current' ? 1 : 20,
                operator: null,
                value: undefined,
              })
            }}
          >
            <option value="current">
              Current Volume
            </option>

            <option value="average">
              Average Volume
            </option>

            <option value="relative">
              Relative Volume
            </option>
          </select>
        </div>
      )}

      {/* MACD periods */}
      {node.type === 'macd' ? (
        <div className="grid grid-cols-3 gap-2">
          <NumberField
            label="Fast"
            value={data.fast ?? 12}
            onChange={(fast) =>
              update(node.id, { fast })
            }
          />

          <NumberField
            label="Slow"
            value={data.slow ?? 26}
            onChange={(slow) =>
              update(node.id, { slow })
            }
          />

          <NumberField
            label="Signal"
            value={data.signalPeriod ?? 9}
            onChange={(signalPeriod) =>
              update(node.id, { signalPeriod })
            }
          />
        </div>
      ) : indicator &&
          !(node.type === 'volume' &&
            volumeType === 'current') && (

        <div className="space-y-2">

          <FieldLabel
            label={
              node.type === 'priceChange'
                ? 'Lookback Period'
                : 'Period'
            }
            hint={
              node.type === 'priceChange'
                ? 'Number of candles to look back when calculating the percentage change in price.'
                : node.type === 'volume'
                  ? volumeType === 'relative'
                    ? 'Number of previous candles used to calculate the reference average volume.'
                    : 'Number of candles used to calculate average volume, including the evaluated candle.'
                  : 'Number of candles used to calculate the indicator.'
            }
          />

          <NumericInput
            key={`${node.id}-period`}
            value={data.period === 0 ? undefined : data.period}
            integer
            min={node.type === 'rsi' ? 2 : 1}
            onChange={(period) =>
              update(node.id, {
                period: period ?? 0,
              })
            }
          />
        </div>
      )}


      {/* RSI settings */}
      {node.type === 'rsi' && (
        <>
          <div className="space-y-2">

            <FieldLabel
              label="Source"
              hint="Price source used to calculate RSI."
            />

            <select
              className={selectClass}
              value={data.source ?? 'close'}
              onChange={(event) =>
                update(node.id, {
                  source:
                    event.target.value as PriceSource,
                })
              }
            >
              <option value="close">Close</option>
              <option value="open">Open</option>
              <option value="high">High</option>
              <option value="low">Low</option>
              <option value="hl2">HL2</option>
              <option value="hlc3">HLC3</option>
              <option value="ohlc4">OHLC4</option>
            </select>
          </div>

          <div className="space-y-2">

            <FieldLabel
              label="Overbought"
              hint="RSI level above which the overbought output becomes true."
            />

            <NumericInput
              key={`${node.id}-overbought`}
              value={
                data.overbought === -1
                  ? undefined
                  : data.overbought ?? 70
              }
              min={0}
              max={100}
              onChange={(overbought) =>
                update(node.id, {
                  overbought: overbought ?? -1,
                })
              }
            />
          </div>

          <div className="space-y-2">

            <FieldLabel
              label="Oversold"
              hint="RSI level below which the oversold output becomes true."
            />

            <NumericInput
              key={`${node.id}-oversold`}
              value={
                data.oversold === -1
                  ? undefined
                  : data.oversold ?? 30
              }
              min={0}
              max={100}
              onChange={(oversold) =>
                update(node.id, {
                  oversold: oversold ?? -1,
                })
              }
            />
          </div>

          {(
            (data.oversold ?? 30) < 0 ||
            (data.overbought ?? 70) < 0 ||
            (data.overbought ?? 70) > 100 ||
            (data.oversold ?? 30) >=
              (data.overbought ?? 70)
          ) && (
            <p className="text-xs text-sell">
              RSI levels must satisfy:
              {' '}
              0 ≤ Oversold &lt; Overbought ≤ 100.
            </p>
          )}
        </>
      )}


      {/* Price Change */}
      {node.type === 'priceChange' && (
        <PriceMoveFields
          key={node.id}
          rise={data.operator === 'GREATER_THAN'}
          percent={
            data.value == null
              ? undefined
              : Math.abs(data.value)
          }
          onChange={(rise, percent) =>
            update(node.id, {
              operator: rise
                ? 'GREATER_THAN'
                : 'LESS_THAN',
              value:
                percent == null
                  ? undefined
                  : rise
                    ? Math.abs(percent)
                    : -Math.abs(percent),
            })
          }
        />
      )}

      {/* Indicator comparison */}
      {comparable && (
        <div className="space-y-2">

          <FieldLabel
            label={
              node.type === 'volume'
                ? 'Condition'
                : 'Operator'
            }
            hint="Comparison rule used to generate a trading signal. Series only returns the numerical indicator value."
          />

          <select
            className={selectClass}
            value={data.operator ?? ''}
            onChange={(event) => {
              const operator =
                (event.target.value || null) as
                  CompareOp | null

              update(node.id, {
                operator,
                value: operator
                  ? data.value ??
                    (
                      node.type === 'volume' &&
                      volumeType === 'relative'
                        ? 2
                        : 0
                    )
                  : data.value,
              })
            }}
          >
            <option value="">
              Series only
            </option>

            <option value="LESS_THAN">
              Less than
            </option>

            <option value="GREATER_THAN">
              Greater than
            </option>

            <option value="EQUALS">
              Equals
            </option>

            <option value="CROSSES_ABOVE">
              Crosses above
            </option>

            <option value="CROSSES_BELOW">
              Crosses below
            </option>
          </select>
        </div>
      )}

      {/* Threshold */}
      {threshold && (
        <div className="space-y-2">

          <FieldLabel
            label={
              node.type === 'volume'
                ? volumeType === 'relative'
                  ? 'Multiplier (×)'
                  : 'Volume Threshold'
                : 'Value'
            }
            hint={
              node.type === 'volume'
                ? volumeType === 'relative'
                  ? 'Current trading volume divided by the average volume of the previous N candles. For example, 2× means twice the average volume.'
                  : 'Trading volume threshold in the units provided by the market data source.'
                : 'Numerical value used for comparison.'
            }
          />

          <NumericInput
            key={`${node.id}-threshold`}
            value={data.value}
            min={
              node.type === 'volume'
                ? 0
                : undefined
            }
            onChange={(value) =>
              update(node.id, { value })
            }
          />
        </div>
      )}

      {/* Target price inherited from Price */}
      {isComparison && priceTarget != null && (
        <div className="space-y-2">

          <FieldLabel
            label="Target Price"
            hint="This threshold is inherited from the connected Price block. Select that block to change the value."
          />

          <div className="rounded-md border border-ink-700 bg-ink-950 px-3 py-3 text-sm text-white">
            {priceTarget} USDT
          </div>
        </div>
      )}

      {/* PnL — existing logic */}
      {node.type === 'pnl' && (
        <ScopePercent
          scope={data.pnlScope ?? 'position'}
          percent={data.value ?? 5}
          note="Lot watches every open trade on its own. Only a trade that reaches this percent is closed. Position watches the average of every open trade on that side and closes them together. A positive percent is profit. A negative percent is a loss. Connect this block to Take Profit or Stop Loss."
          onScope={(pnlScope) => update(node.id, { pnlScope })}
          onPercent={(value) => update(node.id, { value })}
        />
      )}
      {(node.type === 'takeProfit' || node.type === 'stopLoss') && (
        <CloseScope scope={exitScope} onScope={(pnlScope) => update(node.id, { pnlScope })} />
      )}

      {/* BUY / SELL — existing logic */}
      {(node.type === 'buy' ||
        node.type === 'sell') && (
        <>
          <OrderSizeFields
            mode={data.sizeMode ?? 'percent'}
            size={data.size ?? 100}
            onChange={(patch) =>
              update(node.id, patch)
            }
          />

          <RepeatFields
            repeat={
              node.type === 'sell'
                ? data.repeat !== false
                : data.repeat === true
            }
            limit={data.repeatLimit}
            onRepeat={(repeat) =>
              update(node.id, { repeat })
            }
            onLimit={(repeatLimit) =>
              update(node.id, { repeatLimit })
            }
          />
        </>
      )}

    </div>
  )
}



function PriceMoveFields({
  rise,
  percent,
  onChange,
}: {
  rise: boolean
  percent: number | undefined
  onChange: (
    rise: boolean,
    percent: number | undefined
  ) => void
}) {
  return (
    <div className="space-y-5">

      <div className="space-y-2">

        <FieldLabel label="Direction" />

        <div className="flex gap-3">

          <button
            type="button"
            aria-pressed={rise}
            className={`flex-1 rounded-md border px-3 py-3 text-sm transition-colors ${
              rise
                ? 'border-[#777783] bg-[#303039] text-white'
                : 'border-[#303039] bg-[#19191e] text-mist hover:text-white'
            }`}
            onClick={() =>
              onChange(true, percent)
            }
          >
            Increase
          </button>

          <button
            type="button"
            aria-pressed={!rise}
            className={`flex-1 rounded-md border px-3 py-3 text-sm transition-colors ${
              !rise
                ? 'border-[#777783] bg-[#303039] text-white'
                : 'border-[#303039] bg-[#19191e] text-mist hover:text-white'
            }`}
            onClick={() =>
              onChange(false, percent)
            }
          >
            Decrease
          </button>

        </div>
      </div>

      <div className="space-y-2">

        <FieldLabel
          label="Change (%)"
          hint="Percentage threshold for the selected direction. The signal is triggered when the price changes by more than this percentage."
        />

        <NumericInput
          value={percent}
          min={0.000001}
          max={!rise ? 100 : undefined}
          placeholder="Enter percentage"
          onChange={(next) =>
            onChange(rise, next)
          }
        />

      </div>
    </div>
  )
}


function OrderSizeFields({
  mode,
  size,
  onChange,
}: {
  mode: SizeMode
  size: number
  onChange: (patch: { sizeMode: SizeMode; size: number }) => void
}) {
  return (
    <div className="text-xs text-mist">
      Size
      <div className="mt-1 flex gap-3">
        <button className={mode === 'percent' ? 'text-white' : 'text-mist hover:text-white'} onClick={() => onChange({ sizeMode: 'percent', size: mode === 'percent' ? size : 100 })}>%</button>
        <button className={mode === 'quote' ? 'text-white' : 'text-mist hover:text-white'} onClick={() => onChange({ sizeMode: 'quote', size: mode === 'quote' ? size : 100 })}>USDT</button>
      </div>
      {mode === 'percent' && (
        <div className="mt-2 grid grid-cols-4 gap-1">
          {[25, 50, 75, 100].map((pct) => (
            <button
              key={pct}
              type="button"
              className={`h-7 w-full rounded-md border text-xs ${size === pct ? 'border-white text-white' : 'border-ink-700 text-mist hover:text-white'}`}
              onClick={() => onChange({ sizeMode: 'percent', size: pct })}
            >
              {pct}%
            </button>
          ))}
        </div>
      )}
      <NumberField label={mode === 'percent' ? 'Percent' : 'USDT'} value={size} step={mode === 'percent' ? '1' : '0.01'} onChange={(next) => onChange({ sizeMode: mode, size: next })} />
    </div>
  )
}

function RepeatFields({
  repeat,
  limit,
  onRepeat,
  onLimit,
}: {
  repeat: boolean
  limit: number | null | undefined
  onRepeat: (repeat: boolean) => void
  onLimit: (limit: number | null) => void
}) {
  return (
    <div className="text-xs text-mist">
      Repeat
      <div className="mt-1 flex gap-3">
        <button className={!repeat ? 'text-white' : 'text-mist hover:text-white'} onClick={() => onRepeat(false)}>Once</button>
        <button className={repeat ? 'text-white' : 'text-mist hover:text-white'} onClick={() => onRepeat(true)}>Each signal</button>
      </div>
      <label className="mt-2 block">
        Max
        <Input
          className="mt-1"
          type="number"
          min={1}
          step="1"
          placeholder="∞"
          value={limit ?? ''}
          onChange={(event) => {
            const raw = event.target.value
            if (raw === '') {
              onLimit(null)
              return
            }
            const next = Math.floor(Number(raw))
            onLimit(Number.isFinite(next) && next >= 1 ? next : null)
          }}
        />
      </label>
    </div>
  )
}

function CloseScope({ scope, onScope }: { scope: 'position' | 'lot'; onScope: (scope: 'position' | 'lot') => void }) {
  return (
    <div className="text-xs leading-5 text-mist">
      Close
      <div className="mt-1 flex gap-3">
        <button className={scope === 'lot' ? 'text-white' : 'text-mist hover:text-white'} onClick={() => onScope('lot')}>One trade</button>
        <button className={scope === 'position' ? 'text-white' : 'text-mist hover:text-white'} onClick={() => onScope('position')}>Position</button>
      </div>
      <p className="mt-2">One trade closes the oldest open trade and leaves the rest. Position closes every open trade on that side together.</p>
      <p className="mt-2">Connect an indicator with a threshold, a comparison, or PnL. A short is closed by a Buy.</p>
    </div>
  )
}

function ScopePercent({
  scope,
  percent,
  note,
  onScope,
  onPercent,
}: {
  scope: 'position' | 'lot'
  percent: number
  note: string
  onScope: (scope: 'position' | 'lot') => void
  onPercent: (value: number) => void
}) {
  return (
    <div className="text-xs text-mist">
      Scope
      <div className="mt-1 flex gap-3">
        <button className={scope === 'lot' ? 'text-white' : 'text-mist hover:text-white'} onClick={() => onScope('lot')}>Lot</button>
        <button className={scope === 'position' ? 'text-white' : 'text-mist hover:text-white'} onClick={() => onScope('position')}>Position</button>
      </div>
      <NumberField label="Percent" value={percent} step="0.1" signed onChange={onPercent} />
      <p className="mt-2 leading-5">{note}</p>
    </div>
  )
}

function NumberField({
  label,
  value,
  onChange,
  step = '1',
  signed = false,
}: {
  label: string
  value: number
  onChange: (value: number) => void
  step?: string
  signed?: boolean
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = draft ?? (Number.isFinite(value) ? String(value) : '')
  return (
    <label className="block text-xs text-mist">
      {label}
      <Input
        className="mt-1"
        type={signed ? 'text' : 'number'}
        inputMode="decimal"
        step={signed ? undefined : step}
        value={shown}
        onFocus={() => {
          if (signed) setDraft(Number.isFinite(value) ? String(value) : '')
        }}
        onBlur={() => setDraft(null)}
        onChange={(event) => {
          const raw = event.target.value
          if (!signed) {
            onChange(Number(raw))
            return
          }
          if (!/^-?\d*\.?\d*$/.test(raw)) return
          setDraft(raw)
          if (raw === '' || raw === '-' || raw === '.' || raw === '-.') return
          const next = Number(raw)
          if (Number.isFinite(next)) onChange(next)
        }}
      />
    </label>
  )
}

function OrderTicket({
  node,
  busy,
  compiled,
  processorNote,
  processorError,
  onSave,
  onDemo,
  onTapeout,
  onPublish,
  onVerify,
  demoPending,
  tapePending,
  publishPending,
  verifyPending,
}: {
  node: StrategyFlowNode | null
  busy: boolean
  compiled: ReturnType<typeof compileGraph>
  processorNote: string | null
  processorError: boolean
  onSave: () => void
  onDemo: () => void
  onTapeout: () => void
  onPublish: () => void
  onVerify: () => void
  demoPending: boolean
  tapePending: boolean
  publishPending: boolean
  verifyPending: boolean
}) {
  const settings = useBuilderStore((state) => state.settings)
  const setSettings = useBuilderStore((state) => state.setSettings)
  const processorAddress = useBuilderStore((state) => state.processorAddress)
  const setProcessorAddress = useBuilderStore((state) => state.setProcessorAddress)
  const circuitId = useBuilderStore((state) => state.circuitId)
  const reset = useBuilderStore((state) => state.reset)
  const removeSelected = useBuilderStore((state) => state.removeSelected)
  const [tab, setTab] = useState<'block' | 'backtest'>('backtest')
  const selectedId = node?.id ?? null
  const previousId = useRef(selectedId)
  useEffect(() => {
    if (selectedId && selectedId !== previousId.current) setTab('block')
    previousId.current = selectedId
  }, [selectedId])

  return (
    <aside className="flex w-full shrink-0 flex-col border-t border-ink-700 lg:w-[340px] lg:border-l lg:border-t-0">
      <div className="flex h-10 shrink-0 items-center gap-4 border-b border-ink-700 px-4 text-sm">
        <button className={tab === 'block' ? 'border-b-2 border-white pb-2 pt-2 text-white' : 'text-mist'} onClick={() => setTab('block')}>Block</button>
        <button className={tab === 'backtest' ? 'border-b-2 border-white pb-2 pt-2 text-white' : 'text-mist'} onClick={() => setTab('backtest')}>Backtest</button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto px-4 py-3">
        {tab === 'block' && node && (
          <BlockSettings
            key={node.id}
            node={node}
          />
        )}
        {tab === 'backtest' && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Capital, USDT">
                <Input type="number" value={settings.initialCapital} onChange={(event) => setSettings({ initialCapital: Number(event.target.value) })} />
              </Field>
              <Field label="History, days">
                <Input type="number" value={settings.lookbackDays} onChange={(event) => setSettings({ lookbackDays: Number(event.target.value), startTime: null, endTime: null })} />
              </Field>
            </div>
            <Field label="Fee %">
              <Input type="number" step="0.01" value={round(settings.feeRate * 100)} onChange={(event) => setSettings({ feeRate: Number(event.target.value) / 100 })} />
              {settings.venue === 'uniswap' && <p className="mt-1">Charged on the buy and the sell. Match it to the pool swap fee, usually 0.05% or 0.3%.</p>}
            </Field>
            <Button variant="buy" className="h-10 w-full text-base" disabled={busy} onClick={onDemo}>
              {demoPending ? 'Running…' : 'Backtest Demo'}
            </Button>
            <div className="space-y-3 border-t border-ink-700 pt-3">
              <Field label="Processor">
                <Input className="font-mono text-xs" value={processorAddress} placeholder="0x…" onChange={(event) => setProcessorAddress(event.target.value.trim())} />
              </Field>
              {processorNote && <p className={`text-xs ${processorError ? 'text-sell' : 'text-mist'}`}>{processorNote}</p>}
              <Field label="Circuit id">
                <Input className="font-mono text-xs" value={circuitId ?? ''} onChange={(event) => useBuilderStore.setState({ circuitId: event.target.value || null })} />
              </Field>
              {compiled.ok ? (
                <p className="text-xs text-mist">{compiled.circuit.gateCount} NAND gates burned on tape-out · {compiled.circuit.nIn} in · {compiled.circuit.nOut} out</p>
              ) : (
                <ul className="space-y-1 text-xs text-sell">
                  {compiled.errors.slice(0, 3).map((item) => <li key={item}>{item}</li>)}
                </ul>
              )}
              <div className="flex gap-3 text-xs">
                <button className="text-white hover:text-mist" disabled={busy || !compiled.ok} onClick={onPublish}>{publishPending ? 'Publishing…' : 'Tape out'}</button>
                <button className="text-mist hover:text-white" disabled={verifyPending} onClick={onVerify}>{verifyPending ? 'Checking…' : 'Verify'}</button>
              </div>
              <Button variant="outline" className="h-10 w-full rounded-md text-base" disabled={busy} onClick={onTapeout}>
                {tapePending ? 'Calling X Layer…' : 'Backtest TapeOut'}
              </Button>
            </div>
          </>
        )}
      </div>
      <div className="shrink-0 border-t border-ink-700 p-4">
        <div className="flex items-center justify-between text-xs">
          <button className="text-white hover:text-mist" disabled={busy} onClick={onSave}>Save</button>
          <button className="text-mist hover:text-white" onClick={removeSelected}>Delete</button>
          <button className="text-sell hover:text-white" onClick={reset}>Clear</button>
        </div>
      </div>
    </aside>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="text-xs text-mist">
      <div>{label}</div>
      <div className="mt-1">{children}</div>
    </div>
  )
}

function validConnection(
  connection: Connection | Edge,
  nodes: StrategyFlowNode[],
  edges: Edge[],
) {
  const source = nodes.find(
    (node) => node.id === connection.source
  )

  const target = nodes.find(
    (node) => node.id === connection.target
  )

  if (!source || !target) return false

  return connectionError(
    toFlowNode(source),
    toFlowNode(target),
    connection.targetHandle ?? null,
    toFlowEdges(edges),
    toFlowNodes(nodes),
    connection.sourceHandle,
  ) === null
}

function toFlowNode(node: StrategyFlowNode): FlowNode {
  return { id: node.id, type: node.type as BlockType, position: node.position, data: node.data }
}

function toFlowNodes(nodes: StrategyFlowNode[]): FlowNode[] {
  return nodes.map(toFlowNode)
}

function toFlowEdges(edges: Edge[]): FlowEdge[] {
  return edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.sourceHandle,
    targetHandle: edge.targetHandle,
  }))
}

function round(value: number) {
  return Math.round(value * 1000) / 1000
}
