---
name: setup/run
description: set up one thing a module needs from this machine — a key, a path, a tool, a cache — or print the owner's step for a grant
argument-hint: env/<id>
---
load the `using-dreamteamer` skill and read its setup reference (`references/setup.md`, the part on setup items) before acting. for $ARGUMENTS: read the item with `dt get <ref> --json` and run what its `next` names — `dt setup <unit> --item <id> [--input <KEY>=<value>]…` — with the consent the reference describes; a permission item is the owner's act, printed, never performed. a secret item is never given --input; the person sets it with dt env set in a terminal, or on the module page.
