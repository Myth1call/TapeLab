import type { Candle, Interval } from '@tapelab/strategy-core'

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
