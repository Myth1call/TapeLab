import { Prisma, PrismaClient } from '@prisma/client'
import { DEFAULT_SETTINGS, compileGraph, rsiMeanReversionGraph } from '@tapelab/strategy-core'

export const prisma = new PrismaClient()

function json(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
}

export async function seedExampleStrategy() {
  const existing = await prisma.strategy.count()
  if (existing > 0) return
  const graph = rsiMeanReversionGraph()
  const compiled = compileGraph(graph.nodes, graph.edges, 'RSI Mean Reversion')
  if (!compiled.ok) throw new Error(compiled.errors.join(' '))
  await prisma.strategy.create({
    data: {
      name: compiled.ir.name,
      ir: json(compiled.ir),
      graph: json(graph),
      settings: json(DEFAULT_SETTINGS),
      summary: json(compiled.summary),
      netlist: compiled.circuit.netlistHex,
      nIn: compiled.circuit.nIn,
      nOut: compiled.circuit.nOut,
      gateCount: compiled.circuit.gateCount,
    },
  })
}
