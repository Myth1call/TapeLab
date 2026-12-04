import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import * as React from 'react'
import { cn } from '@/lib/utils'

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-colors focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40',
  {
    variants: {
      variant: {
        default: 'bg-white text-black hover:bg-white/90',
        secondary: 'bg-ink-800 text-white hover:bg-[#242424]',
        outline: 'border border-[#3d3d3d] bg-transparent text-white hover:border-white',
        ghost: 'text-mist hover:text-white',
        danger: 'bg-transparent text-sell hover:text-white',
        buy: 'rounded-md bg-buy text-white hover:bg-[#3dcc72]',
      },
      size: {
        default: 'h-8 px-4',
        sm: 'h-7 px-3 text-xs',
        lg: 'h-10 px-5 text-sm',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button'
    return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
  },
)
Button.displayName = 'Button'
