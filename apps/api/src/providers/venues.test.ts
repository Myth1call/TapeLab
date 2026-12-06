import { describe, expect, it } from 'vitest'
import { UniswapDataProvider, candlesFromOhlcv, parsePoolSymbol, retryDelay } from './uniswap'

describe('venue candles', () => {
  it('reads a Uniswap pool address', () => {
    expect(parsePoolSymbol('eth:0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640')).toEqual({
      network: 'eth',
      pool: '0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640',
    })
  })

  it('loads public WETH/USDC pool candles', async () => {
    const end = Date.now()
    const candles = await new UniswapDataProvider().getKlines({
      symbol: 'eth:0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640',
      interval: '1h',
      startTime: end - 6 * 60 * 60 * 1000,
      endTime: end,
    })
    expect(candles.length).toBeGreaterThan(1)
    expect(candles[0].time).toBeLessThan(candles[1].time)
    expect(candles[0].high).toBeGreaterThanOrEqual(candles[0].low)
  })

  it('waits out a rate limit before reading the pool', async () => {
    const original = globalThis.fetch
    let calls = 0
    globalThis.fetch = (async () => {
      calls += 1
      if (calls === 1) return new Response('rate', { status: 429, headers: { 'retry-after': '0' } })
      return new Response(JSON.stringify({
        data: { attributes: { ohlcv_list: [[1_700_000_000, 1, 2, 1, 2, 3]] } },
      }), { status: 200 })
    }) as typeof fetch
    try {
      const candles = await new UniswapDataProvider().getKlines({
        symbol: 'x-layer:0x6e18cebfb9c5bbcf127b97a6dab026e941fff6d5',
        interval: '1h',
        startTime: 1_700_000_000_000,
        endTime: 1_700_000_000_000,
      })
      expect(calls).toBe(2)
      expect(candles).toHaveLength(1)
      expect(retryDelay(null, 1)).toBe(2000)
    } finally {
      globalThis.fetch = original
    }
  })

  it('turns gecko rows into millisecond candles', () => {
    const candles = candlesFromOhlcv([[1_700_000_000, 10, 12, 9, 11, 4]], 0, 2_000_000_000_000)
    expect(candles[0]).toMatchObject({ time: 1_700_000_000_000, close: 11, volume: 4 })
  })
})
