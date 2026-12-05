import { ColorType, createChart, type IChartApi, type ISeriesApi, type SeriesMarker, type Time, type UTCTimestamp } from 'lightweight-charts'
import { useEffect, useRef } from 'react'

const theme = {
  layout: { background: { type: ColorType.Solid, color: '#000000' }, textColor: '#8e8e93', fontFamily: 'Inter, Helvetica Neue, Arial, sans-serif' },
  grid: { vertLines: { color: '#1a1a1a' }, horzLines: { color: '#1a1a1a' } },
  rightPriceScale: { borderColor: '#2b2b2b' },
  timeScale: { borderColor: '#2b2b2b', timeVisible: true, secondsVisible: false },
}

export interface ChartTrade {
  entryTime: number
  entryPrice: number
  exitTime: number
  exitPrice: number
  side?: 'long' | 'short'
  open?: boolean
}

export function PriceChart({
  candles,
  fills,
  trades = [],
  hovered = null,
}: {
  candles: [number, number, number, number, number][]
  fills: { time: number; side: 'BUY' | 'SELL'; price: number }[]
  trades?: ChartTrade[]
  hovered?: ChartTrade | null
}) {
  const ref = useRef<HTMLDivElement>(null)
  const hoveredRef = useRef<ChartTrade | null>(null)
  const crossRef = useRef<ChartTrade | null>(null)
  const paintRef = useRef<(active: ChartTrade | null) => void>(() => {})
  hoveredRef.current = hovered

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const chart = createChart(element, { ...theme, width: element.clientWidth, height: Math.max(element.clientHeight, 320) })
    const series = chart.addCandlestickSeries({
      upColor: '#31bd65',
      downColor: '#eb4b6d',
      borderUpColor: '#31bd65',
      borderDownColor: '#eb4b6d',
      wickUpColor: '#31bd65',
      wickDownColor: '#eb4b6d',
    })
    const link = chart.addLineSeries({
      color: '#f5c16c',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    })
    series.setData(candles.map(([time, open, high, low, close]) => ({
      time: seconds(time),
      open,
      high,
      low,
      close,
    })))
    const barStep = candleStep(candles)
    const paint = (active: ChartTrade | null) => {
      const markers: SeriesMarker<UTCTimestamp>[] = fills.map((fill) => {
        const atExit = active != null && !active.open && matchesFill(fill, active.exitTime, active.side === 'short' ? 'BUY' : 'SELL')
        const atEntry = active != null && matchesFill(fill, active.entryTime, active.side === 'short' ? 'SELL' : 'BUY')
        const marked = atExit || atEntry
        return {
          time: seconds(fill.time),
          position: fill.side === 'BUY' ? 'belowBar' as const : 'aboveBar' as const,
          color: marked ? '#f5c16c' : fill.side === 'BUY' ? '#31bd65' : '#eb4b6d',
          shape: fill.side === 'BUY' ? 'arrowUp' as const : 'arrowDown' as const,
          text: fill.side,
          size: marked ? 2 : 1,
        }
      })
      series.setMarkers(markers)
      if (active && seconds(active.entryTime) !== seconds(active.exitTime)) {
        const entryFill = fills.find((fill) => matchesFill(fill, active.entryTime, active.side === 'short' ? 'SELL' : 'BUY'))
        const exitFill = active.open ? undefined : fills.find((fill) => matchesFill(fill, active.exitTime, active.side === 'short' ? 'BUY' : 'SELL'))
        const entry = { time: seconds(active.entryTime), value: entryFill?.price ?? active.entryPrice }
        const exit = { time: seconds(active.exitTime), value: exitFill?.price ?? active.exitPrice }
        link.setData(entry.time < exit.time ? [entry, exit] : [exit, entry])
      } else {
        link.setData([])
      }
    }
    paintRef.current = paint
    paint(hoveredRef.current ?? crossRef.current)
    let activeKey = ''
    chart.subscribeCrosshairMove((param) => {
      if (hoveredRef.current) return
      const time = crosshairSeconds(param.time) ?? (param.point ? crosshairSeconds(chart.timeScale().coordinateToTime(param.point.x)) : null)
      const price = param.point ? series.coordinateToPrice(param.point.y) : null
      const active = time == null ? null : nearestTrade(trades, time, price, barStep * 4)
      crossRef.current = active
      const key = active ? `${active.entryTime}:${active.exitTime}:${active.entryPrice}` : ''
      if (key === activeKey) return
      activeKey = key
      paint(active)
    })
    chart.timeScale().fitContent()
    const observer = observe(element, chart)
    return () => {
      observer.disconnect()
      chart.remove()
      paintRef.current = () => {}
    }
  }, [candles, fills, trades])

  useEffect(() => {
    paintRef.current(hovered ?? crossRef.current)
  }, [hovered])

  return <div ref={ref} className="h-full min-h-[320px] w-full" />
}

export function EquityChart({ points }: { points: { time: number; value: number }[] }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const chart = createChart(element, { ...theme, width: element.clientWidth, height: 240 })
    const series: ISeriesApi<'Line'> = chart.addLineSeries({ color: '#31bd65', lineWidth: 2 })
    series.setData(points.map((point) => ({ time: seconds(point.time), value: point.value })))
    chart.timeScale().fitContent()
    const observer = observe(element, chart)
    return () => {
      observer.disconnect()
      chart.remove()
    }
  }, [points])
  return <div ref={ref} className="h-[240px] w-full" />
}

function seconds(ms: number): UTCTimestamp {
  return Math.floor(ms / 1000) as UTCTimestamp
}

function crosshairSeconds(time: Time | null | undefined): number | null {
  if (typeof time === 'number') return time
  if (!time || typeof time !== 'object') return null
  return Math.floor(Date.UTC(time.year, time.month - 1, time.day) / 1000)
}

function candleStep(candles: [number, number, number, number, number][]): number {
  if (candles.length < 2) return 3600
  return Math.max(1, Math.round((candles[1][0] - candles[0][0]) / 1000))
}

function matchesFill(fill: { time: number; side: 'BUY' | 'SELL' }, time: number, side: 'BUY' | 'SELL'): boolean {
  return seconds(fill.time) === seconds(time) && fill.side === side
}

function nearestTrade(trades: ChartTrade[], time: number, price: number | null, snapSeconds: number): ChartTrade | null {
  let best: ChartTrade | null = null
  let bestScore = Infinity
  for (const trade of trades) {
    const points: [number, number][] = [[trade.entryTime, trade.entryPrice]]
    if (!trade.open) points.push([trade.exitTime, trade.exitPrice])
    for (const [pointTime, pointPrice] of points) {
      const timeDist = Math.abs(seconds(pointTime) - time)
      if (timeDist > snapSeconds) continue
      const priceDist = price == null || !Number.isFinite(price) ? 0 : Math.abs(pointPrice - price) / Math.max(Math.abs(pointPrice), 1)
      const score = timeDist / snapSeconds + priceDist
      if (score < bestScore) {
        bestScore = score
        best = trade
      }
    }
  }
  return best
}

function observe(element: HTMLDivElement, chart: IChartApi) {
  const observer = new ResizeObserver(() => {
    chart.applyOptions({ width: element.clientWidth, height: Math.max(element.clientHeight, 200) })
  })
  observer.observe(element)
  return observer
}
