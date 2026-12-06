interface FieldLabelProps {
  label: string
  hint?: string
}

export function FieldLabel({ label }: FieldLabelProps) {
  return (
    <div className="text-xs text-mist">
      {label}
    </div>
  )
}