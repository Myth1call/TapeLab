import {
  DEFAULT_SETTINGS,
  type BlockParams,
  type BlockType,
  type Interval,
  type StrategySettings,
  rsiMeanReversionGraph,
} from '@tapelab/strategy-core'
import { applyEdgeChanges, applyNodeChanges, type Edge, type Node, type OnEdgesChange, type OnNodesChange } from '@xyflow/react'
import { create } from 'zustand'
import type { StrategyRecord } from '@/lib/api'

const SERIES_BLOCKS = new Set<BlockType>(['rsi', 'sma', 'ema', 'macd', 'priceChange', 'volume', 'price'])

export type StrategyFlowNode = {
  id: string
  type: BlockType
  position: { x: number; y: number }
  data: BlockParams
  selected?: boolean
  dragging?: boolean
}

function withCandleInterval(nodes: StrategyFlowNode[], interval: Interval): StrategyFlowNode[] {
  return nodes.map((node) => {
    if (!SERIES_BLOCKS.has(node.type) || node.data.interval) return node
    return { ...node, data: { ...node.data, interval } }
  })
}

function withOrderSize(nodes: StrategyFlowNode[], positionSize: number): StrategyFlowNode[] {
  return nodes.map((node) => {
    if ((node.type !== 'buy' && node.type !== 'sell') || (node.data.sizeMode && node.data.size != null)) return node
    const percent = node.type === 'buy' ? Math.round(positionSize * 1000) / 10 : 100
    return { ...node, data: { ...node.data, sizeMode: 'percent', size: percent } }
  })
}

interface BuilderState {
  strategyId: string | null
  name: string
  nodes: StrategyFlowNode[]
  edges: Edge[]
  settings: StrategySettings
  processorAddress: string
  circuitId: string | null
  onNodesChange: (changes: Parameters<OnNodesChange>[0]) => void
  onEdgesChange: OnEdgesChange
  setName: (name: string) => void
  setSettings: (patch: Partial<StrategySettings>) => void
  setProcessorAddress: (value: string) => void
  addNode: (node: StrategyFlowNode) => void
  updateNodeData: (id: string, patch: Partial<BlockParams>) => void
  connect: (edge: Edge) => void
  load: (strategy: StrategyRecord) => void
  loadExample: () => void
  reset: () => void
  removeSelected: () => void
}

export const useBuilderStore = create<BuilderState>((set) => ({
  strategyId: null,
  name: 'Untitled strategy',
  nodes: [],
  edges: [],
  settings: DEFAULT_SETTINGS,
  processorAddress: '',
  circuitId: null,
  onNodesChange: (changes) =>
    set((state) => ({
      nodes: applyNodeChanges(changes as unknown as Parameters<typeof applyNodeChanges>[0], state.nodes as unknown as Node[]) as StrategyFlowNode[],
    })),
  onEdgesChange: (changes) => set((state) => ({ edges: applyEdgeChanges(changes, state.edges) })),
  setName: (name) => set({ name }),
  setSettings: (patch) => set((state) => ({ settings: { ...state.settings, ...patch } })),
  setProcessorAddress: (processorAddress) => set({ processorAddress }),
  addNode: (node) => set((state) => ({ nodes: [...state.nodes, node] })),
  updateNodeData: (id, patch) =>
    set((state) => ({
      nodes: state.nodes.map((node) => (node.id === id ? { ...node, data: { ...node.data, ...patch } } : node)),
    })),
  connect: (edge) => set((state) => ({ edges: [...state.edges, edge] })),
  load: (strategy) => {
    const graph = strategy.graph as { nodes: StrategyFlowNode[]; edges: Edge[] }
    set({
      strategyId: strategy.id,
      name: strategy.name,
      nodes: withOrderSize(withCandleInterval(graph.nodes ?? [], strategy.settings.interval), strategy.settings.positionSize),
      edges: graph.edges ?? [],
      settings: {
        ...DEFAULT_SETTINGS,
        ...strategy.settings,
        venue: strategy.settings.venue === 'uniswap' ? 'uniswap' : 'binance',
        symbol: strategy.settings.venue === 'binance' || strategy.settings.venue === 'uniswap' || strategy.settings.venue == null
          ? strategy.settings.symbol
          : DEFAULT_SETTINGS.symbol,
      },
      processorAddress: strategy.processorAddress ?? '',
      circuitId: strategy.circuitId,
    })
  },
  loadExample: () => {
    const graph = rsiMeanReversionGraph()
    set({
      strategyId: null,
      name: 'RSI Mean Reversion',
      nodes: withOrderSize(
        withCandleInterval(
          graph.nodes.map((node) => ({ ...node, data: node.data })),
          DEFAULT_SETTINGS.interval,
        ),
        DEFAULT_SETTINGS.positionSize,
      ),
      edges: graph.edges,
      circuitId: null,
      processorAddress: '',
      settings: DEFAULT_SETTINGS,
    })
  },
  reset: () =>
    set({
      strategyId: null,
      name: 'Untitled strategy',
      nodes: [],
      edges: [],
      settings: DEFAULT_SETTINGS,
      processorAddress: '',
      circuitId: null,
    }),
  removeSelected: () =>
    set((state) => ({
      nodes: state.nodes.filter((node) => !node.selected),
      edges: state.edges.filter((edge) => !edge.selected),
    })),
}))
