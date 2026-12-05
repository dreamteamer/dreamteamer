/** One `env` record as the engine reads it: built by compile from every module that declares its id. */
export interface Item {
  /** the key in capitals, or a lowercase slug */
  id: string
  /** every package that declares it, in module order */
  modules: string[]
  /** the unit of each package in `modules`, in the same order: each folds its row */
  units: string[]
  /** the unit that performs it: of the declaration with the action, else of the first module */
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
  scope?: "user" | "workspace"
  outside_workspace?: boolean
  owner_only?: boolean
  local?: boolean
  tool?: { name?: string }
  check?: string
  /** each unit check a declaration names: the record reads the least ready */
  checks?: { unit: string; check: string }[]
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
