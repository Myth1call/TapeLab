import { ColorType, createChart, type IChartApi, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts'
import { useEffect, useRef } from 'react'

const theme = {
  layout: { background: { type: ColorType.Solid, color: '#000000' }, textColor: '#8e8e93', fontFamily: 'Inter, Helvetica Neue, Arial, sans-serif' },
  grid: { vertLines: { color: '#1a1a1a' }, horzLines: { color: '#1a1a1a' } },
  rightPriceScale: { borderColor: '#2b2b2b' },
  timeScale: { borderColor: '#2b2b2b', timeVisible: true, secondsVisible: false },
}

export function PriceChart({
  candles,
  fills,
}: {
  candles: [number, number, number, number, number][]
  fills: { time: number; side: 'BUY' | 'SELL'; price: number }[]
}) {
  const ref = useRef<HTMLDivElement>(null)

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
    series.setData(candles.map(([time, open, high, low, close]) => ({
      time: seconds(time),
      open,
      high,
      low,
      close,
    })))
    series.setMarkers(fills.map((fill) => ({
      time: seconds(fill.time),
      position: fill.side === 'BUY' ? 'belowBar' as const : 'aboveBar' as const,
      color: fill.side === 'BUY' ? '#31bd65' : '#eb4b6d',
      shape: fill.side === 'BUY' ? 'arrowUp' as const : 'arrowDown' as const,
      text: fill.side,
    })))
    chart.timeScale().fitContent()
    const observer = observe(element, chart)
    return () => {
      observer.disconnect()
      chart.remove()
    }
  }, [candles, fills])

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

function observe(element: HTMLDivElement, chart: IChartApi) {
  const observer = new ResizeObserver(() => {
    chart.applyOptions({ width: element.clientWidth, height: Math.max(element.clientHeight, 200) })
  })
  observer.observe(element)
  return observer
}
