import { useEffect, useState } from 'react'

interface NumberFieldProps {
  label: string
  value: number
  onChange: (value: number) => void
  step?: number
  min?: number
  max?: number
  unit?: string
  hint?: string
  invalid?: boolean
  disabled?: boolean
}

/**
 * Numeric field that keeps a local text draft while typing. Committing
 * happens on blur/Enter, and the displayed text re-syncs when the underlying
 * value changes externally (e.g. the value is edited by dragging on canvas).
 */
export function NumberField({
  label,
  value,
  onChange,
  step = 1,
  min,
  max,
  unit,
  hint,
  invalid,
  disabled,
}: NumberFieldProps) {
  const [draft, setDraft] = useState(String(value))
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!focused) setDraft(formatValue(value))
  }, [value, focused])

  const commit = (raw: string) => {
    const parsed = Number(raw)
    if (!Number.isFinite(parsed)) {
      setDraft(formatValue(value))
      return
    }
    let next = parsed
    if (min !== undefined) next = Math.max(min, next)
    if (max !== undefined) next = Math.min(max, next)
    onChange(next)
    setDraft(formatValue(next))
  }

  return (
    <div className="field">
      <label>
        <span>{label}</span>
        {(unit || hint) && <span className="tiny">{unit ?? hint}</span>}
      </label>
      <input
        className={invalid ? 'invalid' : undefined}
        type="number"
        step={step}
        value={draft}
        disabled={disabled}
        onFocus={() => setFocused(true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => {
          setFocused(false)
          commit(e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commit((e.target as HTMLInputElement).value)
            ;(e.target as HTMLInputElement).blur()
          }
        }}
      />
    </div>
  )
}

function formatValue(value: number): string {
  if (!Number.isFinite(value)) return ''
  return String(Number.isInteger(value) ? value : Number(value.toFixed(2)))
}

interface TextFieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  wide?: boolean
}

export function TextField({ label, value, onChange, placeholder, wide }: TextFieldProps) {
  return (
    <div className={`field${wide ? ' field-wide' : ''}`}>
      <label>{label}</label>
      <input
        type="text"
        value={value}
        placeholder={placeholder}
        style={{ fontFamily: 'inherit' }}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}
