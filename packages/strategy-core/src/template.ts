import type { FlowEdge, FlowNode, StrategyGraph } from './types'

/** RSI(14) < 30 AND Price > SMA(50) → BUY. RSI(14) > 70 → SELL. */
export function rsiMeanReversionGraph(): StrategyGraph {
  const nodes: FlowNode[] = [
    { id: 'rsi-buy', type: 'rsi', position: { x: 40, y: 70 }, data: { period: 14, operator: 'LESS_THAN', value: 30 } },
    { id: 'price', type: 'price', position: { x: 40, y: 250 }, data: {} },
    { id: 'sma', type: 'sma', position: { x: 40, y: 400 }, data: { period: 50, operator: null } },
    { id: 'gt', type: 'gt', position: { x: 320, y: 300 }, data: { value: 0 } },
    { id: 'and', type: 'and', position: { x: 580, y: 160 }, data: {} },
    { id: 'buy', type: 'buy', position: { x: 840, y: 150 }, data: {} },
    { id: 'rsi-sell', type: 'rsi', position: { x: 40, y: 560 }, data: { period: 14, operator: 'GREATER_THAN', value: 70 } },
    { id: 'sell', type: 'sell', position: { x: 840, y: 540 }, data: {} },
  ]
  const edges: FlowEdge[] = [
    { id: 'e1', source: 'rsi-buy', target: 'and', sourceHandle: 'out', targetHandle: 'in' },
    { id: 'e2', source: 'price', target: 'gt', sourceHandle: 'out', targetHandle: 'a' },
    { id: 'e3', source: 'sma', target: 'gt', sourceHandle: 'out', targetHandle: 'b' },
    { id: 'e4', source: 'gt', target: 'and', sourceHandle: 'out', targetHandle: 'in' },
    { id: 'e5', source: 'and', target: 'buy', sourceHandle: 'out', targetHandle: 'in' },
    { id: 'e6', source: 'rsi-sell', target: 'sell', sourceHandle: 'out', targetHandle: 'in' },
  ]
  return { nodes, edges }
}
