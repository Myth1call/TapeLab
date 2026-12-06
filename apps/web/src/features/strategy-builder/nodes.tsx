
import {
  blockSubtitle,
  blockTitle,
  type BlockParams,
  type BlockType,
} from '@tapelab/strategy-core'

import {
  Handle,
  Position,
  useUpdateNodeInternals,
} from '@xyflow/react'

import { useEffect } from 'react'
import { useBuilderStore } from '@/stores/builder'

const tone: Record<string, string> = {
  rsi: 'border-sky-400/50',
  sma: 'border-sky-400/50',
  ema: 'border-sky-400/50',
  macd: 'border-sky-400/50',
  priceChange: 'border-sky-400/50',
  volume: 'border-sky-400/50',
  price: 'border-sky-400/50',
  pnl: 'border-tape/60',
  gt: 'border-tape/60',
  lt: 'border-tape/60',
  crossAbove: 'border-tape/60',
  crossBelow: 'border-tape/60',
  eq: 'border-tape/60',
  and: 'border-violet-400/60',
  or: 'border-violet-400/60',
  not: 'border-violet-400/60',
  buy: 'border-buy/70',
  sell: 'border-sell/70',
  hold: 'border-mist/40',
}

const conditions = new Set([
  'gt',
  'lt',
  'crossAbove',
  'crossBelow',
  'eq',
])

const logic = new Set([
  'and',
  'or',
  'not',
])

const actions = new Set([
  'buy',
  'sell',
  'hold',
])

export function StrategyNode({
  id,
  type,
  data,
  selected,
}: {
  id: string
  type?: string
  data: BlockParams
  selected?: boolean
}) {
  const block = (type ?? 'price') as BlockType

  const isRsi = block === 'rsi'

  const updateNodeInternals =
    useUpdateNodeInternals()

  const hasLegacyEdge = useBuilderStore(
    (state) =>
      isRsi &&
      state.edges.some(
        (edge) =>
          edge.source === id &&
          (
            edge.sourceHandle == null ||
            edge.sourceHandle === 'out'
          ),
      ),
  )

  const showLegacy =
    isRsi &&
    (
      Boolean(data.operator) ||
      hasLegacyEdge
    )

  useEffect(() => {
    updateNodeInternals(id)
  }, [
    id,
    isRsi,
    showLegacy,
    updateNodeInternals,
  ])

  const series =
    block !== 'pnl' &&
    !data.operator &&
    !conditions.has(block) &&
    !logic.has(block) &&
    !actions.has(block)

  const booleanOut =
    Boolean(data.operator) ||
    conditions.has(block) ||
    logic.has(block) ||
    block === 'pnl'

  const subtitle =
    blockSubtitle(block, data)

  const overbought =
    data.overbought ?? 70

  const oversold =
    data.oversold ?? 30

  return (
    <div
      className={`
        relative
        ${isRsi ? 'min-w-[190px]' : 'min-w-[156px]'}
        rounded-md border bg-black px-3 py-2
        ${tone[block] ?? 'border-ink-700'}
        ${selected ? 'ring-1 ring-white' : ''}
      `}
    >
      {conditions.has(block) && (
        <>
          <Handle
            id="a"
            type="target"
            position={Position.Left}
            style={{ top: 18 }}
            className="!h-2.5 !w-2.5 !border-0 !bg-sky-300"
          />

          <Handle
            id="b"
            type="target"
            position={Position.Left}
            style={{ top: 40 }}
            className="!h-2.5 !w-2.5 !border-0 !bg-tape"
          />
        </>
      )}

      {(logic.has(block) ||
        actions.has(block)) && (
        <Handle
          id="in"
          type="target"
          position={Position.Left}
          className="!h-2.5 !w-2.5 !border-0 !bg-violet-300"
        />
      )}

      <div className="text-sm font-semibold">
        {blockTitle(block)}
      </div>

      {subtitle && (
        <div className="font-mono text-[11px] text-mist">
          {subtitle}
        </div>
      )}

      {isRsi ? (
        <div className="mt-3 space-y-1 border-t border-ink-700 pt-2">

          {/* Numerical RSI output */}
          <div className="relative -mx-3 py-1.5 pr-3 text-right">
            <span className="text-xs text-white">
              RSI
            </span>

            <Handle
              id="rsi"
              type="source"
              position={Position.Right}
              style={{ top: '50%' }}
              className="!h-2.5 !w-2.5 !border-0 !bg-sky-300"
            />
          </div>

          {/* Overbought output */}
          <div className="relative -mx-3 py-1.5 pr-3 text-right">
            <span className="text-xs text-white">
              Overbought &gt; {
                overbought >= 0
                  ? overbought
                  : '—'
              }
            </span>

            <Handle
              id="overbought"
              type="source"
              position={Position.Right}
              style={{ top: '50%' }}
              className="!h-2.5 !w-2.5 !border-0 !bg-amber-300"
            />
          </div>

          {/* Oversold output */}
          <div className="relative -mx-3 py-1.5 pr-3 text-right">
            <span className="text-xs text-white">
              Oversold &lt; {
                oversold >= 0
                  ? oversold
                  : '—'
              }
            </span>

            <Handle
              id="oversold"
              type="source"
              position={Position.Right}
              style={{ top: '50%' }}
              className="!h-2.5 !w-2.5 !border-0 !bg-amber-300"
            />
          </div>

          {/* Compatibility with old strategies */}
          {showLegacy && (
            <div className="relative -mx-3 py-1.5 pr-3 text-right">
              <span className="text-[11px] text-mist">
                Legacy output
              </span>

              <Handle
                id="out"
                type="source"
                position={Position.Right}
                style={{ top: '50%' }}
                className="!h-2.5 !w-2.5 !border-0 !bg-white"
              />
            </div>
          )}

        </div>
      ) : (
        (series || booleanOut) && (
          <Handle
            id="out"
            type="source"
            position={Position.Right}
            className="!h-2.5 !w-2.5 !border-0 !bg-white"
          />
        )
      )}
    </div>
  )
}
