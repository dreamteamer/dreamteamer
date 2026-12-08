export const CHECK_STATUSES = ["ready", "configured", "unverified", "missing", "blocked"]

export const ENV_KEY = /^[A-Z][A-Z0-9_]*$/

/**
 * How long one unit's inspect may run before its answer is dropped. A healthy inspect is local and takes
 * milliseconds (a whole `dt status` is under a second); five seconds leaves room for a tool's cold start
 * and keeps a read with one hung unit well inside what an interactive command can bear.
 */
export const INSPECT_BOUND_MS = 5000

/** The detail of a unit's `inspect` row, and of its items, when it did not answer within the bound. */
export const DID_NOT_ANSWER = `did not answer within ${INSPECT_BOUND_MS / 1000} s`
