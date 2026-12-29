import { useState } from 'react'
import { fmtDecimal } from '../lib/spreadsheet-helpers.js'

// Amount cell of the register: reads as "18,420.50" and turns into the plain number while it is being edited.
export function AmountInput({ value, onChange, ...props }) {
  const [editing, setEditing] = useState(false)
  return (
    <input
      type={editing ? 'number' : 'text'}
      min="0"
      step="0.01"
      inputMode="decimal"
      enterKeyHint="next"
      value={editing ? value ?? '' : fmtDecimal(value)}
      onFocus={() => setEditing(true)}
      onBlur={() => setEditing(false)}
      onChange={(event) => onChange(event.target.value)}
      {...props}
    />
  )
}
