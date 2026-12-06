import { z } from 'zod'
import { BLOCK_TYPES, INTERVALS, VENUES, okxInstId } from '@tapelab/strategy-core'

const venueSchema = z.preprocess(
  (value) => (value == null || value === '' || value === 'binance' ? 'okx' : value),
  z.enum(VENUES),
)

export const settingsSchema = z.object({
  venue: venueSchema,
  symbol: z.string().trim().min(2).max(80),
  symbolLabel: z.string().trim().max(80).nullable().optional(),
  interval: z.enum(INTERVALS),
  initialCapital: z.number().positive().max(1_000_000_000),
  feeRate: z.number().min(0).max(0.05),
  positionSize: z.number().gt(0).max(1),
  lookbackDays: z.number().int().min(1).max(365),
  startTime: z.number().int().positive().nullable().optional(),
  endTime: z.number().int().positive().nullable().optional(),
}).transform((settings) => {
  if (settings.venue !== 'okx') return settings
  const instId = okxInstId(settings.symbol)
  return instId ? { ...settings, symbol: instId } : settings
})

export const graphSchema = z.object({
  nodes: z.array(z.object({
    id: z.string().min(1),
    type: z.enum(BLOCK_TYPES),
    position: z.object({ x: z.number(), y: z.number() }),
    data: z.object({
      period: z.number().optional(),
      fast: z.number().optional(),
      slow: z.number().optional(),
      signalPeriod: z.number().optional(),
      operator: z.enum(['GREATER_THAN', 'LESS_THAN', 'CROSSES_ABOVE', 'CROSSES_BELOW', 'EQUALS']).nullable().optional(),
      value: z.number().optional(),
      interval: z.enum(INTERVALS).optional(),
      sizeMode: z.enum(['percent', 'quote']).optional(),
      size: z.number().optional(),
      repeat: z.boolean().optional(),
      repeatLimit: z.number().int().positive().nullable().optional(),
      pnlScope: z.enum(['position', 'lot']).optional(),
    }),
  })).max(80),
  edges: z.array(z.object({
    id: z.string().min(1),
    source: z.string(),
    target: z.string(),
    sourceHandle: z.string().nullable().optional(),
    targetHandle: z.string().nullable().optional(),
  })).max(160),
})

export const strategyBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
  graph: graphSchema,
  settings: settingsSchema,
  processorAddress: z.string().trim().optional().nullable(),
  circuitId: z.string().trim().regex(/^\d+$/).optional().nullable(),
})

export const backtestBodySchema = z.object({
  mode: z.enum(['demo', 'tapeout']),
  settings: settingsSchema.optional(),
})

export function rangeFromSettings(settings: z.infer<typeof settingsSchema>, now = Date.now()) {
  const end = settings.endTime ?? now
  const start = settings.startTime ?? end - settings.lookbackDays * 24 * 60 * 60 * 1000
  if (start >= end) {
    throw Object.assign(new Error('The backtest start must be earlier than the end.'), { status: 400 })
  }
  return { start, end }
}
