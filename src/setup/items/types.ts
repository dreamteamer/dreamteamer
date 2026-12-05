/** A setup item as the engine reads it: its id, its package, the unit it belongs to and its authored fields. */
export interface Item {
  /** `<module>/<name>` */
  id: string
  /** the package that ships it */
  module: string
  /** its unit, resolved (Task 5's assembly): named, the package's one unit, or the synthesized id */
  unit?: string
  fields: ItemFields
}

export interface ItemFields {
  name?: string
  description?: string
  kind?: string
  needed?: string
  depends_on?: string[]
  os?: string[]
  arch?: string[]
  unit?: string
  performer?: string
  env?: string
  input?: string
  values?: string[]
  default?: string
  secret?: boolean
  outside_workspace?: boolean
  owner_only?: boolean
  local?: boolean
  tool?: { name?: string }
  check?: string
  action?: string
  effects?: { kind: string; detail?: string }[]
  download?: Record<string, unknown>
  builds?: string
  grant?: string
  grants_to?: string
  instructions?: string
  [k: string]: unknown
}

/** An item's computed fields: never stored, filled only for a reader that asks. */
export interface Evaluation {
  state: string
  detail: string
  verified: string | null
  next: string
}

/** The machine an item is evaluated on. */
export interface Platform {
  os: string
  arch: string
  /** the workspace root: a relative path is read against it */
  root: string
  home: string
}
