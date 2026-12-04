import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function Badge({ className, tone = 'neutral', children }: { className?: string; tone?: 'neutral' | 'buy' | 'sell' | 'tape' | 'demo'; children: ReactNode }) {
  const tones = {
    neutral: 'text-mist',
    buy: 'text-buy',
    sell: 'text-sell',
    tape: 'text-white',
    demo: 'text-mist',
  }
  return <span className={cn('inline-flex items-center text-[12px] font-medium', tones[tone], className)}>{children}</span>
}
