import * as React from 'react'
import { cn } from '@/lib/utils'

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        'flex h-9 w-full rounded-md border border-ink-700 bg-ink-950 px-3 text-sm text-white outline-none transition placeholder:text-[#5c5c5c] focus:border-white',
        className,
      )}
      {...props}
    />
  ),
)
Input.displayName = 'Input'
