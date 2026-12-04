import { describe, expect, it } from 'vitest'
import { BinanceDataProvider } from './binance'

describe('Binance data provider', () => {
  it('loads public BTCUSDT candles without an API key', async () => {
    const provider = new BinanceDataProvider()
    const end = Date.now()
    const start = end - 6 * 60 * 60 * 1000
    const candles = await provider.getKlines({
      symbol: 'BTCUSDT',
      interval: '1h',
      startTime: start,
      endTime: end,
    })
    expect(candles.length).toBeGreaterThan(1)
    for (const candle of candles) {
      expect(candle.high).toBeGreaterThanOrEqual(candle.low)
      expect(candle.high).toBeGreaterThanOrEqual(candle.open)
      expect(candle.high).toBeGreaterThanOrEqual(candle.close)
      expect(candle.volume).toBeGreaterThan(0)
      expect(candle.time).toBeGreaterThan(start - 60_000)
    }
  })
})
