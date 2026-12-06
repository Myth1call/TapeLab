import 'dotenv/config'
import { serve } from '@hono/node-server'
import { compileGraph, finestInterval, resolveMarket, seriesIntervals, type FlowEdge, type FlowNode, type Interval } from '@tapelab/strategy-core'
import {
  XLAYER_FACTORY,
  createXLayerClient,
  factoryAbi,
  processorAbi,
  readCircuit,
  readProcessorFee,
  tapeoutCalldata,
} from '@tapelab/tapeout'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import type { Hex } from 'viem'
import { getAddress } from 'viem'
import { Prisma } from '@prisma/client'
import { prisma, seedExampleStrategy } from './db'
import { backtestBodySchema, graphSchema, rangeFromSettings, settingsSchema, strategyBodySchema } from './http'
import { getDataProvider } from './providers/okx'
import { poolsFromSearch } from './providers/poolSearch'
import { MarketDataError } from './providers/types'
import { BacktestError, simulateStrategy } from './services/runBacktest'

const app = new Hono()
const client = createXLayerClient()
let probeCache: { at: number; body: unknown } | null = null

app.use('*', cors())

app.get('/api/health', (c) => c.json({ ok: true, service: 'tapelab-api' }))

app.get('/api/tapeout/status', async (c) => {
  if (probeCache && Date.now() - probeCache.at < 15_000) return c.json(probeCache.body)
  try {
    const [blockNumber, cpuCount] = await Promise.all([
      client.getBlockNumber(),
      client.readContract({ address: XLAYER_FACTORY, abi: factoryAbi, functionName: 'cpuCount' }),
    ])
    const body = { blockNumber: blockNumber.toString(), cpuCount: cpuCount.toString() }
    probeCache = { at: Date.now(), body }
    return c.json(body)
  } catch (error) {
    return c.json({ error: 'PROBE_FAILED', message: error instanceof Error ? error.message : 'Probe failed' }, 502)
  }
})

app.get('/api/tapeout/processor', async (c) => {
  const address = c.req.query('address') ?? ''
  try {
    const processor = getAddress(address)
    const [isCpu, fee] = await Promise.all([
      client.readContract({ address: XLAYER_FACTORY, abi: factoryAbi, functionName: 'isCPU', args: [processor] }),
      readProcessorFee(client, processor),
    ])
    const nextId = isCpu
      ? await client.readContract({
          address: processor,
          abi: processorAbi,
          functionName: 'nextId',
        })
      : null
    return c.json({
      address: processor,
      isCpu,
      nextId: nextId?.toString() ?? null,
      tapeoutFeeWei: fee.toString(),
      chainId: 196,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Processor lookup failed'
    return c.json({ error: 'PROCESSOR', message }, 400)
  }
})

const poolSearchCache = new Map<string, { at: number; hits: ReturnType<typeof poolsFromSearch> }>()

app.get('/api/pools/search', async (c) => {
  const query = (c.req.query('q') ?? '').trim().slice(0, 40)
  if (query.length < 2) return c.json([])
  const key = query.toLowerCase()
  const cached = poolSearchCache.get(key)
  if (cached && Date.now() - cached.at < 30_000) return c.json(cached.hits)
  const response = await fetch(`https://api.geckoterminal.com/api/v2/search/pools?query=${encodeURIComponent(query)}`, {
    headers: { accept: 'application/json;version=20230203' },
  })
  if (response.status === 429) return c.json({ error: 'BUSY', message: 'Pool search is busy. Try again in a minute.' }, 429)
  if (!response.ok) return c.json({ error: 'MARKET_DATA', message: `Pool search returned ${response.status}` }, 502)
  const hits = poolsFromSearch(await response.json())
  poolSearchCache.set(key, { at: Date.now(), hits })
  return c.json(hits)
})

app.get('/api/stats', async (c) => {
  const [strategies, backtests] = await Promise.all([prisma.strategy.count(), prisma.backtest.count()])
  return c.json({ strategies, backtests })
})

app.get('/api/strategies', async (c) => {
  const strategies = await prisma.strategy.findMany({
    orderBy: { updatedAt: 'desc' },
    include: { _count: { select: { backtests: true } } },
  })
  return c.json(strategies.map(presentStrategy))
})

app.get('/api/strategies/:id', async (c) => {
  const strategy = await prisma.strategy.findUnique({ where: { id: c.req.param('id') } })
  if (!strategy) return c.json({ error: 'NOT_FOUND', message: 'Strategy not found' }, 404)
  return c.json(presentStrategy(strategy))
})

app.post('/api/strategies', async (c) => {
  const parsed = strategyBodySchema.safeParse(await c.req.json())
  if (!parsed.success) return c.json({ error: 'INVALID', message: 'Check the strategy fields', details: parsed.error.flatten() }, 400)
  const compiled = compileIncoming(parsed.data.name, parsed.data.graph, parsed.data.settings.interval)
  if (!compiled.ok) return c.json({ error: 'INVALID_STRATEGY', message: compiled.errors[0], details: compiled.errors }, 400)
  const created = await prisma.strategy.create({
    data: strategyData(parsed.data, compiled),
  })
  return c.json(presentStrategy(created), 201)
})

app.put('/api/strategies/:id', async (c) => {
  const current = await prisma.strategy.findUnique({ where: { id: c.req.param('id') } })
  if (!current) return c.json({ error: 'NOT_FOUND', message: 'Strategy not found' }, 404)
  const parsed = strategyBodySchema.safeParse(await c.req.json())
  if (!parsed.success) return c.json({ error: 'INVALID', message: 'Check the strategy fields', details: parsed.error.flatten() }, 400)
  const compiled = compileIncoming(parsed.data.name, parsed.data.graph, parsed.data.settings.interval)
  if (!compiled.ok) return c.json({ error: 'INVALID_STRATEGY', message: compiled.errors[0], details: compiled.errors }, 400)
  const netlistChanged = current.netlist.toLowerCase() !== compiled.circuit.netlistHex.toLowerCase()
  const processorAddress = parsed.data.processorAddress ? safeAddress(parsed.data.processorAddress) : null
  if (parsed.data.processorAddress && !processorAddress) {
    return c.json({ error: 'INVALID', message: 'Processor address is not a valid address' }, 400)
  }
  const updated = await prisma.strategy.update({
    where: { id: current.id },
    data: {
      ...strategyData(parsed.data, compiled),
      circuitId: netlistChanged ? null : parsed.data.circuitId ?? current.circuitId,
      processorAddress: netlistChanged ? processorAddress : processorAddress ?? current.processorAddress,
      chainId: netlistChanged ? null : current.chainId,
    },
  })
  return c.json(presentStrategy(updated))
})

app.delete('/api/strategies/:id', async (c) => {
  const current = await prisma.strategy.findUnique({ where: { id: c.req.param('id') } })
  if (!current) return c.json({ error: 'NOT_FOUND', message: 'Strategy not found' }, 404)
  await prisma.strategy.delete({ where: { id: current.id } })
  return c.json({ ok: true })
})

app.post('/api/strategies/:id/publish-result', async (c) => {
  const current = await prisma.strategy.findUnique({ where: { id: c.req.param('id') } })
  if (!current) return c.json({ error: 'NOT_FOUND', message: 'Strategy not found' }, 404)
  const body = (await c.req.json()) as { processorAddress?: string; circuitId?: string; txHash?: string }
  if (!body.processorAddress || !body.circuitId) {
    return c.json({ error: 'INVALID', message: 'Processor and circuit id are required' }, 400)
  }
  try {
    const chain = await readCircuit(client, body.processorAddress, body.circuitId)
    if (chain.netlist.toLowerCase() !== current.netlist.toLowerCase()) {
      return c.json({
        error: 'NETLIST_MISMATCH',
        message: 'That circuit id does not contain this strategy netlist.',
      }, 409)
    }
    const updated = await prisma.strategy.update({
      where: { id: current.id },
      data: {
        processorAddress: chain.processor,
        circuitId: chain.id,
        chainId: 196,
      },
    })
    return c.json({ ...presentStrategy(updated), txHash: body.txHash ?? null, blockNumber: chain.blockNumber })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not confirm the circuit'
    return c.json({ error: 'CHAIN', message }, 502)
  }
})

app.post('/api/strategies/:id/backtest', async (c) => {
  const current = await prisma.strategy.findUnique({ where: { id: c.req.param('id') } })
  if (!current) return c.json({ error: 'NOT_FOUND', message: 'Strategy not found' }, 404)
  const parsed = backtestBodySchema.safeParse(await c.req.json())
  if (!parsed.success) return c.json({ error: 'INVALID', message: 'Check the backtest settings', details: parsed.error.flatten() }, 400)
  const settingsResult = settingsSchema.safeParse(parsed.data.settings ?? current.settings)
  if (!settingsResult.success) return c.json({ error: 'INVALID', message: 'Strategy settings are invalid' }, 400)
  const compiled = compileGraph(graphOf(current.graph).nodes, graphOf(current.graph).edges, current.name, settingsResult.data.interval)
  if (!compiled.ok) return c.json({ error: 'INVALID_STRATEGY', message: compiled.errors[0], details: compiled.errors }, 400)
  let start: number
  let end: number
  try {
    const range = rangeFromSettings(settingsResult.data)
    start = range.start
    end = range.end
  } catch (error) {
    return c.json({ error: 'RANGE', message: error instanceof Error ? error.message : 'Bad range' }, 400)
  }
  try {
    const intervals = seriesIntervals(compiled.ir)
    const clock = finestInterval(intervals, settingsResult.data.interval)
    const needed = intervals.length > 0 ? intervals : [clock]
    const market = resolveMarket(settingsResult.data.venue, settingsResult.data.symbol)
    if (!market) {
      return c.json({ error: 'MARKET_DATA', message: `Unknown market ${settingsResult.data.symbol}` }, 400)
    }
    const provider = getDataProvider(settingsResult.data.venue)
    const loaded: [Interval, Awaited<ReturnType<typeof provider.getKlines>>][] = []
    for (const interval of needed) {
      loaded.push([interval, await provider.getKlines({
        symbol: market.symbol,
        interval,
        startTime: start,
        endTime: end,
      })])
    }
    const byInterval = Object.fromEntries(loaded) as Partial<Record<Interval, (typeof loaded)[number][1]>>
    const candles = byInterval[clock] ?? []
    const result = await simulateStrategy({
      ir: compiled.ir,
      settings: settingsResult.data,
      candles,
      book: { byInterval, clockInterval: clock },
      mode: parsed.data.mode,
      netlistHex: compiled.circuit.netlistHex,
      nIn: compiled.circuit.nIn,
      nOut: compiled.circuit.nOut,
      gateCount: compiled.circuit.gateCount,
      processorAddress: current.processorAddress,
      circuitId: current.circuitId,
      client,
    })
    const saved = await prisma.backtest.create({
      data: {
        strategyId: current.id,
        mode: result.execution.mode,
        metrics: json(result.metrics),
        trades: json(result.trades),
        equity: json(result.equity),
        candles: json(resultCandles(candles)),
        fills: json(result.fills),
        execution: json({
          ...result.execution,
          symbol: settingsResult.data.symbolLabel || market.label,
          venue: settingsResult.data.venue,
          interval: clock,
          startTime: start,
          endTime: end,
          settings: settingsResult.data,
          txHash: null,
        }),
        summary: json(compiled.summary),
      },
    })
    await prisma.strategy.update({
      where: { id: current.id },
      data: { settings: settingsResult.data },
    })
    return c.json({ id: saved.id })
  } catch (error) {
    if (error instanceof BacktestError) {
      return c.json({ error: error.code, message: error.message, details: error.details ?? null }, error.status as 400)
    }
    if (error instanceof MarketDataError) {
      return c.json({ error: 'MARKET_DATA', message: error.message }, error.status === 400 ? 400 : 502)
    }
    console.error(error)
    return c.json({ error: 'BACKTEST', message: 'Backtest failed' }, 500)
  }
})

app.get('/api/backtests', async (c) => {
  const rows = await prisma.backtest.findMany({
    orderBy: { createdAt: 'desc' },
    take: 20,
    include: { strategy: { select: { name: true } } },
  })
  return c.json(rows.map((row) => ({
    id: row.id,
    strategyId: row.strategyId,
    strategyName: row.strategy.name,
    mode: row.mode,
    createdAt: row.createdAt,
    metrics: row.metrics,
    execution: row.execution,
  })))
})

app.get('/api/backtests/:id', async (c) => {
  const row = await prisma.backtest.findUnique({
    where: { id: c.req.param('id') },
    include: { strategy: true },
  })
  if (!row) return c.json({ error: 'NOT_FOUND', message: 'Backtest not found' }, 404)
  return c.json({
    ...row,
    strategy: presentStrategy(row.strategy),
  })
})

app.get('/api/tapeout/calldata', async (c) => {
  const id = c.req.query('strategyId')
  if (!id) return c.json({ error: 'INVALID', message: 'strategyId is required' }, 400)
  const strategy = await prisma.strategy.findUnique({ where: { id } })
  if (!strategy) return c.json({ error: 'NOT_FOUND', message: 'Strategy not found' }, 404)
  const processor = c.req.query('processor')
  if (!processor) return c.json({ error: 'INVALID', message: 'processor is required' }, 400)
  try {
    const address = getAddress(processor)
    const fee = await readProcessorFee(client, address)
    return c.json({
      processor: address,
      chainId: 196,
      feeWei: fee.toString(),
      nIn: strategy.nIn,
      nOut: strategy.nOut,
      gateCount: strategy.gateCount,
      netlist: strategy.netlist,
      calldata: tapeoutCalldata(strategy.netlist as Hex, strategy.nIn, strategy.nOut),
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not prepare tape-out'
    return c.json({ error: 'TAPEOUT', message }, 400)
  }
})

app.onError((error, c) => {
  console.error(error)
  return c.json({ error: 'INTERNAL', message: 'Request failed' }, 500)
})

function compileIncoming(name: string, graph: unknown, fallback: Interval) {
  const parsed = graphSchema.parse(graph)
  return compileGraph(parsed.nodes as FlowNode[], parsed.edges, name, fallback)
}

function strategyData(
  body: { name: string; graph: unknown; settings: unknown; processorAddress?: string | null },
  compiled: Extract<ReturnType<typeof compileGraph>, { ok: true }>,
) {
  return {
    name: body.name.trim(),
    ir: json(compiled.ir),
    graph: json(body.graph),
    settings: json(body.settings),
    summary: json(compiled.summary),
    netlist: compiled.circuit.netlistHex,
    nIn: compiled.circuit.nIn,
    nOut: compiled.circuit.nOut,
    gateCount: compiled.circuit.gateCount,
    processorAddress: body.processorAddress ? safeAddress(body.processorAddress) : null,
  }
}

function presentStrategy(strategy: {
  id: string
  name: string
  ir: unknown
  graph: unknown
  settings: unknown
  summary: unknown
  netlist: string
  nIn: number
  nOut: number
  gateCount: number
  circuitId: string | null
  processorAddress: string | null
  chainId: number | null
  createdAt: Date
  updatedAt: Date
  _count?: { backtests: number }
}) {
  return {
    id: strategy.id,
    name: strategy.name,
    ir: strategy.ir,
    graph: strategy.graph,
    settings: strategy.settings,
    summary: strategy.summary,
    netlist: strategy.netlist,
    nIn: strategy.nIn,
    nOut: strategy.nOut,
    gateCount: strategy.gateCount,
    circuitId: strategy.circuitId,
    processorAddress: strategy.processorAddress,
    chainId: strategy.chainId,
    createdAt: strategy.createdAt,
    updatedAt: strategy.updatedAt,
    backtestCount: strategy._count?.backtests ?? undefined,
  }
}

function graphOf(value: unknown): { nodes: FlowNode[]; edges: FlowEdge[] } {
  const parsed = graphSchema.parse(value)
  return { nodes: parsed.nodes, edges: parsed.edges }
}

function resultCandles(candles: { time: number; open: number; high: number; low: number; close: number }[]) {
  return candles.map((candle) => [candle.time, candle.open, candle.high, candle.low, candle.close])
}

function json(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
}

function safeAddress(value: string): string | null {
  try {
    return getAddress(value)
  } catch {
    return null
  }
}

const port = Number(process.env.PORT ?? 8787)

const bunRuntime = (globalThis as { Bun?: { serve(options: { port: number; fetch: typeof app.fetch }): void } }).Bun

async function main() {
  await seedExampleStrategy()
  console.log(`TapeLab API listening on http://localhost:${port}`)
  if (bunRuntime) bunRuntime.serve({ port, fetch: app.fetch })
  else serve({ fetch: app.fetch, port })
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

export default app
