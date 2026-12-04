import type { ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { WalletButton } from '@/features/wallet/WalletButton'

const links = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/builder', label: 'Builder', end: false },
  { to: '/strategies', label: 'Strategies', end: false },
]

export function Shell({ children, flush = false }: { children: ReactNode; flush?: boolean }) {
  return (
    <div className="flex min-h-screen flex-col bg-black text-white">
      <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center border-b border-ink-700 bg-black px-4">
        <NavLink to="/" className="mr-4 text-[15px] font-semibold tracking-tight">
          TapeLab
        </NavLink>
        <span className="mr-4 hidden h-4 w-px bg-ink-700 sm:block" />
        <nav className="hidden items-center gap-5 md:flex">
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.end}
              className={({ isActive }) => `text-sm ${isActive ? 'text-white' : 'text-mist hover:text-white'}`}
            >
              {link.label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto">
          <WalletButton />
        </div>
      </header>
      <div className={flush ? 'flex h-[calc(100vh-48px)] min-h-0 flex-col' : 'min-h-0 flex-1 pb-14 md:pb-0'}>{children}</div>
      {!flush && (
        <nav className="fixed inset-x-0 bottom-0 z-30 grid h-14 grid-cols-3 border-t border-ink-700 bg-black md:hidden">
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.end}
              className={({ isActive }) => `flex items-center justify-center text-xs ${isActive ? 'text-buy' : 'text-mist'}`}
            >
              {link.label}
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  )
}
