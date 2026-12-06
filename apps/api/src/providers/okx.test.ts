import { resolveMarket } from '@tapelab/strategy-core'
import { describe, expect, it } from 'vitest'
import { OkxDataProvider, candlesFromOkx } from './okx'

describe('OKX data provider', () => {
  it('reads an OKX candle row and a saved Binance ticker', () => {
    const [candle] = candlesFromOkx([['1796572800000', '46415.9', '47014.5', '46378.4', '46693.9', '750.02', '0', '0', '1']])
    expect(candle).toEqual({
      time: 1796572800000,
      open: 46415.9,
      high: 47014.5,
      low: 46378.4,
      close: 46693.9,
      volume: 750.02,
    })
    expect(resolveMarket('okx', 'BTCUSDT')).toEqual({ symbol: 'BTC-USDT', label: 'BTC-USDT' })
    expect(resolveMarket('okx', 'eth-usdt')).toEqual({ symbol: 'ETH-USDT', label: 'ETH-USDT' })
  })

  it('loads public BTC-USDT candles without an API key', async () => {
    const provider = new OkxDataProvider()
    const end = Date.now()
    const start = end - 15 * 24 * 60 * 60 * 1000
    const candles = await provider.getKlines({
      symbol: 'BTC-USDT',
      interval: '1h',
      startTime: start,
      endTime: end,
    })
    expect(candles.length).toBeGreaterThan(300)
    for (let index = 0; index < candles.length; index++) {
      const candle = candles[index]
      expect(candle.high).toBeGreaterThanOrEqual(candle.low)
      expect(candle.high).toBeGreaterThanOrEqual(candle.open)
      expect(candle.high).toBeGreaterThanOrEqual(candle.close)
      expect(candle.volume).toBeGreaterThan(0)
      expect(candle.time).toBeGreaterThanOrEqual(start)
      expect(candle.time).toBeLessThanOrEqual(end)
      if (index > 0) expect(candle.time).toBeGreaterThan(candles[index - 1].time)
    }
  })
})
