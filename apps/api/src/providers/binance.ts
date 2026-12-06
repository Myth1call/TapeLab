import type { Candle, Interval } from '@tapelab/strategy-core'
import type { DataProvider, KlineRequest } from './types'
import { MarketDataError } from './types'
import { UniswapDataProvider } from './uniswap'

const INTERVAL_MS: Record<Interval, number> = {
  '15m': 15 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '4h': 4 * 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
}

export class BinanceError extends MarketDataError {
  constructor(message: string, status = 502) {
    super(message, status)
    this.name = 'BinanceError'
  }
}

export class BinanceDataProvider implements DataProvider {
  id = 'binance'

  constructor(private readonly endpoint = 'https://api.binance.com') {}

  async getKlines(request: KlineRequest): Promise<Candle[]> {
    const symbol = request.symbol.toUpperCase()
    if (!/^[A-Z0-9]{5,20}$/.test(symbol)) throw new BinanceError('Unsupported symbol', 400)
    const candles: Candle[] = []
    let cursor = request.startTime
    while (cursor < request.endTime) {
      const url = new URL('/api/v3/klines', this.endpoint)
      url.searchParams.set('symbol', symbol)
      url.searchParams.set('interval', request.interval)
      url.searchParams.set('startTime', String(cursor))
      url.searchParams.set('endTime', String(request.endTime))
      url.searchParams.set('limit', '1000')
      const batch = await this.fetchKlines(url)
      if (batch.length === 0) break
      for (const raw of batch) {
        if (!Array.isArray(raw)) throw new BinanceError('Unexpected kline row', 502)
        const row = raw as unknown[]
        const time = Number(row[0])
        if (candles.length > 0 && candles[candles.length - 1].time === time) continue
        candles.push({
          time,
          open: Number(row[1]),
          high: Number(row[2]),
          low: Number(row[3]),
          close: Number(row[4]),
          volume: Number(row[5]),
        })
      }
      const lastOpen = candles[candles.length - 1]?.time ?? cursor
      const next = lastOpen + INTERVAL_MS[request.interval]
      if (next <= cursor) break
      cursor = next
      if (batch.length < 1000) break
      await sleep(120)
    }
    return candles.filter((candle) => candle.time >= request.startTime && candle.time <= request.endTime)
  }

  private async fetchKlines(url: URL): Promise<unknown[]> {
    let lastError = 'Binance request failed'
    for (let attempt = 0; attempt < 4; attempt++) {
      const response = await fetch(url)
      if (response.status === 429 || response.status === 418 || response.status >= 500) {
        lastError = `Binance HTTP ${response.status}`
        await sleep(400 * 2 ** attempt)
        continue
      }
      const body: unknown = await response.json()
      if (!response.ok) {
        const message = isRecord(body) && typeof body.msg === 'string' ? body.msg : `Binance HTTP ${response.status}`
        throw new BinanceError(message, response.status)
      }
      if (!Array.isArray(body)) throw new BinanceError('Unexpected Binance payload', 502)
      return body
    }
    throw new BinanceError(lastError, 429)
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isRecord(value: unknown): value is { msg?: unknown } {
  return typeof value === 'object' && value !== null
}

const providers = new Map<string, DataProvider>([
  ['binance', new BinanceDataProvider()],
  ['uniswap', new UniswapDataProvider()],
])

export function getDataProvider(id = 'binance'): DataProvider {
  const provider = providers.get(id)
  if (!provider) throw new BinanceError(`Unknown data provider ${id}`, 400)
  return provider
}
