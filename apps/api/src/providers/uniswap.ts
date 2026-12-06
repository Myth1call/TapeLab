import type { Candle, Interval } from '@tapelab/strategy-core'
import type { DataProvider, KlineRequest } from './types'
import { MarketDataError } from './types'

const GECKO = 'https://api.geckoterminal.com/api/v2'
const PAGE = 1000
const CACHE_MS = 60_000

const pageCache = new Map<string, { at: number; body: { data?: { attributes?: { ohlcv_list?: OhlcvRow[] } } } }>()

const BARS: Record<Interval, { timeframe: 'minute' | 'hour' | 'day'; aggregate: number }> = {
  '15m': { timeframe: 'minute', aggregate: 15 },
  '1h': { timeframe: 'hour', aggregate: 1 },
  '4h': { timeframe: 'hour', aggregate: 4 },
  '1d': { timeframe: 'day', aggregate: 1 },
}

type OhlcvRow = [number, number, number, number, number, number]

export function parsePoolSymbol(symbol: string): { network: string; pool: string } {
  const [network, pool] = symbol.split(':')
  if (!network || !/^0x[a-fA-F0-9]{40}$/.test(pool ?? '')) {
    throw new MarketDataError(`Unknown Uniswap pool ${symbol}`, 400)
  }
  return { network, pool: pool.toLowerCase() }
}

export function candlesFromOhlcv(rows: OhlcvRow[], startTime: number, endTime: number): Candle[] {
  return rows
    .map(([seconds, open, high, low, close, volume]) => ({
      time: seconds * 1000,
      open,
      high,
      low,
      close,
      volume,
    }))
    .filter((candle) => candle.time >= startTime && candle.time <= endTime)
    .sort((a, b) => a.time - b.time)
}

export class UniswapDataProvider implements DataProvider {
  id = 'uniswap'

  async getKlines(request: KlineRequest): Promise<Candle[]> {
    const { network, pool } = parsePoolSymbol(request.symbol)
    const bar = BARS[request.interval]
    const candles: Candle[] = []
    let before = Math.floor(request.endTime / 1000)
    for (let page = 0; page < 6; page += 1) {
      if (page > 0) await sleep(400)
      const url = `${GECKO}/networks/${network}/pools/${pool}/ohlcv/${bar.timeframe}?aggregate=${bar.aggregate}&limit=${PAGE}&before_timestamp=${before}&currency=usd`
      const body = await fetchGecko(url)
      const rows = body.data?.attributes?.ohlcv_list ?? []
      if (rows.length === 0) break
      candles.push(...candlesFromOhlcv(rows, request.startTime, request.endTime))
      const oldest = Math.min(...rows.map((row) => row[0]))
      if (oldest * 1000 <= request.startTime || oldest >= before) break
      before = oldest
    }
    const unique = new Map(candles.map((candle) => [candle.time, candle]))
    return [...unique.values()].sort((a, b) => a.time - b.time)
  }
}

async function fetchGecko(url: string) {
  const cached = pageCache.get(url)
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.body
  let lastStatus = 429
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch(url, { headers: { accept: 'application/json;version=20230203' } })
    if (response.status === 429 || response.status >= 500) {
      lastStatus = response.status
      await sleep(retryDelay(response.headers.get('retry-after'), attempt))
      continue
    }
    if (!response.ok) throw new MarketDataError(`Uniswap pool data returned ${response.status}`)
    const body = await response.json() as { data?: { attributes?: { ohlcv_list?: OhlcvRow[] } } }
    pageCache.set(url, { at: Date.now(), body })
    return body
  }
  throw new MarketDataError(
    lastStatus === 429
      ? 'The Uniswap price feed is rate limited. Wait a minute and run the backtest again.'
      : `Uniswap pool data returned ${lastStatus}`,
    lastStatus === 429 ? 429 : 502,
  )
}

export function retryDelay(retryAfter: string | null, attempt: number): number {
  const header = retryAfter == null ? Number.NaN : Number(retryAfter)
  if (Number.isFinite(header) && header >= 0) return Math.min(header * 1000, 15_000)
  return 1000 * 2 ** attempt
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
