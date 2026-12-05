import { blockSubtitle, blockTitle, type BlockParams, type BlockType } from '@tapelab/strategy-core'
import { Handle, Position } from '@xyflow/react'

const tone: Record<string, string> = {
  rsi: 'border-sky-400/50',
  sma: 'border-sky-400/50',
  ema: 'border-sky-400/50',
  macd: 'border-sky-400/50',
  priceChange: 'border-sky-400/50',
  volume: 'border-sky-400/50',
  price: 'border-sky-400/50',
  pnl: 'border-tape/60',
  takeProfit: 'border-buy/70',
  stopLoss: 'border-sell/70',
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

const conditions = new Set(['gt', 'lt', 'crossAbove', 'crossBelow', 'eq'])
const logic = new Set(['and', 'or', 'not'])
const actions = new Set(['buy', 'sell', 'hold'])

export function StrategyNode({ type, data, selected }: { type?: string; data: BlockParams; selected?: boolean }) {
  const block = (type ?? 'price') as BlockType
  const exits = block === 'takeProfit' || block === 'stopLoss'
  const series = block !== 'pnl' && !exits && !data.operator && !conditions.has(block) && !logic.has(block) && !actions.has(block)
  const booleanOut = Boolean(data.operator) || conditions.has(block) || logic.has(block) || block === 'pnl'
  const subtitle = blockSubtitle(block, data)
  return (
    <div className={`min-w-[156px] rounded-md border bg-black px-3 py-2 ${tone[block] ?? 'border-ink-700'} ${selected ? 'ring-1 ring-white' : ''}`}>
      {conditions.has(block) && (
        <>
          <Handle id="a" type="target" position={Position.Left} style={{ top: 18 }} className="!h-2.5 !w-2.5 !border-0 !bg-sky-300" />
          <Handle id="b" type="target" position={Position.Left} style={{ top: 40 }} className="!h-2.5 !w-2.5 !border-0 !bg-tape" />
        </>
      )}
      {(logic.has(block) || actions.has(block) || exits) && (
        <Handle id="in" type="target" position={Position.Left} className="!h-2.5 !w-2.5 !border-0 !bg-violet-300" />
      )}
      <div className="text-sm font-semibold">{blockTitle(block)}</div>
      {subtitle && <div className="font-mono text-[11px] text-mist">{subtitle}</div>}
      {(series || booleanOut) && <Handle id="out" type="source" position={Position.Right} className="!h-2.5 !w-2.5 !border-0 !bg-white" />}
    </div>
  )
}
