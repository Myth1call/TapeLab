import type { Candle, Interval } from '@tapelab/strategy-core'

export class MarketDataError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message)
    this.name = 'MarketDataError'
  }
}

export interface KlineRequest {
  symbol: string
  interval: Interval
  startTime: number
  endTime: number
}

export interface DataProvider {
  id: string
  getKlines(request: KlineRequest): Promise<Candle[]>
}
