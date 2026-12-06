import { LIMITS, okxInstId, type Candle, type Interval } from '@tapelab/strategy-core'
import type { DataProvider, KlineRequest } from './types'
import { MarketDataError } from './types'
import { UniswapDataProvider } from './uniswap'

const INTERVAL_MS: Record<Interval, number> = {
  '15m': 15 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '4h': 4 * 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
}

const BAR: Record<Interval, string> = {
  '15m': '15m',
  '1h': '1H',
  '4h': '4H',
  '1d': '1D',
}

const PAGE = 300

export class OkxError extends MarketDataError {
  constructor(message: string, status = 502) {
    super(message, status)
    this.name = 'OkxError'
  }
}

export function candlesFromOkx(rows: unknown): Candle[] {
  if (!Array.isArray(rows)) throw new OkxError('Unexpected OKX payload', 502)
  return rows.map((raw) => {
    if (!Array.isArray(raw) || raw.length < 6) throw new OkxError('Unexpected OKX candle', 502)
    const candle = {
      time: Number(raw[0]),
      open: Number(raw[1]),
      high: Number(raw[2]),
      low: Number(raw[3]),
      close: Number(raw[4]),
      volume: Number(raw[5]),
    }
    if (!Number.isFinite(candle.time) || !Number.isFinite(candle.close)) {
      throw new OkxError('Unexpected OKX candle', 502)
    }
    return candle
  })
}

export class OkxDataProvider implements DataProvider {
  id = 'okx'

  constructor(private readonly endpoint = 'https://www.okx.com') {}

  async getKlines(request: KlineRequest): Promise<Candle[]> {
    const instId = okxInstId(request.symbol)
    if (!instId) throw new OkxError('Unsupported symbol', 400)
    const byTime = new Map<number, Candle>()
    let after = request.endTime + 1
    const expected = Math.ceil(Math.max(0, request.endTime - request.startTime) / INTERVAL_MS[request.interval]) + 2
    const maxPages = Math.min(40, Math.ceil(expected / PAGE) + 1)
    for (let page = 0; page < maxPages; page++) {
      const url = new URL('/api/v5/market/history-candles', this.endpoint)
      url.searchParams.set('instId', instId)
      url.searchParams.set('bar', BAR[request.interval])
      url.searchParams.set('limit', String(PAGE))
      url.searchParams.set('after', String(after))
      const batch = candlesFromOkx(await this.fetchRows(url))
      if (batch.length === 0) break
      let oldest = Number.POSITIVE_INFINITY
      for (const candle of batch) {
        if (candle.time < oldest) oldest = candle.time
        if (candle.time >= request.startTime && candle.time <= request.endTime) byTime.set(candle.time, candle)
      }
      if (oldest <= request.startTime || batch.length < PAGE || byTime.size > LIMITS.maxCandles) break
      if (oldest >= after) break
      after = oldest
      await sleep(120)
    }
    return [...byTime.values()].sort((left, right) => left.time - right.time)
  }

  private async fetchRows(url: URL): Promise<unknown[]> {
    let lastError = 'OKX request failed'
    for (let attempt = 0; attempt < 4; attempt++) {
      const response = await fetch(url)
      if (response.status === 429 || response.status >= 500) {
        lastError = response.status === 429
          ? 'The OKX price feed is rate limited. Wait a minute and run the backtest again.'
          : `OKX HTTP ${response.status}`
        await sleep(400 * 2 ** attempt)
        continue
      }
      const body: unknown = await response.json().catch(() => null)
      if (!isRecord(body)) throw new OkxError('Unexpected OKX payload', 502)
      if (body.code === '50011') {
        lastError = 'The OKX price feed is rate limited. Wait a minute and run the backtest again.'
        await sleep(400 * 2 ** attempt)
        continue
      }
      if (body.code !== '0') {
        const message = typeof body.msg === 'string' && body.msg ? body.msg : 'OKX rejected the candle request'
        throw new OkxError(message, body.code === '51001' ? 400 : 502)
      }
      if (!Array.isArray(body.data)) throw new OkxError('Unexpected OKX payload', 502)
      return body.data
    }
    throw new OkxError(lastError, 429)
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isRecord(value: unknown): value is { code?: unknown; msg?: unknown; data?: unknown } {
  return typeof value === 'object' && value !== null
}

const providers = new Map<string, DataProvider>([
  ['okx', new OkxDataProvider()],
  ['uniswap', new UniswapDataProvider()],
])

export function getDataProvider(id = 'okx'): DataProvider {
  const provider = providers.get(id)
  if (!provider) throw new OkxError(`Unknown data provider ${id}`, 400)
  return provider
}
