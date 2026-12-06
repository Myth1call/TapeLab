
import { useEffect, useState } from 'react'
import { Input } from '@/components/ui/input'

interface NumericInputProps {
  value?: number
  onChange: (value: number | undefined) => void
  min?: number
  max?: number
  integer?: boolean
  placeholder?: string
}

export function NumericInput({
  value,
  onChange,
  min,
  max,
  integer = false,
  placeholder,
}: NumericInputProps) {
  const format = (number?: number) =>
    number == null || !Number.isFinite(number)
      ? ''
      : String(number)

  const [draft, setDraft] = useState(format(value))
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!focused) {
      setDraft(
        value == null || !Number.isFinite(value)
          ? ''
          : String(value)
      )
    }
  }, [value, focused])

  function parse(raw: string): number | undefined {
    if (raw.trim() === '') {
      return undefined
    }

    const number = Number(
      raw.replace(',', '.')
    )

    if (!Number.isFinite(number)) {
      return undefined
    }

    if (
      integer &&
      !Number.isInteger(number)
    ) {
      return undefined
    }

    if (min != null && number < min) {
      return undefined
    }

    if (max != null && number > max) {
      return undefined
    }

    return number
  }

  const invalid =
    draft.trim() !== '' &&
    parse(draft) == null

  return (
    <Input
      className={`h-10 ${
        invalid
          ? 'border-sell focus:border-sell'
          : ''
      }`}
      type="text"
      inputMode={
        integer ? 'numeric' : 'decimal'
      }
      placeholder={placeholder}
      value={draft}
      aria-invalid={invalid}
      onFocus={() => setFocused(true)}
      onChange={(event) => {
        const raw = event.target.value

        const pattern = integer
          ? /^-?\d*$/
          : /^-?\d*[.,]?\d*$/

        if (!pattern.test(raw)) {
          return
        }

        setDraft(raw)
        onChange(parse(raw))
      }}
      onBlur={() => {
        onChange(parse(draft))
        setFocused(false)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.currentTarget.blur()
        }

        event.stopPropagation()
      }}
    />
  )
}
