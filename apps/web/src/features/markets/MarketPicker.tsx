import { marketById, marketByPool, marketsFor, type Venue } from '@tapelab/strategy-core'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type PoolSearchHit } from '@/lib/api'
import { useBuilderStore } from '@/stores/builder'

export function MarketPicker() {
  const settings = useBuilderStore((state) => state.settings)
  const setSettings = useBuilderStore((state) => state.setSettings)
  const venue: Venue = settings.venue === 'uniswap' ? 'uniswap' : 'binance'
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [remote, setRemote] = useState<PoolSearchHit[]>([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  const local = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return marketsFor(venue).filter((market) => !needle || market.label.toLowerCase().includes(needle))
  }, [venue, query])

  const listed = marketById(settings.symbol)
  const selectedLabel = listed?.label ?? settings.symbolLabel ?? settings.symbol

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    return () => document.removeEventListener('mousedown', onPointer)
  }, [])

  useEffect(() => {
    const needle = query.trim()
    if (!open || venue !== 'uniswap' || needle.length < 2) {
      setRemote([])
      setSearchError(null)
      setSearching(false)
      return
    }
    const handle = window.setTimeout(() => {
      setSearching(true)
      api.searchPools(needle).then((rows) => {
        const known = new Set(marketsFor('uniswap').map((market) => market.symbol.toLowerCase()))
        setRemote(rows.filter((row) => !known.has(row.symbol.toLowerCase())))
        setSearchError(null)
      }).catch((error: Error) => {
        setRemote([])
        setSearchError(error.message)
      }).finally(() => setSearching(false))
    }, 400)
    return () => window.clearTimeout(handle)
  }, [open, query, venue])

  function choose(symbol: string, symbolLabel: string | null) {
    const catalog = marketByPool(symbol) ?? marketById(symbol)
    setSettings(catalog && catalog.venue === venue
      ? { symbol: catalog.id, symbolLabel: null }
      : { symbol, symbolLabel })
    setQuery('')
    setOpen(false)
  }

  return (
    <div ref={rootRef} className="relative">
      <input
        aria-label="Market"
        aria-expanded={open}
        role="combobox"
        className="h-7 w-[240px] rounded-md border border-ink-700 bg-black px-2 text-sm font-semibold text-white outline-none placeholder:font-normal placeholder:text-mist focus:border-white"
        value={open ? query : selectedLabel}
        placeholder={venue === 'uniswap' ? 'Search pools' : 'Search markets'}
        onFocus={() => {
          setOpen(true)
          setQuery('')
        }}
        onChange={(event) => {
          setQuery(event.target.value)
          setOpen(true)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false)
        }}
      />
      {open && (
        <ul className="absolute left-0 top-8 z-30 max-h-72 w-[280px] overflow-auto rounded-md border border-ink-700 bg-black py-1 text-sm">
          {local.map((market) => (
            <li key={market.id}>
              <button type="button" className="block w-full px-2 py-1 text-left hover:bg-ink-800" onMouseDown={(event) => { event.preventDefault(); choose(market.id, null) }}>
                {market.label}
              </button>
            </li>
          ))}
          {remote.length > 0 && <li className="px-2 pt-2 text-[11px] text-mist">More pools</li>}
          {remote.map((pool) => (
            <li key={pool.symbol}>
              <button type="button" className="block w-full px-2 py-1 text-left hover:bg-ink-800" onMouseDown={(event) => { event.preventDefault(); choose(pool.symbol, pool.label) }}>
                {pool.label}
              </button>
            </li>
          ))}
          {searching && <li className="px-2 py-1 text-xs text-mist">Searching…</li>}
          {searchError && <li className="px-2 py-1 text-xs text-sell">{searchError}</li>}
          {!searching && !searchError && local.length === 0 && remote.length === 0 && (
            <li className="px-2 py-1 text-xs text-mist">No matches</li>
          )}
        </ul>
      )}
    </div>
  )
}
