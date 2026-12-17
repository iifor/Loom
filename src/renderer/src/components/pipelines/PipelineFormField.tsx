import React from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

export function PipelineFormSection({
  title,
  children
}: {
  title: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="space-y-3">
      <h2 className="text-settings-heading font-semibold">{title}</h2>
      {children}
    </section>
  )
}

/** A labelled control; `children` gets the id its label points at. */
export function PipelineFormField({
  label,
  hint,
  children
}: {
  label: string
  hint?: React.ReactNode
  children: (id: string) => React.ReactNode
}): React.JSX.Element {
  const id = React.useId()
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm">
        {label}
      </label>
      {children(id)}
      {hint ? <p className="text-settings-detail text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

export function PipelineSelect({
  id,
  label,
  value,
  placeholder,
  options,
  onChange
}: {
  id?: string
  label?: string
  value: string
  placeholder?: string
  options: readonly { value: string; label: string }[]
  onChange: (value: string) => void
}): React.JSX.Element {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} size="sm" aria-label={label} className="min-w-40">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
