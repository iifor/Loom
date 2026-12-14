/** JSX element factory for the guest `loom` module. Elements are plain data until rendered. */

export const LOOM_ELEMENT = Symbol.for('loom.declarative.element')
export const Fragment = Symbol.for('loom.declarative.fragment')

export type LoomProps = Record<string, unknown>
/** Loosely typed on purpose: author-facing prop types live in the published `loom` typings. */
export type LoomComponent = (props: LoomProps) => unknown
export type LoomElementType = string | typeof Fragment | LoomComponent

export type LoomElement = {
  readonly $$typeof: typeof LOOM_ELEMENT
  readonly type: LoomElementType
  readonly props: LoomProps
  readonly key: string | undefined
}

export function isLoomElement(value: unknown): value is LoomElement {
  return (
    typeof value === 'object' &&
    value !== null &&
    '$$typeof' in value &&
    value.$$typeof === LOOM_ELEMENT
  )
}

function createElement(type: LoomElementType, props: LoomProps, key: unknown): LoomElement {
  return Object.freeze({
    $$typeof: LOOM_ELEMENT,
    type,
    props,
    key: key === undefined || key === null ? undefined : String(key)
  })
}

/** Automatic runtime (`jsx`/`jsxs`/`jsxDEV`): children arrive inside `props`. */
export function jsx(type: LoomElementType, props: LoomProps | null, key?: unknown): LoomElement {
  const { key: propKey, ...rest } = props ?? {}
  return createElement(type, rest, key ?? propKey)
}

/** Classic runtime (`h`, `jsxFactory`): children arrive as trailing arguments. */
export function h(
  type: LoomElementType,
  props: LoomProps | null,
  ...children: unknown[]
): LoomElement {
  const { key, ...rest } = props ?? {}
  if (children.length > 0) {
    rest.children = children.length === 1 ? children[0] : children
  }
  return createElement(type, rest, key)
}
