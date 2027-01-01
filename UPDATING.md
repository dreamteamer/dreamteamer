# Updating dreamteamer

One section per release, newest first. Each says what you have to **do**, and most of the time the
answer is nothing but `dt compile` (`dt` is `npx dreamteamer`).

Two rules that hold for every version:

- **`dt compile` after upgrading, always.** The runtime under `.dreamteamer/` is gitignored build
  output. A new engine reading an old runtime is the normal state between `npm install` and the next
  compile, and it is not always a loud failure — so compile, then `dt check`.
- **A `dt check` clean before and after is the real test.** If it was clean before the upgrade and is
  clean after, the upgrade landed. If it was already reporting violations, fix those first, or you
  cannot tell what the upgrade did.

```bash
npx dreamteamer update --engine     # 0.47.0 and later: re-pins exactly, compiles, commits
npx dreamteamer check
```

From an engine older than 0.47.0, which has no `update --engine`: `npm install dreamteamer@latest`,
then `npx dreamteamer compile` and `npx dreamteamer check`.

---

## Next release — `dt init` creates no collection

**A new workspace starts with no collection of its own.** `dt init` used to write `modules/default/collections/notes.collection.yaml`, a starter to rename or replace. It took a name a module may own, so installing a module that ships `notes` was refused in every new workspace. Now `init` writes the workspace block, the empty workspace module, `.gitignore` and `.env.example`, and nothing else. The first collection is yours (`dt add collections --name <name>`) or a module's (`dt install <package>`).

- **A workspace you already have is not changed.** Nothing removes or rewrites a `notes` collection or a record in it: not the upgrade, not `dt compile`, not `dt init` run again.
- **`dt init` run again no longer brings back a starter you deleted,** and no longer commits an edit of yours to it.
- **A module that ships `notes` is still refused while the workspace keeps its own.** If yours is the old starter and holds no note you want, `dt rm collections/notes`, which commits itself, and install. Deleting the file by hand works too, once you commit the deletion: until then a clone still has both and does not compile.
- A clone of a workspace with no source yet, where git kept none of the empty folders, compiles without the "contributed no recognised sources" warning.

**Nothing to do** in an existing workspace. A script that ran `dt init` and then wrote to `notes` creates the collection first.

## 0.60.0 — row collections: `storage.format: csv`

**A collection can keep its records as rows of CSV files.** `storage.format: csv` makes each record one line of a file, and the id names the file: `ledger/entries/2026-03/bread` is the row `bread` of `data/ledger/entries/2026-03.entry.csv`, so an id template like `'{{ date | date:YYYY-MM }}/{{ name | slug }}'` keeps one file per month. Every verb works on a row as on a file record (`list`, `get`, `add`, `set`, `rm`, `rename`, `check`, `commit`, `history`, `diff`, `revert`, the field verbs, `relocate`), or is refused with the reason: compile refuses `shape: folder`, `storage.under`, a body field, `accept` and `max_bytes` on a row collection, and a row collection as another's `under` parent. An id with no `/` has no file to live in and is refused.

**What a row collection needs.**

- **Engine 0.60.0 or later.** An older engine refuses `format: csv` at compile, so it never half-reads the data. Pin the new engine in a workspace before one of its collections says `csv`, and a module that ships one needs `dreamteamer.engine` set to at least `0.60.0`.
- **The merge driver, once per clone.** Two branches that add or edit different rows of one file merge by row through `dt merge-file`, a plumbing verb git runs and nobody types. `dt install` writes one `.gitattributes` line per row collection (`<folder>/**/*.<suffix>.csv merge=dreamteamer-rows`) and registers `merge.dreamteamer-rows.driver` in the clone's local git config by absolute paths (neither `node` nor `dt` need be on PATH). Run `dt install` in each clone, and it covers a module-owned repository too; a linked worktree shares its clone's entry. `dt doctor` reports a clone without the entry, an entry whose paths are gone, and a leftover temp file beside the rows, with the command that removes it. Without the driver git conflicts on the file rather than merging it wrongly.
- **Commits publish a file.** `dt commit <c>/<id>` stages the row's whole file, so it is refused, naming the other rows by id, when that file holds a pending row you did not name: name them too (or the collection), or work in separate git worktrees. A verb that commits by itself refuses the same way.
- **A `number` or `integer` cell written by hand is spelled as the engine spells it**: no leading `+`, no extra zeros (`12.5`, not `12.50` or `012.5`), no `-0`, no more digits than a double keeps, and an exponent only from `1e+21` up or below `0.000001`. Every write rewrites the whole file, so any other spelling is refused on read, naming the file, line, row and field, rather than changed by a write to another row. Correct the cell by hand; `dt relocate` does not. A value that must keep its exact digits (an amount, a long id) is `type: string`.
- **A list, map or object cell written by hand is the engine's text too**: quoted compact JSON, `"{""a"":1,""b"":[2]}"`. Spaces between items, unsorted or repeated keys, a number inside it spelled another way (`12.50`, `1e3`, a 17-digit one), an escape the engine does not use (`\u0041`), a cell without its quotes (`[]`) and `null` are refused on read, for the same reason.

**`dt relocate` converts a collection, both ways.** Change `storage.format` (to `csv`, or back to `yaml`, `json` or `md`), `dt compile`, then `dt relocate <c> --dry-run --json`: the plan and a reconciliation manifest (counts, counts and sums per file, references per field, `created`, one hash per record). What cannot be carried stops the plan as kinds and counts, never values: an id with no file, a local id that cannot start a row, unknown fields, body text, a wrong-typed value, file names or ids that differ only in letter case. `dt relocate <c>` writes, stamps `created` from git before a file goes, recomputes the manifest and undoes itself when the two differ. Ids are kept, so no reference changes; an id with no container is `dt rename`d into one first — BEFORE the descriptor says `csv`, because `dt rename` refuses such an id once it does: set `storage.format` back, rename, then set it again. It also rewrites a row file that is not in canonical form, which `dt check` reports; `dt check` names a record left in the other format with the `dt relocate` that finishes the change.

**`DT_WITHHOLD_VALUES=1` runs any verb, on any format, for a reader who may not see the data** (any value but empty, `0`, `false`, `no` and `off` sets it). JSON prints as its structure (scalars as type names, arrays as lengths, the top-level keys, every object below them as its key count), text as `<verb>: <n> lines withheld`, and a failure as `<verb>: refused` with a row file's `file:line` and the field names; the exit code is unchanged. A commit's subject is the one the caller gave; a subject the engine composes for one row still names it, so pass `-m` under the switch.

**The public API** gains `readRow` and `writeRow`, and for a host `pathToRecord` (for a row file its `id` is the file's container, not a record) and `diffRows` (the rows that differ between two versions of a row file; it throws on a version it cannot read). `parseRecord`, `parseRecordText`, `serialize` and `idFromRecordPath` throw on a row collection, naming the row export to use, where they would have misread a row file.

**Known limits of this first release.**

- **Converting from YAML keeps a number as the engine reads it.** A `number` written in a YAML file with more digits than a double keeps is converted to the value `dt get` already shows, and the extra digits are not carried. Declare such a field `type: string` before `dt relocate`.
- **A rewrite may change the quotes around a plain cell** (`"12.5"` becomes `12.5`). The value is unchanged.
- **Run `dt check` after upgrading a workspace whose row files were written by hand or by a script.** One refused cell stops every read of its collection (`dt list` included) until the cell is corrected by hand; files the engine wrote need nothing.
- **`dt history`, `dt diff`, `dt revert` and `dt changes --since` fail for every row of a file, for good, once a committed version of that file holds a cell that cannot be read**: after a column's type changes, or after a refused hand-written cell was committed and then corrected. The data is not affected, and reads and writes go on. For the same reason `dt commit` cannot publish the correction of a refused cell that is already committed; `git commit` can.
- **A row's history begins again** when a rename and an edit of the same row share a commit, and can list another collection's commits when git sees a similar file moved in from that collection.
- **A `dt relocate` that is killed is finished by running it again.** If the second run is refused over pending rows, `dt commit <c>` first. Nothing is lost in between: a file's records can be in both formats until then.
- **Under `DT_WITHHOLD_VALUES` a refusal names the row file**, and the file's name is the container part of an id, so keep private text out of a container name. `rename-value` composes a subject with both values: pass `-m`.
- **No verb declares `storage.format`.** Set it in the collection's source, then `dt compile` and `dt relocate`.
- **A row's `dt history` is slower than a file record's**, about ten times on a file with forty commits.

**Nothing to do** for a workspace with no row collection: no other format changed. `dt compile` as always.
## 0.59.0 — a compiled collection holds its fields once, and `dt get collections/<name>` is short

**`dt get collections/<name>` prints what a write needs**, where it printed the whole compiled file: the fields you may write with every rule on them, `add` (the command that adds one), `read_only` (what nobody sets by hand, and where to set it instead), the constraints and the bound commands. How surfaces draw the collection and what compile recorded are left out. `--full` prints the compiled file, and `--json` and `--module` are unchanged. The generated part of `CLAUDE.md`, `AGENTS.md` and `GEMINI.md` tells a session to run it before a first write, where it named the yaml file.

**`.dreamteamer/collections/<name>.collection.yaml` has no top-level `fields`.** It held every field twice, once as authored and once resolved. It keeps the resolved ones, under `compiled.fields`, and is about a third smaller.

- Anything that asks the engine is unchanged: `--json`, `store.descriptor()`, an extension's `analyze`. They still answer `fields` as authored.
- **A script of yours that opens the yaml file and reads `fields`** gets nothing. Read `compiled.fields` instead; every engine since 0.33.0 writes it. Two differences: it also holds the fields the engine adds (`id`, `created`, `last_modified`), named in `compiled.injected`, and every field has its `title`. To find such scripts, tests included: `git grep -n "collection.yaml" -- '*.js' '*.mjs' '*.cjs' '*.ts' '*.py'`.

**Compile warns when a `use_when` starts with a capital.** The listing prints "Use when " before it. Start it in lower case; put a word before a name (`a Figma file arrives`). Nothing fails on it.

Run `dt compile`, then `dt check`.

## 0.58.1 — a collection command copies as the bare command

**The invocation of a `scope: collection` command no longer ends with the collection's name**, when the command is bound to that collection alone. `dt next memos` and every surface that offers the command to copy now give `/memos-sync`, where they gave `/memos-sync memos`. The name was passed to the command as its argument, which a command with an argument of its own (a date range, a file) read as that argument.

- A command bound to several collections keeps the name (`/sync memos`, `/sync letters`): there it is the only thing that says where to write.
- A record command is unchanged: it names its records (`/transcribe memos/<id>`).

**Nothing to do.** A collection command of yours that read the collection's name from its arguments while bound to one collection alone should name that collection in its own text.

## 0.58.0 — the commands bound to a collection list in an order you give

**A command-binding takes `order`, a number.** The commands bound to one collection list lowest first, in `dt next` and on every surface that draws them, whatever their names and whether they act on one record or on the collection. Give the steps of a chain 10, 20, 30 and they read in the order they are taken:

```yaml
# modules/<module>/command-bindings/transcribe--memos.command-binding.yaml
command: commands/transcribe
collection: collections/memos
order: 20
```

- A binding with no `order` follows the ordered ones, in the order every binding had before: record commands, then collection commands, each by name. A workspace that sets none lists exactly as it did.
- Two bindings with the same `order` fall back to that same rule between them.
- It is the same word and the same reading as a ui-view's `display.nav.order`: a number, lowest first, and none means last.
- `dt compile` refuses an `order` that is not a number, naming the file.

- `dt set command-bindings/<id> order=20` writes the number, and `order=` clears it. The numbers are compared across every module that binds a command to the collection, so leave gaps.

**`dt set` writes a number field of a system record as a number.** A value typed on a command line is a string, and `dt set` wrote it as one, which compile then refused for a field declared `number` or `integer`. It now writes the number the string spells and refuses a value that is not one, before anything is written.

**Nothing to do** unless you want an order. A binding that carries `order` does not compile on an engine older than 0.58.0, which refuses the key by name. So upgrade first, then write the key: pin 0.58.0 in a workspace before one of its own bindings carries `order`, and a module that ships one needs `dreamteamer.engine: ">=0.58.0"`.

---

## 0.57.0 — what a module needs from the machine, as records; env values in layers; `dt env`

**A module declares what it needs from the machine as records of a new system collection, `env`.** One record per variable (its id is the key: `env/FILES_FOLDER`), folder, tool, download or operating-system grant. The engine works out each one's state on this machine and stores none of it: `dt list env` and `dt get env/<id>` show it, `dt doctor` has a row per record, and three commands, run setup, doctor and status, are bound to the collection. Setup units, `dt setup`, `dt status` and `dt doctor` keep working as before; a module moves onto records one requirement at a time.

**Env values are read in layers, highest first: the shell, the workspace's `.env`, then a user env file.** The user file is `~/.config/dreamteamer/env` (`%APPDATA%\dreamteamer\env` on Windows); every workspace and worktree on the machine reads it below its own `.env`. A key whose value is empty or blank is absent in its layer, and the next layer answers. Every reader in the engine reads through these layers: setup, status, doctor, install and update, `compile` and `dt resolve`. Two consequences for an existing workspace:
- A value in the user file now reaches `compile`, `dt resolve` and `dt setup` in every workspace that does not set the key itself.
- A key exported in your shell now wins in `compile` and `dt resolve`, which read `.env` alone before. If a shell export and `.env` disagree, the shell wins; unset the export, or move the value with `dt env move`.

**`dt env` lists and writes env values, and never prints one.** `dt env [<module>]` lists every key each installed module needs, whether it is required, its state and the layer it comes from. `dt env set KEY[=VALUE]`, `add`, `unset` and `move KEY… --to user|workspace` write; `set` defaults to the user file unless the key is declared `scope: workspace` or a file already holds it. `dt setup` keeps writing the workspace's `.env`, and never copies a value a lower layer already holds into it.

**A secret is never on a command line or in output.** A key declared `secret: true`, or named `*_TOKEN`, `*_SECRET`, `*_PASSWORD`, `*_API_KEY` or `*_PRIVATE_KEY` (`secret: false` overrides the name), is typed at a hidden prompt or piped with `dt env set KEY --stdin`. If you do any of these, change them:
- `dt setup <unit> --input <secret>=<value>` now exits 2 and names `dt env set <KEY>`.
- `dt resolve` and a `storage.path` that names a secret key refuse to render it; a script that rendered a token through `dt resolve` must read it from its own environment instead.
- Setup and doctor details name the key and the fix, never the value or the path (`GOOGLE_CLIENT_SECRET_PATH names a file others can read — chmod 600 the file it names`).

**`env` is a reserved collection name.** If a module of yours declares a collection named `env`, `dt compile` now refuses it as a name collision. Rename yours (`dt rename collections/env <new-name>`); do not add `overlay: true` as the message suggests, because that merges your collection into the engine's.

**For module authors:** an entry of `dreamteamer.env` or `dreamteamer.vars` may be an object (`{ name, description, example, scope, secret, input }`) as well as a string; a package may ship its records in an `env-items` folder; the API exports `layeredEnv`, `envStatus`, `setEnv`, `unsetEnv` and `readEnvLayer`. Compile warnings about a key now read `not set (dt env set K)` in place of `missing from .env`. A module that reads env through these exports needs `"engine": ">=0.57.0"`; the first-party modules released with this engine declare it.

Run `dt compile`, then `dt env` to see where each value comes from.

---

## 0.56.2 — the workspace's overlays apply after every package's

**A change your workspace makes to something it installed now wins.** When an installed package and your workspace module both refine the same collection (`overlay: true`) or the same ui-view, compile used to apply the overlays in discovery order: your own modules first, then the packages, so a package's overlay overrode yours. A list's sort or columns set with `dt set collections/<name> display.list.…`, or saved from the app, then reported success and changed nothing. Overlays now apply packages first, then your other inline modules, then the workspace module last, for collections and ui-views alike.

Run `dt compile`. A collection your workspace module refines that another package also refines may now compile differently: your values take the place of the package's where both set the same key. If you relied on the package's value winning, remove that key from your own overlay.

---

## 0.56.1 — a long-lived store walks each placed folder tree once per read

**Faster reads in anything that holds one store open, such as the app and the extension.** A collection whose records live under another collection's folders (`storage.under`) had its freshness checked by walking that whole folder tree on every id listing, so a page that listed many collections walked the same trees hundreds of thousands of times. A read batch (`store.sharedWalks(fn)`) now walks each tree once and reuses it while `fn` runs; it covers every store in the process, and only for the synchronous part of `fn`. Every write clears it, so a write inside the batch is seen at once. Outside a batch nothing changes, and a write from another process is seen by the next batch. The CLI reads once per run and was already fast.

**Every walk of a placed collection asks less of the file system.** A parent folder that does not hold the collection's subfolder costs one existence check instead of several, and the check for a linked subfolder starts below the parent's own folder, which is already known to be a real directory.

Nothing to do: hosts that pass their read requests through `sharedWalks` get the speed-up.

---

## 0.56.0 — one capped line per module, capped skill descriptions, no line for an empty collection

**The listing in CLAUDE.md, AGENTS.md, GEMINI.md and the Cursor rule is shorter.** `dt compile` rewrites it: a module's head line is its title, id, namespaces and its one-line description, with its path only when the module is your own; an installed package's collection that holds no record yet is a name on one "No records yet" line until its first record; a module with no collection listed is named on one "Also installed" line; the system collections and the mixins are one line of names each (`using-dreamteamer` holds each system collection's sentence). Nothing to do.

**`dt check` now fails a module of your own whose description is over 120 characters, and a skill of your own whose description is over 250.** Both are counted with whitespace collapsed. The message names the file to edit: the module's `package.json` (`dreamteamer.description`) or the skill's `SKILL.md`.
- An installed module or skill over a cap is a warning naming the package, never a failure: update it (`dt update`). Every module of the `dreamteamer-modules` repository released on or after this engine fits; `@dreamteamer/web`, `ui`, `http` and `setup`, released from other repositories, still warn until their next release.
- Your own: say what the module is for in one line, and in a skill's description what it does and when to load it; move the procedure into the body.
- Update your modules before the engine, and `dt check` stays clean through the upgrade apart from your own sources.

**`dt compile` warns when DREAMTEAMER.md is over 8,192 bytes, and when an extension's orientation paragraph is over 300 characters.** It still exits 0. A line stays in DREAMTEAMER.md only if breaking it does damage before a skill could load, or it is the trigger that loads a skill or dispatches an agent; `using-dreamteamer` and the README say so. Several rules a rules file often repeats now ship in the modules that own them (see their UPDATING notes), so you can drop them from yours.

**`using-dreamteamer` gains three rules:** commit records by id, never by collection; search the collections before inventing a field, a state or a record; run the workspace's own doctor first when something does not work.

---

## 0.55.0 — rules before the listing, one line per collection

**The agent files are reordered and the listing is one line per collection.** `dt compile` rewrites CLAUDE.md, AGENTS.md, GEMINI.md and the Cursor rule: the orientation paragraph, then your DREAMTEAMER.md, then the listing in a block of its own. The three blocks are written at the top of each root file; anything you wrote in one of those files yourself is kept and now follows the three blocks. Nothing to do.

**`dt check` now fails a collection whose `description` and `use_when` are over 160 characters together.** They are the collection's one line in every agent file. Compile warns about the same collections and still prints them whole.
- A collection an installed module ships: update the module (`dt update`). Every `@dreamteamer/*` module released on or after this engine fits.
- A collection of your own: shorten the two keys in its source. Say what a record is and when to come to the collection; move how to write one into the description of the field it is about. A rule that must hold at all times belongs in DREAMTEAMER.md, not in a `use_when`.
- Update your modules before the engine, and `dt check` stays clean through the upgrade apart from your own collections.

**`dt compile` warns when an agent file is over 32,768 bytes.** Codex reads only that much of AGENTS.md by default. The fix is a shorter DREAMTEAMER.md.

**Gone from the listing:** the `write:` line, the per-module `skills · commands · runs` line (`dt run <module>`, `dt help`), each binding's gates (`dt next`), and on AGENTS.md and GEMINI.md the list of every skill (Codex, Pi and Gemini CLI list the skills in `.agents/skills` themselves).

**Going back to an older engine** leaves the listing block in the root files, unrefreshed, because that engine does not know its markers. In CLAUDE.md, AGENTS.md and GEMINI.md, delete the lines from `<!-- dreamteamer:listing:begin` to `<!-- dreamteamer:listing:end -->`, then compile. Do not delete the files if you keep text of your own in them.

---

## 0.54.1 — a long-lived Store sees records added inside existing subfolders

Nothing to do but `dt compile`. A fix for any process that keeps one `Store` open for a long time (a desktop
app's engine process, an editor's extension host, a server):

- **Before:** a record another process wrote into a subfolder that already existed (`data/meetings/2026/11/`,
  `data/assets/avatars/`) was not found by that Store until it restarted. `read()` answered "no such record"
  and lists left it out, because the id index was keyed on the collection's top folder alone, whose mtime such a
  write does not move.
- **Now:** a plain collection's id index is keyed on every directory its last walk read, so an add, a removal or
  a new subfolder anywhere in the tree is seen on the next call. A warm call still reads no directory; it stats
  each directory once. Placed and folder-shaped collections behave as before.
- **Cost to know about:** every read by id checks that directory list, so reading many records of a deeply nested
  collection one at a time costs one stat per directory per read. A list (`readAll`, `dt list`) checks it once.

---

## 0.54.0 — an `html` field type

Nothing to do but `dt compile`. A field can now be declared as a page of static HTML:

```bash
npx dreamteamer add-field pages --name page --type html
```

- **`type: html`** is a string whose schema carries `format: html`. Markup is stored as written and never validated
  or rewritten; what a surface does with it (draw it, export it as text) is the surface's business.
- **Its limit is the field's `maxLength`, else 204,800 characters** (characters, not bytes). Compile writes the
  default onto the compiled field and records it under `defaults`, so `dt set` and `dt add` refuse a longer value
  before disk and `dt check` reports one written by hand. The source stays as you wrote it.
- **A workspace that declares the type needs this engine.** An older engine refuses it at compile
  (`unknown type html`), so pin 0.54.0 before a module or a collection of yours uses it. A field that is a `string`
  with `display.viewer: html` keeps working exactly as before.
- **Not refused:** a collection named `html`. Avoid the name; a reference field written `type: html` is read as this
  type, not as a reference to such a collection.

---

## 0.53.0 — `dt update --check` and `--all`

Nothing to do but `dt compile`. Two new ways to run `dt update`, for a person in the desktop app and an agent alike:

- **`dt update --check [--json]`** lists the engine and every module installed from npm, with the installed version and
  the release `dt update` would move to — read the way `dt update` reads it (one `npm view` per package, or `--from
  <dir>`). A development link is listed and never offered.
- **`dt update --all`** moves every outdated pin: the engine first, then each module by the engine just installed,
  each step re-pinned exactly, compiled and committed as `dt update <name>` does. `--from`, `--allow` and
  `--no-commit` pass through.
- **`dt install` now also installs drifted packages:** a declared package installed at another version than
  `package-lock.json` (else an exact `package.json` pin) names — what a teammate's pushed upgrade looks like after a
  pull — is installed again, like a missing one. `dt status` shows them in a `drift:` block, `dt status --json` as
  `drift`. Before, `dt install` reported such a checkout ready and it ran on the old packages.
- **API, additions only:** `updateCheck(ws, { from? })`, `installDrift(ws)` and their row types `UpdateCheckRow` and
  `InstallDriftRow`.
- **The desktop app needs 0.53.0 or later**, and offers to run `dt update --all` on a workspace below it.

## 0.52.0 — `dt web` is retired; the app reads repo facts from the engine

Nothing to do but `dt compile`. The desktop app is now the one surface for people, and the engine has
two APIs over the same code: the `dt` CLI for agents and the exported API the app loads in-process.

- **`dt web` and `dt serve` are retired.** Typed without an extension that answers them, each exits 2
  and names the desktop app instead of printing an install line. `@dreamteamer/web`, `@dreamteamer/http`,
  `@dreamteamer/protocol`, `@dreamteamer/ui` and `@dreamteamer/ui-legacy` get no new releases; versions
  already on npm keep working, so `npx -p @dreamteamer/protocol@0.3 dt-nav migrate` still migrates
  old nav settings.
- **API, additions only:** `aheadCount(repoRoot)` — the commits a repo has that its upstream does not,
  as `dt commit` reports them — and `moduleRows(store)` — every compiled module record as `{ id, fields }`,
  the enumeration `--module` validation reads — with its types `ModuleRecordRow` and `ModuleFields`.
  Pending records were already public: `commitPending(store, { dryRun: true })` is what `dt status` and
  `dt changes` print from. The app needs 0.52.0 or later.

## 0.51.0 — git modules and record layers are removed

`dreamteamer.git_modules` was the one way to bring a module in from a git repository, and the way a
workspace read another workspace's records (a *record layer*). Both are gone: modules arrive under
`modules/<id>/` or from npm (`dt install <spec>` takes a git URL), and a workspace reads its own records.

- **An empty `"git_modules": {}` is harmless.** Every `dt init` seeded one; compile now prints
  `⚠ package.json: dreamteamer.git_modules is no longer read — delete the empty key`. Delete it and
  `git_modules/` from `.gitignore` at your convenience.
- **A populated `git_modules` fails compile**, naming the key. Vendor each module into `modules/<id>/`
  (or `dt install <git-url>`), drop the clones and the key, then `dt compile`.
- **Gone from the CLI:** `dt install --clone`, the bare `dt update` that pulled clones forward (`dt update`
  now needs `<name>` or `--engine`), `dt exports --layer`, `dt get --referrer`, and `-w <layer-name>` —
  `-w <path>` still targets any workspace. Each is refused as an unknown flag or usage error.
- **`dt exports` still keeps `dreamteamer-exports.json`**, and `check` and writes still accept a reference
  the manifest vouches for. With no layer to read a holder from, `dt exports` no longer adds entries — it
  drops the ones a record here now holds, and (when every record is read) the ones nothing references.
- **Output shapes:** a `dt changes` / `dt commit` change no longer carries `layer`; `dt status` has no
  `layers:` block; `migrate-stubs` drops `--layers`.
- **The engine's own dev clone is gone too.** `git_modules/dreamteamer` no longer shadows the installed
  engine. Link a checkout instead: `npm install ../dreamteamer` (or `npm link`), after `npm run build` there.
- **API:** `GitModuleEntry`, `installClone`, `Storage.layers`, `Storage.roots`, `Store.rootsOf`,
  `Store.layered` and `Store.layerOfFile` are removed; `Store.external`, `Store.vouched`,
  `Store.checkRefs` and `Store.validate` lose their layer argument; a module's `channel` is `inline | npm`.

## 0.50.0 — the engine is TypeScript

Nothing to do but `dt compile` for a workspace that installs the engine from npm: the package is the
compiled `dist/`, and it still runs on Node 20. Two things move:

- **The migration scripts moved to `dist/scripts/`, as `.js`.** The commands in older sections below
  name `node_modules/dreamteamer/scripts/*.mjs`, which no longer exists from this release on. Run them as:

  ```bash
  node node_modules/dreamteamer/dist/scripts/migrate-descriptors-v2.js --root . [--dry-run]
  node node_modules/dreamteamer/dist/scripts/migrate-stubs.js --root . [--dry-run]
  ```

- **A module can keep every build output in `dist/`.** Two optional `dreamteamer` keys, for module
  authors; a module without them behaves exactly as before:
  - `"skills": "dist/skills"` stages the module's skills from its build instead of `skills/`, so a
    TypeScript skill script ships compiled with nothing generated beside its source. The staged path
    (`.dreamteamer/skills/<id>/…`) does not change. A declared folder that is missing or empty fails
    compile naming it — a `modules/` copy of such a module runs its build first.
    `dt add` / `set` / `rm` / `rename skills/<id>` refuse a skill staged from a build and name its source.
  - `"scripts": { "<name>": "<file>" }` names the module's runnable scripts, and the new verb
    **`dt run <module> [<script> [<arg>…]]`** runs one by name — the workspace root as cwd, arguments
    passed through, exit code returned — or lists them. Replace a path into a package
    (`node node_modules/@x/y/bin/check-records.mjs`) with `dt run y check-records` once the module
    declares it; its `UPDATING` note says when. `run` is now a core verb, so an extension of your own
    that contributes a `run` command is refused — rename it.
- **A linked checkout of the engine needs a build.** `dt` runs the compiled `dist/` in a checkout
  as in the npm package, and says "not built" when it is missing: run `npm install && npm run build`
  in the checkout, and again after pulling it.

## 0.49.1 — four fixes for upgrades and everyday writes

Nothing to do but `dt compile`.

- **The nav migration command runs as printed.** The refusal `dt install` and `dt update` print for a
  workspace whose nav is still in `.vscode/settings.json` named a protocol version that was never
  published and an editor version that was never released. It now says `npx -p
  @dreamteamer/protocol@0.3 dt-nav migrate` and the editor 0.27 or later, and the 0.49.0 steps below
  are corrected the same way.
- **`dt set` and `dt add` accept what `dt check` accepts.** A reference to an id no root here holds
  that your repo's `dreamteamer-exports.json` vouches for (its holder not read here) is written, where
  it was refused as dangling, so such a field no longer needs a hand edit. A manifest entry whose
  holder IS read here and lacks the id is refused, naming that holder. A reference into a collection
  whose `${env:…}` storage cannot render on this machine is accepted too, as `check` passes it.
- **`dt update` compiles with the version npm just installed.** The compile after npm runs in a fresh
  process, so a source kind or harness the new version of an extension contributes is in the runtime
  at once — no second `dt compile`. A new version whose extension entry cannot load now refuses the
  update at that compile and puts package.json, the lockfile and node_modules back, as `dt install`
  does; 0.49.0 moved the pin and failed in the setup half.
- **`.env.example` follows what is installed.** The blocks compile writes (`# declared by <package>`
  or `# <description> (module <package>)` over a `KEY=` line) now follow the declarations: a key whose
  declaring package changed is re-attributed, and a key no installed package declares any more is
  dropped — the first compile after this upgrade may do both, and says so per key. A key your own
  `dreamteamer.vars` declares stays, and nothing is dropped while a declared git module or dependency
  is not on disk yet. A line in any other shape is left as it is — so a block of your own that you
  want kept should not use those two comment shapes.

## 0.49.0 — module presets and the nav document (CR-dt-008)

Nothing to do but `dt compile` — **unless your workspace still keeps its nav in editor settings**
(below). Records do not change, and a workspace on today's modules keeps compiling.

- **`dreamteamer.preset` makes a package a module preset**: `{ "<package>": "<exact version>" }`, the
  modules it installs, each pinned. A preset ships no kind folders, no `modules/` and no UI bundle. `dt install <preset>` installs every
  member at its pin and the preset last, all exactly pinned. `dt update <preset>` moves the installed
  members to the new pins and installs a member new to that version. It never re-installs a member
  you removed, and a member moved down needs `--allow downgrade`. `dt status` (and `--json`) lists the
  members, absent and drifted ones included, and `dt list modules` shows `preset · N members · M
  installed`. Updating a composed package that a later version turns into a preset (core 0.11 →
  core as a preset) installs every member on that first update; ownership of each collection moves to
  its module and no record moves. A module that depends on a preset may reference its members'
  collections, and `dt check modules/<id> --alone` walks presets.
- **`dreamteamer.nav` names a module's nav fragment**, a `nav.yaml` in the package. After `dt install`
  and `dt update` compile, the fragments of what they installed are merged into the workspace's own
  `nav.yaml` (tracked, at the root) and committed with them. The merge only adds rows the file does not
  place yet. A fragment that places another module's collection refuses the call, with everything put
  back — the compiled runtime included. A `nav.yaml` that does not read refuses an install or update
  that ships a fragment before npm writes; one that ships none never reads the file. `dt check` warns on a `nav.yaml` name that resolves to nothing or is listed twice. A
  collection's `display.nav.order` and `section` still compile and are ignored, and `dt reorder
  collections/<c>` (which wrote that key) is refused, naming nav.yaml. The grammar is in
  `references/ui-views.md`.
- **`dt check` warns about record files under `data/` that no collection reads** — a folder whose
  collection left with a module (notebooks and wikis out of rnd) — naming the folder, its records and,
  when a package in `node_modules` defines it, that package. A warning; the exit code is unchanged.
- **`dt check modules/<id> --alone` judges what the tarball ships**: a source folder its `files` list
  leaves out refuses it (on the module and on every dependency or member it packs), and a module preset
  member nothing here holds is named with its pin.
- **`dreamteamer.provides` is kept legal and ignored** through 0.49. Nothing reads it, and `dt install`
  no longer refuses "a package an installed one already provides".
- **A workspace whose nav is in `.vscode/settings.json`** (`dreamteamer.navGroups`, `navOrder` or
  `navHidden` set, and no `nav.yaml`) — in this order:
  1. `npx -p @dreamteamer/protocol@0.3 dt-nav migrate` (or open the workspace once in the editor 0.27
     or later), on the engine and core you have now. It writes `nav.yaml` from the tree you see today.
  2. `dt update --engine` — never refused for nav settings.
  3. `dt update @dreamteamer/core`
  4. `dt update @dreamteamer/rnd`

  Skip step 1 and step 3 refuses before npm writes anything:
  `✖ your nav settings are not saved to nav.yaml yet — run: npx -p @dreamteamer/protocol@0.3 dt-nav
  migrate (or open this workspace once in the editor 0.27 or later), then run this again; --allow
  nav-reset skips it`. `dt install` refuses the same way for a package that ships a fragment or is a
  module preset. `--allow nav-reset` (on `dt install` and `dt update`) starts `nav.yaml` from the
  fragments instead. The settings stay in the file, unread from then on.
- **For hosts**: `readNavDoc`, `validateNavDoc`, `writeNavDoc` and `applyNavFragments` are on
  `import('dreamteamer')` (never `dreamteamer/records`).
- **Messages**: `dt <verb>` for an extension verb this workspace lacks now says `dt install
  @dreamteamer/<package>`, where it said `npm i`. For `dt web` and `dt serve` that package is
  `@dreamteamer/web`, which serves both now; `@dreamteamer/http` is deprecated.

## 0.48.1 — two setup fixes, and the README rewrite

Nothing to do but `dt compile`.

- **`dt doctor` refuses a secret-path file as `dt status` does.** A credential file that is missing,
  not a file, or readable by other users is no longer handed to the module's checks; doctor shows it
  as a warning row with the `chmod 600` fix, where it used to read ✔.
- **`dt update` of a module runs the new version's setup unit.** The setup half now runs in a fresh
  process after npm, so the 0.48.0 note below ("run `dt setup` once after an update") no longer applies.
- **Docs:** the README is rewritten; FAQ.md is new, and EXTENDING.md carries "Writing a module".

## 0.48.0 — writing a module on the engine alone (CR-dt-007)

Nothing to do but `dt compile`. Nothing an existing workspace's records do changes, and every module
written for 0.47.0 keeps working unchanged. New, for module authors:

- **An `env` action** — `env: { KEY: value }` on a setup action — is written into `.env` by the engine
  (confined, fingerprint-checked, never printed). `apply` is optional; `inspect` must be synchronous
  (an `async` one is refused at load). A unit that uses `env` floors on `>=0.48.0`.
- **`dreamteamer/testing`** — `createWorkspace`, `pack`, `install`, `run`, `engineMeets`, `ENGINE` — a
  module's own suite on the real engine with `node --test`.
- **`dt check modules/<id> --alone`** — packed, installed into a fresh workspace with only its declared
  dependencies, compiled, checked: exit 0 means publishable.
- **`dt add modules --extension --package <npm name>`** scaffolds a publishable module: the floor, the
  `files` list, a README, an extension entry with one setup unit. Every new module now also gets
  `type: module`, `dreamteamer.engine` and a README.
- **`dt check`** names a module that lists `dreamteamer` under `dependencies`; a `peerDependencies`
  floor on the engine prints `dt update --engine`, never `npm install dreamteamer@…`.
- **Redaction** of a unit's failure text also strips e-mail addresses, home folders and long tokens,
  and no longer touches a `<placeholder>` or a check's fix line.

`references/writing-a-module.md` is the whole path.

Known: `dt update` of a module runs the version it replaces for the setup half (the extension was loaded
before npm installed the new one) — run `dt setup` once after an update to see the new unit's view.

---

## 0.47.0 — the CLI-first module lifecycle (CR-dt-006)

Nothing to do but `dt compile`. Nothing an existing workspace's records do changes. What changes is
how a workspace is MADE and how a module is ADDED:

- **`dt init` does it all.** From an empty folder: pins the running engine exactly, writes the
  skeleton, installs, compiles, checks, runs the safe part of any declared module's setup, turns the
  folder into a git repository (when it is not one) and makes one commit scoped to what it wrote.
  Inside an existing repository: the same scoped commit, your staged work untouched. `--no-git`,
  `--git <remote-url>` (adds `origin`, never pushes), `--no-compile`, `--from <dir>` (a folder of
  tarballs for an offline preset). It still refuses, before writing anything, a path that links out of
  the folder and an engine of another version declared, locked or installed. **`init --ready` is gone**
  — it was never published; plain `init` is what it did, plus git.
- **`dt install <spec…>` brings a module in**: a name, `name@version`, `./file.tgz`, `./folder` (a
  development link), a git URL. It installs the module and every module its `dreamteamer.dependencies`
  names, refuses before npm writes anything (a package with no `dreamteamer` key, an engine floor this
  engine does not meet, a ring, a version installed differently, a package an installed one already
  `provides`), pins exact versions, compiles (a refusal restores `package.json`, the lockfile and
  `node_modules`), runs the module's safe setup and commits `package.json`, `package-lock.json` and
  what setup wrote. `--from <dir>` resolves names from a folder of tarballs. npm 7 or later. Run again,
  it finishes what an interrupted run left (a stale runtime, uncommitted files, a setup not run); a
  mistyped `--input` is a warning after npm has written, never an abort.
- **`dt update <name>[@version]`** is install one pin later: the whole resolved closure is installed
  (a version that adds a `dreamteamer.dependencies` entry brings it in), compiled, its new units' safe
  setup run, one commit. `--engine` moves the engine's own pin; a downgrade needs `--allow downgrade`.
- **A module declares its setup as units** — the `setup` key of its extension contribution:
  `[{ id, version: 1, inputs, inspect, plan, apply }]`. The engine drives every unit the same way and
  never learns a module's name. `dreamteamer.provides` on a composed package lists what it composes.
- **`dt setup [<unit>]`** resumes, repairs, verifies (`--verify`) and signs in (`--authorize`, in a
  terminal); inputs come from `--input id=value`, the environment, the declared default, or a terminal
  prompt; downloads, network and machine changes ask y/n or run under `--allow <kind>`; `--skip` records
  a skip in `package.json`. The old "`dt setup` is gone" refusal is gone.
- **Exit codes, for scripts:** every setup-driving verb exits 0 when done (pending consent and the owner's
  steps are printed, not errors), **1 when a unit's apply failed** (its blocked line names it; an
  install itself stands and is committed), 2 on usage, 3 when a required input is missing.
- **Known, not in this release:** workspace search isolation (`@dreamteamer/search` still asks the
  global qmd index and may return another workspace's results) ships with the portable-HQ change, not here.
- **`dt status` has a setup section** — one honest line per unit: `ready` (and `verified <date>` when a
  live check wrote its receipt), `configured` with what is still unverified, `skipped`, `blocked`, `no
  setup`. `dt doctor` renders a unit's checks as rows; `blocked` is bad, so `--strict` fails on it.

## 0.46.1 — three install defects the first review of 0.46.0 found

Nothing to do but `dt install`. Upgrade if you read a clone whose own declarations can change under you.

- **A link is never mistaken for a clone.** A clone that agreed with the top at its first install and was
  given a link, then changed its declaration (another ref or url), had its need resolved as nested — and
  `install` re-pointed the shared top-level clone THROUGH the link, moving what every other reader sat on,
  and the board flipped it between refs on every run. Now the link is replaced by the nested clone, and
  `offRef` never judges or moves anything through a link.
- **A link resolves at any depth.** A need declared by a nested copy was linked as `../../<name>` from two
  levels deeper and dangled; the board reported it missing for ever. The link is now relative to wherever
  the declarer sits.
- **Compile follows a restored layer.** `dt install` judged `compile` before the git modules step ran, so a
  layer it had just cloned left `✔ compile: fresh` and a runtime that did not know the layer's package or
  data path. The board now runs `compile: git modules were just restored` after that step, as it already
  did after `dependencies`.

---

## 0.46.0 — what a clone NEEDS is installed from the enclosing workspace, the npm way

Nothing to do but `dt install`. Read this if a clone under your `git_modules/` is a workspace whose records
reference another layer — a project attached as a record layer that names the org's people layer.

- **A clone's needs are its committed `dreamteamer-exports.json`** (0.45.0): the packages it names as holding
  ids its records reference. Those are its `dependencies`; everything else in its `git_modules` is its
  `devDependencies`, which `dt install` never installs for you — a nested workspace that reads a whole
  organisation does not make you read it. A clone with no manifest needs nothing. A need is matched to the
  clone's `git_modules` entry whose name is the package name, scoped or not (`@northwind/org` → `org`); one
  no entry provides is said: `⚠ git_modules/<clone>: dreamteamer-exports.json names <package>, which no
  git_modules entry of the clone provides`. To make a project's needs installable, run `dt exports` in it
  (or `dt exports --layer <clone>` from a workspace that reads it) and commit the file.
- **Each need is cloned ONCE at your `git_modules/<name>`** and `<clone>/git_modules/<name>` becomes a symlink
  to it (`../../<name>`), excluded in the clone's `.git/info/exclude` when its `.gitignore` does not already
  cover `git_modules/`; `dt -w <clone> status` lists the layer installed and the clone's own compile finds it.
  Needs are transitive. The install line says for whom: `… cloning <url> → git_modules/<name> (<ref>) — for
  git_modules/<clone>, …`, and `dt status` ends the layer's line with `· via git_modules/<clone>, …`. The
  hoisted layer is READ here, with the union of every declarer's `records` list; a nested `module: true` is
  not hoisted.
- **Your declaration overrides a clone's**, ref and url alike (npm `overrides`): install warns
  `⚠ git_modules/<name>: this workspace's declaration overrides git_modules/<clone> (ref <theirs>), …` and
  `dt status` ends the line with `· overrides …`. Two clones that disagree with each other while you say
  nothing: the first is hoisted and the second gets its own copy NESTED under it,
  `git_modules/<clone>/git_modules/<name>`, as npm nests a second version — `… cloning … — nested:
  git_modules/<name> is <url> (<ref>)`, and under the clone's status line `↳ <name> nested @ <sha> — …`.
  Nothing is refused. A clone of its own already standing where a link would go is left as it is and drawn
  as `↳ <name> its own clone @ <sha>, not a link to git_modules/<name>`.
- **`dt update` pulls a hoisted clone forward too** (not a nested copy — update that one in place). A
  workspace cloned on its own is unchanged: it is the root, and installs everything it declares.
- In-process: `declaredGitModules(pkg, root)` in `workspace.js` — `{ map, nested, mismatches, unmet }` — is
  the one resolution `install`, `update`, `layerEntries` and the install board read.

---

## 0.44.1 — a revision is a commit id or HEAD

A security fix. Upgrade now if you run `dt serve` (`@dreamteamer/http`) or the editor, which hand a
revision from a request to the engine. There is nothing else to do.

- **`dt diff --hash`, `dt revert --hash`, `historyDiff` and `store.revert` take a commit hash (4 to 40
  hex digits) or `HEAD`, and refuse anything else** with `"<value>" is not a commit id — give a commit
  hash (4 to 40 hex digits) or HEAD`, before git runs. Before 0.44.1 the string reached git as given,
  and git reads a revision that starts with a dash as an option — some of which write files. A branch
  or tag name, `HEAD^` and `HEAD~1` are now refused here too: take the hash from `dt history`.
- **`dt changes --since` and `deriveEvents` keep `HEAD~<n>` and a date** besides a hash and `HEAD`;
  anything else is refused with the existing `--since "<value>" is neither a date (YYYY-MM-DD) nor a
  commit` sentence. `deriveEvents`' second argument takes a hash or `HEAD`.
- Every git call that carries one of these revisions puts `--end-of-options` before it, which needs
  **git 2.24 or newer** (2019).

## 0.45.0 — cross-repo references without stub records: `dreamteamer-exports.json`

⚠ **Stub records are removed.** A record carrying `stub: true` (0.41.0–0.44.x) no longer yields: the
field is gone from every schema, so such a file fails `dt check` with `unknown field "stub"`, and beside a
real record of its id it is the duplicate both name. `dt stub` and `dt add --stub true` are gone. If your
repos hold stubs, do this in one sitting:

```bash
npm install dreamteamer@0.45.0        # in EVERY repo that holds stubs and every workspace that reads one
npx dreamteamer compile
node node_modules/dreamteamer/scripts/migrate-stubs.mjs --root . --layers --dry-run   # read it
node node_modules/dreamteamer/scripts/migrate-stubs.mjs --root . --layers             # one commit per repo
npx dreamteamer check                 # here, in each migrated repo alone, and in each of their readers
```

Run it from the workspace that READS the most of them (`--layers` covers its installed layers): an entry
then gets the live label and holder of the record it stood for. A repo nobody else reads runs it in itself.

- **`dreamteamer-exports.json`** at a repo root lists each id that repo's own records name and no file of
  it holds — its display name and the package name of the workspace holding it; ids and names only. It is
  generated and committed by **`dt exports`** (`--layer <name>` writes a layer's from this workspace's view,
  `--dry-run`, `--json`); never edit it by hand.
- **`dt check`** reads the manifest of the repo the referring record sits in — never a layer's layers. A
  reference no root answers is **external** (an `ℹ` line) when the manifest lists it and its holder is not
  read here, and dangling when the holder IS read and lacks it. The live record wins wherever it is read.
  The layer-only `⚠` line now ends `dt exports`; a manifest `dt exports` would change or drop an entry of
  is named stale; `--strict-export` makes both violations for this workspace.
- **`dt get <ref> [--referrer <ref>]`** on an external id exits 1 naming its label and holder (`--json`:
  `$external`); in-process, `store.external(collection, id, { referrer })`.
- **A conflicted manifest:** keep the union of both sides' entry lines, then `dt exports`. During a merge
  `dt exports` writes the file and leaves the commit to you.
- `dt get --json` no longer carries `$stub` / `$shadows`, and `dt add --json` no longer carries `$shadows`.

---

## 0.44.0 — a workspace's own records resolve standalone

Nothing to do but `dt compile`. Read this if your workspace reads record layers, or is read as one.

- **`dt check` may print new `⚠` lines in a workspace with layers.** `⚠ <target> resolves only
  through layer <L> — named by N records here (…); a workspace reading this one sees it dangle. dt stub
  <target>`: one of your records names a record only a layer holds, so a workspace that reads yours
  without that layer sees a dangling reference. And `⚠ <file> is a stub a layer shadows, and its
  <mirror> mirror is stale … dt relations rebuild <collection>`. Neither changes the exit code. A
  workspace with no layers prints exactly what it printed before.
- **`dt stub <collection>/<id>`** writes a stub of the layer's record into this workspace: the fields
  its schema requires of that record, `stub: true`, and its incoming mirrors. It yields to the layer's
  record wherever both are read. A `format: binary` record cannot be a stub; the warning names the
  fix in the referring field.
- **`dt check --strict-export`** turns both lines into violations (exit 1) — the gate for a
  workspace other workspaces read. In-process: `check(ws, { strictExport: true })`.
- **`dt add <collection> --id <id> --stub true` over an id a layer holds now writes** the stub, with
  its incoming mirrors; it used to be refused `already exists`. Without `stub: true` it still is. A
  `unique` field no longer counts the layer's record of the SAME id as taking its value.
- **`dt relations rebuild <collection>`** now also writes the mirrors of this workspace's own stubs a
  layer shadows, and an owner write (`add`, `set`, `rm`, `revert`) keeps them current.

---

## 0.43.0 — an extension's check may warn

Nothing to do. An extension whose `check` contribution returns an item with `warning: true`
(`{ file, message, warning: true }`) now has it printed as a warning — `⚠ <file> — <message>
(<extension>)`, after the schema's own notes — and **not counted**: a workspace with warnings and no
violations still prints `✔ 0 violations` and exits 0. An item without the mark is a violation, as
before. `contributedViolations(ws)` carries the mark through, so an editor that hands the list to
`check(ws, { extra })` reaches the same verdict as `dt check`.

For extension authors: the engine exports `CHECK_WARNINGS = true`, and the `dt` handed to `activate`
and to `check` carries it. On an engine without it, a warning item would be counted as a violation,
so return warnings only when `dt.CHECK_WARNINGS === true`.

---

## 0.42.0 — `dt changes` reports what this turn changed, a module's floor on another is checked at compile, an extension speaks in `dt next`, and a package's view can be overlaid

Nothing to do but `dt compile` for most workspaces. Read the first section if a script of yours runs
bare `dt changes`, the second if a module of yours declares npm `peerDependencies`.

### `dt changes` reports what this turn changed, and every reply that wrote records ends with it

Nothing to do but `dt compile` (it writes one new sentence into the harness block). One verb's
default changed — read the first bullet if a script of yours runs bare `dt changes`.

- **`dt changes` now answers "what did I just change".** Bare `dt changes` is the UNCOMMITTED state —
  every repo that holds records (the workspace, each record layer, a module's own clone), each
  against its own HEAD — where it used to be the last commit's own changes. ⚠ **The old default is
  `dt changes --since HEAD~1`.** `--since <sha|YYYY-MM-DD>` keeps its grammar and now folds the
  uncommitted state into the commits since then, per record (created then deleted inside the window
  is not reported; a record moved inside one repo is one update). Each record carries `change`
  (`created` / `updated` / `deleted`), `ref`, the workspace-relative `path`, `repo`, the record
  `layer` it was read from and `committed`; the human output opens with the report line
  (`records — contacts: 1 created, 2 updated · issues (project-a): 1 created`), then one row per
  record, then the count. `--json` is `{ since, head, events, collections }` and every 0.41.0 key of
  an event (`type`, `collection`, `id`, `path`, `repo`) is still there. `--since` with no value is
  refused. `-w <layer>` runs it in the layer, as for every verb.
- **`dt commit` ends with the same block for what it published** — the report line and one row per
  record with `· committed <sha>` (`· uncommitted` on `--dry-run`). It replaces the
  `    <verb> <collection>/<id>` rows that followed each repo's `✔` line; the `✔` lines are
  unchanged, and so is `dt commit --json`.
- **The `using-dreamteamer` skill carries the rule**: a reply that follows a write ends with the
  record report — measured with `dt changes` (or `--since <the sha before the first write>` when the
  turn committed), line one verbatim, every record as a markdown link to its workspace-relative path,
  a deleted record as its ref, a layer write as `<collection> (<layer>)`, only the session's own
  writes, and nothing when nothing was written. The compiled `CLAUDE.md` / `AGENTS.md` /
  `GEMINI.md` block repeats the rule in one sentence and points at the skill for the format.

### a module's peerDependencies floor on another module is checked at compile

Nothing to do for most workspaces. A module may now state the lowest version of another module it
needs — or that it breaks below — as a top-level npm `peerDependencies` range in its package.json
(npm's own field; never inside `dreamteamer`, where `peerDependencies` is the retired spelling of
`peer_collections`). npm already refuses such an install; compile now refuses it too, on every
channel — a `git_modules` clone, a copy under `modules/`, or an npm install that went around the
peer check (`--legacy-peer-deps`, `--force`):

```
✖ compile error: module "@acme/planner" 0.4.1 needs "@acme/people" >=0.2.0 (its peerDependencies) — this workspace has 0.1.1, from node_modules.
  fix: npm install "@acme/people@>=0.2.0"
```

Compile fails closed, so the previous runtime stands until the sibling is upgraded. Only a module
this workspace actually has is checked: an absent one is `dreamteamer.dependencies`' business, and an
entry naming a plain npm package is ignored. A range the built-in checker cannot read (`||`, a
hyphen or a two-sided range) is warned and not verified, exactly like `dreamteamer.engine`. An engine
before this one ignores the field, so a module never needs a higher engine floor to declare one.

### an extension can say a line about a record in `dt next`

Nothing to do. Extensions gain one contribution key, `next: ({ root, ws, collection, ids }) → [{ id, text }]`
(synchronous). `dt next <collection>/<id>` prints each line under the bound commands — `● <ref> — <text>
(<extension>)` — and `--json` carries them as `notes: [{ id, text, by }]`, an empty list when nothing is said.
A `next` that throws is one `✖ <extension>: next failed — …` line and `dt next` still exits 0. The public
API exports `contributedNotes(ws, collection, ids)`, the one implementation the editor will call for a row
and a page. The first consumer is `@dreamteamer/core`'s live sessions: *in session by <agent> since <time>*.

- **A script that parses `dt next --json`** sees one more top-level key, `notes`. The existing keys are
  unchanged.
- **An extension built for this engine that returns `next` does not load on an older one** — an older
  engine refuses an unknown contribution key. Feature-detect it: contribute `next` only when
  `dt.contributedNotes` exists.

### overlay a package's view or default display; move a view between modules

Nothing to do but `dt compile`. Two refusals became writes:

- **Saving a ui-view an installed package ships** (`dt set ui-views/<id> …`, or Save in a surface)
  no longer refuses: it writes an `overlay: true` source of that id in the workspace module carrying
  only what differs, and compile merges it onto the package's view (deep; `null` removes a key).
- **`dt set collections/<c> display.…` on a package's collection** no longer refuses: the display
  keys that differ land in a workspace overlay, and `<c>` is added to the workspace module's
  `peer_collections`. Any other collection-level key is still the owning module's.
- **`dt set ui-views/<id> module=<m>`** moves a view's source into another module (new; `moveUiView`
  in the public API).

---

## 0.41.0 — a project layer reads by what it is, stub records yield, and `-w` names a layer

Nothing to do but `dt compile` for most workspaces. Three things to know if you read record layers,
declare a field called `stub`, or type `--vault`.

- **A `git_modules` clone that names its `workspace_module` is a record layer without `records:`.**
  What the clone IS decides it now: its own package.json naming `dreamteamer.workspace_module`
  makes it a workspace, so every collection both workspaces have reads its data folder. A clone that
  names none is a bundle, unchanged. **`records:` is optional and still narrows** — an existing list
  keeps working exactly as before, and can be deleted when you want every collection read.
  `module: true` no longer needs `records:` (it is refused, naming the entry, when the clone has no
  workspace module). A declared clone that is NOT on disk cannot say what it is, so it is read as a
  layer not installed: compile warns `⚠ layer <name> (git_modules/<name>) is not installed`, and
  `dt check` and `dt status` say so too. After the upgrade, expect at compile:
  - an `ℹ layer <name>: <collection> is not read from the layer — …` line for a collection that
    cannot layer (module-owned, placed, env-pointed) when the clone holds files for it — skipped,
    never a failure, where naming it in `records:` stays a compile error;
  - a `⚠ layer <name>: git_modules/<name>/data/<folder>/ holds N files and no collection here reads
    it` warning for a project folder whose collection this workspace does not install. Install the
    module to read them, or list the collections you do want in `records:`.
  - ⚠ **a clone you used as a BUNDLE whose package.json happens to name a `workspace_module`** is
    now read as a layer, and its `modules/` stop compiling. Remove the key from the clone, or point
    the entry at the modules you want another way. `dt status` lists, per layer, the collections
    FOUND in it.
- **`stub: true` on a record makes it yield.** One real record plus any stubs of the same id: the
  real one answers wherever it sits — this workspace or a layer, either direction — and `dt check`
  is clean with an `ℹ` counting the shadowed stubs. Two real records are still a violation. Stubs
  only: the first root answers. `dt add` of an id only stubs hold is allowed and prints
  `shadows N stubs (<layer>…)`; `dt rm` of the answering record says which stub now shows;
  `dt get --json` carries `$stub` and `$shadows`. `dt rm` of the record that answers over a stub is
  not refused for the references the stub keeps resolving. ⚠ **`stub` is now an engine-owned field
  on every collection that can be layered**, like `created` (not on module-owned, placed or
  env-pointed collections, which can never yield) — a module that declares its own `stub` field fails
  to compile, naming it. Rename that field (`dt rename-field`) before upgrading.
- **`--workspace <name|path>` (`-w`, also `--workspace=<x>`) replaces `--vault`.** It accepts a
  record layer's git_modules name as well as a path — a bundle's name, or a path that is not a
  workspace root, is refused naming why: `dt add tasks "…" -w project-alpha` lands the record in the layer and prints
  `✔ project-alpha · data/tasks/…`. An undeclared name is refused with the declared list. `--vault`
  still works, silently, for this minor and is dropped in the next. ⚠ A path INTO `git_modules/`
  (`--vault git_modules/<clone>`) used to run the verb in the workspace AROUND the clone — a write
  meant for the layer landed in the reader. It now runs in the clone. The flag reaches that one
  command: it is not passed on through the environment, so a process the command starts (a git hook,
  an extension spawning `dt`) resolves its own workspace from its own directory — inside a layer
  clone, a bare `dt` answers the reading workspace's union, as before. ⚠ The flag is consumed before
  any verb sees it, so a collection field named `workspace` can no longer be given as
  `--workspace <value>` on `dt add` — use `dt set <ref> workspace=<value>` for it.

---

## 0.40.0 — where a record lives, collapsed form sections, an unread `data/` warned about

Nothing to do but `dt compile`. Everything here is additive; one new compile warning may appear.

- **`dt get --json` and every `dt list --json` row carry `$file` and `$repo`**: the
  workspace-relative file the record was read from and the repo that commits it (`.` for the
  workspace, `git_modules/<clone>` for a record layer). A record in an env-pointed folder outside
  every repo answers its absolute file and `$repo: null`. The keys are `$`-prefixed so they never
  overwrite a field a collection authors as `file` or `repo`; a script that already reads those
  outputs is unaffected unless it rejects unknown keys.
- **`dt set` / `dt rm` name the repo they wrote to** when it is not the workspace's own:
  `✔ <ws> · updated in git_modules/<clone>`, or `— outside every git repo here, never committed`
  for an env-pointed record. A write in the workspace's own repo prints as before.
- **`display.form.sections[].collapsed: true`** draws a form section shut, after every other
  field. Absent unless authored; compile refuses a non-boolean, naming the section. An engine before
  0.40.0 ignores the key and draws the section open, so a module may author it before its consumers
  upgrade.
- **`compile` warns when an npm-installed module ships a `data/` folder nothing reads.** An npm
  module cannot hold records, so such a folder's records never appeared, silently. The warning names
  the package and the folder and the two remedies (vendor it, or install it as a git module). If the
  module's OWN script reads that folder (an installer copying templates out of it), declare
  `"ignore": ["data"]` in its `dreamteamer` block and the warning goes away. The official modules
  that do this declare it from their next patch release.
- **`init` and `compile` recommend `Anthropic.claude-code`** beside the studio extension in
  `.vscode/extensions.json`. An id already named anywhere in the file counts as present, so one you
  listed under `unwantedRecommendations` is never added back; a jsonc file missing one is left alone
  with a warning naming it.

---

## 0.39.0 — an env-pointed `storage.path`: a collection kept in a per-machine folder

Nothing to do but `dt compile`, unless a descriptor already carries a `${…}` template in
`storage.path` — which until now compiled and then wrote into a literal folder named
`${env:NAME}` inside the workspace, every verb reporting ✔. That is the defect this fixes, and such
a folder is now yours to move: its files are nobody's records any more.

- **`storage.path: ${env:NAME}/<subpath>`** (also `${userHome}/…` and `${workspaceFolder}/…`) is
  rendered by `compile`, per machine, through the one renderer `dt resolve` uses, against the
  workspace's `.env`. `add`, `list`, `get`, `check`, `relations` and `commit` read the rendered
  folder; the record's id and reference are unchanged. A path that renders inside the workspace is
  an ordinary root; one that renders outside is **outside every git repo here**.
- **An unset or empty var is a loud refusal, never a literal folder.** `compile` warns, naming the
  collection and the var, and stamps the collection unavailable on this machine; every record verb
  on it then refuses with the same two names. `check` says once that the collection is not read here
  (and does not flag references into it) and stays green — a per-machine folder being absent on
  another machine is its normal state, exactly as an uninstalled record layer is.
- **`dt commit` never fails on such records and never commits them.** A collection whose folder is
  outside the workspace is reported on its own line — `· <collection>: <folder> is outside every git
  repo here … never committed` — when it is named as a target, or holds records in an unscoped
  commit. `dt history`, `dt diff` and `dt revert` on such a record say the same in one sentence.
- **`dt status` gains a `storage:` block**, one line per env-pointed collection: the rendered folder
  beside its template, or `✖` and why it cannot render.
- **Declare the var.** A module that ships such a collection lists the var in its own
  `dreamteamer.vars` (the workspace's list also counts); a var declared nowhere warns at compile,
  naming the collection and the var, and still renders. It combines with neither
  `storage.owner: module` nor `storage.under`, and a record layer may not list the collection —
  each a compile refusal naming the collection.

`storageOf(d)` (public API) gains `external` and `unavailable`; the compiled block carries the same
two keys.

---

## 0.38.0 — a command folder is a namespace

Nothing to do but `dt compile`, unless a module keeps a command in a subfolder of `commands/` — it
never did by any documented convention, but if one does, its id changes:

- **`commands/rnd/design.command.md` has the id `rnd/design`** (its frontmatter `name` must say the
  same), compiles to `.claude/commands/rnd/design.md`, and is typed **`/rnd:design`** — the spelling
  the orientation block, the bindings section, the commands index and `dt next` now all use. A
  binding names it `commands/rnd/design`. One folder deep by convention: a family of commands shipped
  by one module takes its id as the folder, so the family reads as one group in the picker.
- A command at the top of `commands/` is unchanged: `commands/find.command.md` is still `find`,
  `/find`, `commands/find`.

---

## 0.37.0 — a record layer may also contribute its workspace module

Nothing to do but `dt compile`. One additive key on a record-layer entry:

- **`module: true`** beside `records` compiles the clone's workspace module —
  `modules/<workspace_module>`, as the clone's own package.json names it — as a module source of this
  workspace, the way a bundle's module compiles: agents, skills, commands, command-bindings, ui-views,
  mixins and collections, with a `modules/<id>` record whose `path` points inside the clone. A
  project's own agent is then dispatchable from the workspace that reads the project as a layer.
  The records half is unchanged, the clone's nested `git_modules/` are still never read, and an
  extension entry in that module is not loaded.
- **Compile refuses, naming the entry,** a clone that names no `workspace_module`, a module whose id
  is `default` (name the project's module after the project), an id another module here already
  holds, and `module: true` on an entry with no `records` — such an entry is already a bundle.
- **`dt status`** adds `· module <id>` to the layer's line, and the module is listed with the others.

`discoverModules` (public API) returns `layerRefusals` beside `modules`, and a module it found this
way carries `layer: <entry name>`.

---

## 0.36.0 — record layers and `storage.owner`: four defects, and `dt commit` reports every repo

Nothing to do but `dt compile`. Four defects in what 0.35.0 shipped, each now covered by a test that
failed against it:

- **`dt rename` of a workspace-own record in a layered collection** threw `no such record` on the NEW
  id — the destination was looked up in the index, where a record that does not exist yet is not.
  Every rename of a top record failed the moment any layer listed the collection, clone on disk or
  not. The same lookup broke `dt rename` of a `format: binary` record in every workspace; both derive
  the destination now, and an opaque record keeps its extension.
- **Renaming a module-owned record that a workspace record names rolled back under `auto_commit`** —
  the rewritten workspace file was staged inside the module's clone as `../../data/…`. A file under no
  known clone now commits in the workspace, so the rename lands one commit per repo.
- **`dt changes` reported nothing for a commit made in a layer's clone.** `deriveEvents` now samples
  every root of every collection, and each event carries `repo` (`'.'` for the workspace) and `path`,
  both of which it always had at runtime and the typing now declares. The signature is unchanged:
  `--since` is still one sha or date, resolved to a commit date in the workspace and from there to each
  repo's own sha.
- **`dt commit` across several repos, when a later one refuses** (a hook, say): the earlier commit
  stood, the failing repo's index was left staged, nothing was printed, exit 1. There is still one
  commit per repo and no transaction across them — what changed is the report. The failing repo's index
  is reset and the failure names the hook's first line; the commits that landed are printed; the repos
  after it are NOT attempted and are reported as left pending, to be published by running `dt commit`
  again once the failure is fixed. The `--json` result gains `failed` and `pending` rows beside
  `blocked`.

---

## 0.35.0 — `storage.owner`, and record layers

Nothing to do but `dt compile`. Two additive pieces, both about records living in more than one repo:

- **`storage.owner`** — a descriptor's storage block may name whose repo holds the records:
  `owner: module` keeps them beside the module's sources and commits them to the module's clone;
  `owner: workspace` (the default) keeps them in the workspace's `data/`. A module's `owns_data: true`
  keeps its meaning and now only moves the default, so one module can ship a shared list (`people`,
  `owner: module`) beside per-workspace working sets (`tasks`, the default). An overlay may not set
  it, and `dt rm modules/<m>` refuses on records actually inside the module folder rather than on the
  flag alone.
- **Record layers** — a `git_modules` entry that lists `records: [<collection>…]` is another
  workspace cloned for its records: each listed collection reads that clone's data folder as a root
  below this workspace's own. Reads are the union; a new record goes to the write root; an edit of a
  layer's record lands in place and commits in the layer's repo; an id two roots hold is a `check`
  violation; a layer's findings print under their own heading; mirrors are kept per repo. Such a clone
  is not unpacked as a bundle of modules, which is the one behaviour change — a clone carrying a
  workspace manifest was a bundle before, and still is unless its entry lists `records`.

`history` and `revert` on a module-owned record now run git in the module's clone; both returned
nothing for such a record before.

---

## 0.33.1 — Windows: compile, check and record ids

Nothing to do but `dt compile`. On Windows, 0.33.0 joined compile's runtime keys and stored paths with
`\`, while everything that reads them matches `/`:

- any workspace whose collections list a mixin failed to compile — `mixin "…" does not exist (have: none)`;
- no skill file was mirrored into `.claude/skills`, and the collections and skills indexes in the
  harness blocks rendered empty;
- an id with a folder in it (`2026-10-08/x`) read back with a `\`;
- `dt revert` reported `no content at <sha>` and changed nothing.

All four use `/` on every OS now. A runtime compiled by 0.33.0 on Windows reads as stale until the
next compile. CI runs the first-run smoke on `windows-latest`; the rest of the suite does not pass
there yet (`dt install`'s npm step among it), so Linux, macOS or WSL remain the tested hosts.

---

## 0.33.0 — descriptor format v2, and module seams

**Collection descriptors have one format now, v2, and this engine reads nothing else.** A descriptor is
a `fields:` block in dreamteamer's own field vocabulary (no JSON Schema, no `x-*` keys), one relation
spelling (`mirror_of`, declared on the mirror), `mixins` in place of collection-templates, `overlay:
true` in place of `extends:`, and one `display:` block for every surface. ui-views, command-bindings and
the `dreamteamer` block of `package.json` move to the same vocabulary. Records do not change: no file
under `data/` is rewritten by the upgrade.

A workspace still holding a v1 source does not compile. Compile lists every such file in one message:

```
✖ compile error: 3 source(s) are in the v1 descriptor format, which this engine no longer reads:
    - modules/default/collections/visits.collection.yaml
    - modules/default/ui-views/today.ui-view.yaml
    - modules/default/command-bindings/summarize.command-binding.yaml
  convert the workspace once: node node_modules/dreamteamer/scripts/migrate-descriptors-v2.mjs --root .
  then dt compile and dt check — UPDATING.md has the walk.
```

**Do, in one line:** upgrade the engine, then every module you consume, then run the converter over
your own sources, then compile and check. Change records only where `check` names them.

### 1. Before you start

1. **Start from a clean tree** (`git status` prints nothing), on a branch or a throwaway clone for the
   first run.
2. **Record the baseline on 0.32 and keep the output:**
   ```bash
   npx dreamteamer compile; echo "compile=$?"
   npx dreamteamer check;   echo "check=$?"      # or your own check chain
   npm test;                echo "test=$?"
   ```
   Save the record count of every collection (`npx dreamteamer list <collection> --json`) and the output
   of one or two commands you rely on — a `dt next <record>`, a filtered `dt list`. Section 6 compares
   against them.
3. **If `check` is not clean now, fix that first**, or you cannot tell what the upgrade did.
4. **Know how each module reaches you**: an npm package, a `git_modules/` clone, or an inline copy
   under `modules/`. The converter rewrites the sources under your `--root` only. A module you consume
   is converted in ITS repo, and you take its v2 release.

### 2. Upgrade the engine, then the modules

A module whose descriptors are v2 declares `"engine": ">=0.33.0"`; 0.32 cannot read it, and 0.33 cannot
read a v1 one. So, in this order:

1. `npm install dreamteamer@^0.33.0`, and confirm with `npx dreamteamer --version`.
2. Move every module to its v2 release.
   - **npm:** bump the dependency and `npm install`.
   - **`git_modules/`:** change the ref in `dreamteamer.git_modules.<name>.ref`, then
     `npx dreamteamer install`. A clone whose checkout is not the declared ref (a branch, tag or sha) is
     fetched and moved, one line each: `git_modules/<name>: <old sha> → <ref> (<new sha>)`. A clone
     with uncommitted changes, or with commits on no remote, is refused by name and left as it is —
     commit, stash or push there first. Compiling stale module content against this engine is where
     most first refusals come from, so read that line before section 3.
3. Do not compile yet. Your own v1 sources are refused until section 3.

### 3. Convert your own sources

The converter ships in the package. Dry run first; it prints its plan and writes nothing:

```bash
node node_modules/dreamteamer/scripts/migrate-descriptors-v2.mjs --root . --dry-run
node node_modules/dreamteamer/scripts/migrate-descriptors-v2.mjs --root .
```

Both runs end with one plan line, and a second run prints zeros everywhere — the converter is
idempotent, and a source already in v2 is skipped:

```
migrated: descriptors 89 · fields 1271 · relations folded 34 · enums merged 1 · mixins 7 · views folded 17 · views converted 32 · bindings converted 19 · packages 4 · instructions renamed 1 · harness files ignored 3
```

| count | what it converted |
|---|---|
| `descriptors` | `*.collection.yaml` sources rewritten to v2, overlays included |
| `fields` | field definitions inside them |
| `relations folded` | relations rewritten to the one spelling: a `mirror_of` field on the target. A mirror on another module's collection goes into an overlay of it in the owner's module |
| `enums merged` | an `enum` and its `x-choices` merged into one enum map |
| `mixins` | `collection-templates/<id>.collection-template.yaml` moved to `mixins/<id>.mixin.yaml` (a package's npm `files` gains `mixins`); a `collection-templates/` folder left holding nothing but OS litter is removed |
| `views folded` | `default: true` views folded into their collection's `display` (a filtered one cannot fold, and is converted as a named view) |
| `views converted` · `bindings converted` | ui-views and command-bindings rewritten to v2 keys |
| `packages` | `package.json` `dreamteamer` blocks moved to snake_case, `disable` entries to `modules/<id>` or `<kind>/<id>` |
| `instructions renamed` | `dreamteamer.md` renamed `DREAMTEAMER.md`, through `git mv` when it is tracked, so the index follows a rename that only changes case |
| `harness files ignored` | root `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `NOTEBOOKLM.md` added to `.gitignore` |

It never touches `data/`, `node_modules/` or `git_modules/`, and it edits each YAML document in place, so
a comment stays on its key. Read the diff anyway: it is your schema.

After the plan line it prints `⚠` lines. Each one is a fix you owe by hand:

| `⚠` line | what to do |
|---|---|
| `<owner>.<field> → <target>.<mirror>: the target's descriptor is not in this tree — add …` | The target lives in a module you consume. Add the printed field to an overlay of the target in your module. |
| `folded into an overlay of <c> (…) — an overlay needs "<owner>" in this module's dreamteamer.dependencies` | Add the dependency (`dt set modules/<m> dependencies=modules/<owner>`), or declare `<c>` in `peer_collections`. |
| `a list with untyped items became type: string, many: true — dt check confirms the records agree` | Run `check`. Records whose items are not strings fail it (section 5). |
| `type "<t>" has no v2 equivalent — kept as written; fix it by hand` | Pick the type from the field vocabulary. |
| `record_title "<t>" names no string field to open with — dropped, so the default (title · name · subject) applies` | Nothing, unless you want a different label. |
| `x-title-template on a reference is dropped …` · `x-display is dropped …` | Nothing: a reference is labelled by its target's `record_title`. |
| `nav.label "<l>" is dropped — a collection's nav entry reads its title` | Set the collection's `title` if the label mattered. |
| `dreamteamer.<k> is not a key the engine reads, and compile refuses it — …` | Remove the key, or move what it held where the engine reads it. |
| `<file> carries no generated block, so it stays tracked and is not ignored — …` | Nothing, if the file is yours. If compile should own it, move its text into `DREAMTEAMER.md`. |

Then stop tracking the generated harness files once, as the run prints:
`git rm --cached CLAUDE.md AGENTS.md GEMINI.md`.

**The keys, v1 to v2.** The converter writes all of these. The table is for reading the diff, and for a
source you write by hand from now on:

| v1 | v2 |
|---|---|
| `schema: { properties, required }` | `fields: { <f>: { type, required: true } }` |
| `id: { generate, pattern }` | `ids: { from, pattern }` |
| `title_template` | `record_title` |
| `{ type: string, format: date \| date-time \| uri \| email }` | `type: date \| datetime \| url \| email` |
| `{ type: string, format: markdown, x-body: true }` | `{ type: markdown, body: true }` |
| `{ type: array, items: { type: X } }` | `{ type: X, many: true }` |
| `x-reference: <c>` · `'*'` · a list | `type: <c>` · `type: reference` · `type: [a, b]` |
| `x-reference-soft` | `soft: true` |
| `x-inverse` on the owner · `x-inverse-of` on the target | `mirror_of: <field>` on the target, only |
| `x-unique` · `x-on-delete` · `x-sensitive` | `unique` · `on_delete` · `sensitive` |
| `enum` + `x-choices` | `enum:` a list, or a map of value → `{ label, description, icon, color, background }` |
| `type: object, properties` · `additionalProperties` | `type: object, fields` · `type: map, values` |
| `allOf` | `constraints` |
| `list_fields` · `sort_field` | `display.list.columns` · a `type: position` field, or `display.list.sort` |
| `icon` · `order` · `group` | `display.nav.icon` · `.order` · `.section` |
| `group: system` | `internal: true` (the engine's and the workspace module's collections only) |
| `storage.codec: file` · `storage.extensions` | `storage.format: binary` · `storage.accept` |
| `storage.under: { field, path }` | `storage.under: { parent, subfolder }` |
| `templates: [collection-templates/x]` | `mixins: [x]` |
| `extends: <base>` | `overlay: true` |
| ui-view `path` · `target` · `layout` · `options` · `default` | `route` · `scope` · `display.<block>.layout` · `display.<block>.options` · the collection's own `display` |
| binding `target` · `can-enter` · `can-exit` | `scope` · `available_when` · `done_when` |
| `peerDependencies` · `workspace-module` · `git-modules` · `owns-data` · `data-path` | `peer_collections` · `workspace_module` · `git_modules` · `owns_data` · `data_path` |
| `disable: [<module>/<entity>]` | `disable: [modules/<id>]` or `[<kind>/<id>]` |
| `dreamteamer.md` | `DREAMTEAMER.md` |

### 4. Compile, check, test

```bash
npx dreamteamer compile; echo "compile=$?"
npx dreamteamer check;   echo "check=$?"
npm test;                echo "test=$?"
```

Fix the refusals in section 5 until all three exit 0. Two kinds of `⚠` warn and never fail, because
fixing them is a record change you schedule yourself:

- a field name that is not snake_case, or an enum value that is not kebab-case — `dt rename-field` and
  `dt rename-value` rename one everywhere, in one commit;
- a collection name the inflector cannot singularise — set `singular` if `dt add` should take another word.

### 5. The refusals you may meet, and the fix for each

**Two providers of one extension verb.**

```
✖ extension @dreamteamer/<x> contributes the command "<verb>", which <copy> already owns — uninstall one, or switch it off: add "modules/<copy>" to dreamteamer.disable in package.json
```

This engine loads extension code from `git_modules/` as well as npm and workspace modules, so an inline
copy of an extension now collides with the published one. Delete the copy (`git rm -r modules/<copy>`),
compile, and confirm `dt help` lists the verb once.

**The engine floor.**

```
✖ module <id> needs engine "<range>" — this is <version>, so none of its content is compiled. Upgrade dreamteamer, or disable the module.
```

A module was upgraded before the engine. Do section 2 in order. A module depending on it fails too.

**`internal: true` on a module's collection.**

```
✖ compile error: collection "<c>": `internal: true` is reserved for the engine's collections and the workspace module's — module <m> ships a domain collection (…).
```

Under `git_modules/` or `node_modules/` this is almost always a stale checkout: re-clone (section 2).
In your own module, delete the line.

**A `record_title` that opens with a non-string field.**

```
record_title opens with "date", a date field — its first token is what `dt add <collection> "<title>"` fills, so it must be a string field
```

Open it with a string field, or delete it so the label falls back to the default.

**A list whose items are not strings** (from `check`):

```
✖ data/<collection>/…/<id>.<suffix>.md
    field participants.0: {"Speaker 0":"Alice"} must be string
```

A v1 untyped list accepted anything. YAML reads an unquoted `- Speaker 0: Alice` as a one-key map. Quote
the items (`- "Speaker 0: Alice"`) with a script you dry-run first, or declare the field `type: object,
many: true` if maps were meant. Quoting is valid on 0.32 too, so it can land before the upgrade, in its
own commit.

**A `format: binary` collection that declares fields.**

```
collection "<c>" is `format: binary`, so a record is the file itself and has nowhere to store "<f>" — its fields are ext and bytes, read from the file. …
```

Drop the fields, or make it `format: md` with a field naming the file.

**An unknown `dreamteamer` key, a lower-case `dreamteamer.md`, a v1 view key.** Each is named with its
fix; the converter writes all three, so meeting one means a file it did not reach — run it again over
that root.

### 6. What behaves differently once it compiles

- **`created` is the engine's.** The store stamps it at `dt add`, before the id is generated, so
  `ids.from` may name it. Writing it is refused (`created is written by the engine (stamped when the
  record is added) — nothing was written.`). A record that predates the stamp reads `created` from its
  id's date when its ids are made from `created`, else from the commit that added the file. Re-check
  any script that set `created` by hand.
- **`derived` and `virtual` fields refuse a write**, naming why. `id` and `last_modified` are virtual.
- **`unique` is enforced on its own**, not only on a relation: a second record with the same value is
  refused before anything is written.
- **Relations are declared once, on the mirror.** A scalar mirror needs its owner reference
  `unique: true`; a many mirror of a unique owner is refused. A mirror onto another module's collection
  is an overlay of it, and an overlay of a collection named in `peer_collections` applies while that
  collection is installed and is inert while it is not. A reference to an absent peer compiles and is
  not checked until the peer is installed.
- **Constraints on a `many` field apply to each item**: a `pattern`, `minimum` or `maxLength` on a list
  is checked per item by writes and by `check`.
- **Nested ids** (`storage.under.id: nested`) make a placed record's id begin with its parent's id; a
  change of parent is a `dt rename`.
- **Filters take `$today` and `$now`** in `--where`, view filters and binding conditions. Any other
  `$token` is refused, where it used to match nothing.
- **`dt reorder` replaces `dt move`** — a record by its `type: position` field, a collection by
  `display.nav.order`. `dt move` is an unknown verb.
- **`dt rename-value <collection> <field> <old> <new>`** renames one enum value in the enum, its default,
  constraints, view filters, binding conditions and every record, in one commit. `rm-field` refuses
  while another position still names the field, and lists each one.
- **`dt fmt [<collection>]`** formats descriptor and mixin sources: block style (a flow mapping, or a
  flow sequence holding one, becomes block; `enum: [a, b]` stays), top-level keys in canonical order,
  `fields` and the keys inside each field untouched, every comment kept. It is opt-in, idempotent,
  commits itself through the compile gate, and skips sources under `git_modules/` and `node_modules/`.
  `--dry-run` lists the files it would change.
- **The harness files.** The instructions source is `DREAMTEAMER.md`. The generated block now sits at
  the TOP of `CLAUDE.md`, `AGENTS.md` and `GEMINI.md`, with your instructions below it, and the system
  collections are listed first, under their own heading. Those files are gitignored build output:
  a bare clone gets them from `dt compile`.
- **Module records** project `peer_collections` under the package key's own name.
- **`dt doctor`** renders the engine's readiness rows, then each extension's, as READY / DEGRADED /
  UNAVAILABLE with the fix on each row (`--strict` exits non-zero, `--json` for a script). An extension
  can also contribute violations to `dt check`: a guard you chained into `scripts.check` by hand that its
  module now contributes runs twice — remove the hand-chained call.
- **A date id in another zone.** An id derived with `{{ <date-time> | date:… }}` renders in the value's
  own offset. Existing ids keep; a new record made on a machine in another zone may get a different id
  than 0.32 gave.
- **Tests that read descriptor source text** (grepping for `x-reference:` or a v1 key) break once the
  file is v2. Read the compiled descriptor through the accessors `records-api` exports (`fieldsOf`,
  `storageOf`, `targetsOf`, `displayOf`, …) instead.
- **The VS Code extension** needs its 0.33-compatible release. Install it after the engine and reload
  the window.

### 7. Acceptance walk

Quote each exit code; never grep a suite for `# pass`.

1. `npx dreamteamer compile` exits 0.
2. `npx dreamteamer check` exits 0 with `0 violations`.
3. Every domain collection holds exactly the baseline number of records. The expected system deltas:
   `collection-templates` is gone, `mixins` holds one record per converted template, and `modules`
   loses one per inline extension copy you deleted. Any other difference is a defect: stop.
4. `npm test` exits 0.
5. The commands you saved in section 1 print the same output. `dt help` lists each extension verb once.
6. `git status --porcelain data/` is empty, unless `check` asked for a data fix, and then the diff
   touches only the records it named.
7. Commit with explicit paths — `git add modules/ package.json package-lock.json .gitignore
   DREAMTEAMER.md`, plus the test files you changed — and `git rm --cached` the harness files.

### 8. Rollback

The upgrade changed sources and `package.json` only:

```bash
git reset --hard <the commit before the upgrade>
git clean -fd modules                  # the mixins/ files the converter created
npm ci && npx dreamteamer install && npx dreamteamer compile && npx dreamteamer check
```

The check after rollback matches the section 1 baseline exactly.

---

## 0.32.0 — relationship-based storage

**A collection may keep its records INSIDE the folder of the record they belong to.** One line on
the child's `storage` — `under: { field: company, path: meetings }` — puts a meeting whose `company`
is `companies/northwind` at `data/companies/northwind/meetings/<id>.meeting.md`; one with no company
stays in `data/meetings/`. Still one collection, same ids, same `meetings/<id>` references; the owner
field moves the file. The parent must be `shape: folder`. Declaring, adopting on existing data and
working with it: `skills/using-dreamteamer/references/collections.md` and `records.md`.

**Do:** nothing. No `under`, no change — every existing workspace reads, writes, checks and commits
exactly as before. Adopting it is three explicit steps (parent to folder shape → `dt relocate` →
`under` on the child → compile → `dt relocate`), and compile never moves a file.

### New

- `dt relocate <collection>[/<id>] [--dry-run]` moves record FILES to where the compiled descriptor
  puts them — a placed record whose folder disagrees with its owner field, or a `<id>.<suffix>.md`
  in a collection that became `shape: folder`. Ids and references are untouched; a source with
  unpublished changes, or an occupied destination, refuses the whole plan.
- `dt relocate <collection> --to-root` is the reverse: every placed record back into the collection's
  own folder, ids unchanged — the step before removing or changing `storage.under`. **Compile refuses**
  a descriptor that drops or changes `under`, or moves the parent collection's `storage.path`, while
  records still sit inside parent folders, naming that step; nothing is ever moved by compile.
- `relocate` refuses the whole plan over a dangling or malformed owner field, an occupied destination,
  an unpublished source or a destination behind a symlink; `--dry-run` reports the problem.
- `check` reports `placed under … but <field> is …` for a file not where its owner puts it, names a
  file-shape record left in a folder-shape collection, and names every symlink inside a parent
  record's folder (nothing behind one is read or written). It changes nothing.
- `Store.recordDirs(d)` (public API): every directory a record of the collection can sit in — what
  to ask git about. `Store.dir(d)` is unchanged and is the collection's OWN folder, not an
  enumeration; a surface that passes it to `git status` sees only the fallback root of a placed
  collection.

### Changed only for a placed collection

- `rm` of a parent holding records inside its folder refuses, `--force` included.
- A write (`set`, `rm`, `rename`, `revert`) to an id two files claim refuses; `check` names both.
- `revert` of an owner change moves the file back; `commit` stages both paths of a move.
- `collections rename` of a placed collection is refused for now.

---

## 0.31.0 — the lean core

**Core is now records + the workspace compiler.** Five capabilities left core, nothing old is kept
as an alias, and **the extensions they move to are not published yet**:

| you ran | status |
|---|---|
| `dt prove …`, `dt list proofs`, `dt status` proofs line, a `proofs/` folder | gone from core. A module's `proofs/` folder is now a compile error ("not a known kind") — deliberately: an unvalidated proof is a claim nothing checks. Delete the folder, or stay on 0.30.x |
| `dt land worktrees/<n>`, `dt add/list/get/rm worktrees…`, the worktree hooks | gone from core; `dt install --print-adapters` renders only the session-start hook — re-merge it |
| `dt start` (the REST api) | gone from core |
| `dt export notebooklm …`, the `notebooklm` harness | gone from core; a `notebooklm` entry in `dreamteamer.harnesses` warns as an unknown harness until an extension contributes it |
| `dt setup`, `dt start\|stop\|open\|rm container …`, `dt list containers\|images`, `dt export\|import container …` | gone from core. Existing containers, volumes and exports are untouched |

**Do:** if you depend on one of these, stay on 0.30.x until its extension ships — or carry the code
as a workspace module that declares `dreamteamer.extension` (below). A moved verb typed against core
fails with exit 2 and says it left core.

### A public API, and `src/*` is closed

`import … from 'dreamteamer'` is the API (`src/api.js`, typed by `src/api.d.ts`); package `exports`
hides every internal file. **Do:** a script that imported `dreamteamer/src/<file>.js` imports the same
names from `dreamteamer` instead. `openWorkspace(root)` (async) is the handle a compile or schema
operation needs when the workspace has extensions installed.

### Extensions

A workspace module (`modules/<id>/package.json`) or a direct dependency whose package.json declares
`"dreamteamer": { "extension": "./entry.js" }` is loaded by every `dt` invocation — a workspace module
needs no package and shadows a dependency of the same name, `dt status` lists it, and `dt help` appends its usage. The contract is
`skills/using-dreamteamer/references/extensions.md`.

### Smaller things

- `express` is no longer a dependency: the install is ten packages, not seventy-seven.
- `containers`, `images` and `proofs` are no longer core collections; `storage.driver` is gone from
  the collection meta-descriptor. A descriptor still carrying `storage.driver` is a compile error
  naming its file — delete it (it would otherwise become a writable folder of fake host records).
- `dt init` commits only the files it wrote; unrelated staged work in an existing repo stays staged.
- `dt install --hook` in a linked worktree closes with "commit your records here" instead of naming
  `dt land`.
- `dt install`'s first step is `dependencies` (was `engine`): it runs npm when ANY declared direct
  dependency is missing, not only the engine, checks afterwards that every one resolves, keeps every
  WORKING linked package (a dev engine) as the link it was — a dangling link is left for npm to
  replace — and compiles, whatever the plan said, once npm has installed something, with the
  extensions npm just installed. A workspace that declares no dependencies no longer runs npm at all.
- The exported `installCommand(ws, argv)` reopens with `openWorkspace` by default, as the CLI does.
- `dreamteamer.disable` switches off a scoped package by its full name (`@scope/kit`) or its module
  id (`kit`) — its code and its content together, including every module a package
  of modules bundles.

---

## 0.30.0

**Nothing to do for records.** The container driver changes what a `dt start container` makes, so a
container created by 0.29.0 keeps its old shape until it is recreated (plain `rm` + `start` — the
volumes survive).

### `--template hq` resolves to hq 0.6.0, not `:latest`

The default template tag is the image release this engine is tested against (`DT_TEMPLATE_TAG`,
now `0.6.0`), and `dt setup` no longer writes it into `~/.dreamteamer/.env`, so the next engine
upgrade moves it. **Do:** if your `~/.dreamteamer/.env` has `DT_TEMPLATE_TAG=latest` (written by an
older `dt setup`), delete that line — otherwise `--template hq` keeps resolving to `:latest`, which
still points at an image from before the URL token.

### Each container gets its own network

`dt start container <name>` creates a user-defined bridge `dreamteamer-<name>` (labels `dreamteamer=1`,
`dreamteamer.name=<name>`) and attaches the container to it ONLY — two workspaces on one machine no
longer share Docker's default bridge. `dt rm container` removes it, and a create Docker refuses
removes the network and volumes that attempt made. A network of that name that dreamteamer did not
make is refused rather than joined.

The network alone does NOT isolate one workspace from another: on Docker Desktop (measured 29.3.1)
a container on one user-defined bridge reaches another by IP and through
`host.docker.internal:<its published port>`. Isolation is the image's egress firewall, applied by
its root entrypoint before the editor and agents start with no capabilities — so the container is
created with `CapAdd: ["NET_ADMIN"]`, and no other added privilege. An image without that firewall
gets the capability and does nothing with it, and its workspaces are not isolated from each other.

### The editor listens inside, the URL carries the image's token

The container gets `DT_LOCAL_BIND=0.0.0.0`, so the image's editor answers the port mapping; the host
side stays `DT_BIND` (loopback). An image that lists `url-token` in `/opt/dt-image/features` (hq
0.6+) holds a URL token its proxy checks: `start` and `open` read it by `docker exec` as root and
print `http://localhost:<port>/?tkn=<token>` — on that one line only, never in a file or `--json`
output (under `--json` every human line, that one included, goes to stderr and stdout is exactly the
JSON document; `open` and `stop` honour `--json` too),
and on macOS opened through `osascript` on stdin rather than a process argument (elsewhere it is
printed for you to open). `dt start container <name> --rotate-token` replaces it. An older image
gets the plain URL, as before.

### A bare URL opens the machine home

`editor_url` and the printed URL are `http://localhost:<port>/` — the machine home, every workspace
in it — rather than `?folder=/workspaces/<name>`. `--workspace` (its own) or `--workspace <w>` asks
for one workspace. `dt open container` on a stopped container is now refused, naming `dt start`.

### `--mount` is narrower

Targets must be under `/workspaces`, `/home/node`, `/files` or `/mnt` after `..` is normalised
(`/etc`, `/opt`, `/usr/local/bin` are refused), and `/workspaces` itself is refused beside the three
own volumes. A bind whose host source lies inside — or is — another bind source of the same
container is refused. No mount target may lie at or under another mount's target, the three own
volumes included — so `/files/team`, `/home/node/.config` and `/workspaces/<name>/x` are refused,
because Docker resolves a mount point through symlinks written inside the mount above it. A mount
that 0.29.0 accepted at, say, `/files-team` or `/files/team` moves to `/mnt/team`.

### `dt export container` and `dt import container` (new)

`dt export container <name> --out <file> [--workspace <w>]...` writes the container's workspaces —
the folders under `/workspaces`, never the home or a login — to one file, stopped container or
running. `node_modules` and `.files` folders stay behind, and so do secrets: `.env` and `.env.*` (the
`.example`/`.sample`/`.template` spellings travel), `.envrc`, `.npmrc`, `.netrc`, `.git-credentials`,
`.pypirc` and `.docker/config.json`, at any depth, and the credentials in each `.git/config` (userinfo in http(s) URLs,
`extraheader` lines) — `--with-secrets` carries them unchanged and says so. The file is encrypted with the owner
passphrase (`DT_EXPORT_PASSPHRASE`, else a no-echo prompt; never a flag); `--no-encrypt` writes a
plain `.tar.gz` and says so. `dt import container <name> <file> [--workspace <w>]... [--replace]`
reads the whole file once before writing anything — a wrong passphrase, a damaged or truncated file,
an absolute or `..` path, a symlink leaving its workspace, a hard link or device are each refused
with nothing written — then refuses a workspace that already holds files unless `--replace`, and one
that would land on the container's own layer rather than a volume. Imported folders are owned by
`node`. Import installs nothing: for a workspace with a `package.json` it prints one line naming
`npm ci && npx dreamteamer compile`, because both run code the workspace chose. `--as <name>` lands the one selected workspace in
`/workspaces/<name>` — another container's own volume folder — under `dt-new`'s name rule and the
same refusal to write to the container's own layer. The format is `docs/container-export-format.md`.

---

## 0.28.0 → 0.29.0

**Additive. `dt compile` once.** Two new collections appear in every workspace's runtime and nothing
else about records changes.

### Every request to Docker carries a timer

Docker Desktop paused, or still starting, accepts its socket and never answers, and 0.28.0 waited
on it forever — every container verb hung, and so did anything waiting on one. Now each request
has an idle timer, `DT_DOCKER_TIMEOUT` seconds (default 30; `dt setup` appends the line to a host
`.env` that lacks it), and a silent daemon fails the verb naming the knob. Idle, not total: a pull
that keeps streaming progress is never cut off. `0` disables it.

### `containers` and `images` are collections with a driver

`storage.driver: docker` is a new storage kind: the two nouns now have descriptors (`group: system`,
so they fold beside `repos`), appear in the compiled runtime and in the editor's tree, answer
`GET /api/collections/containers/records` and `…/images/records` from Docker, and refuse every REST
write with the CLI spelling (405). They have no records on disk — check, commit and the store read
zero — and the orientation block says so in its own clause.

### The workspace lives at `/workspaces/<name>`

The dev-container convention replaces the fixed `/workspace`: the volume, the editor URL
(`?folder=/workspaces/<name>`) and a VS Code attach all name the workspace. Containers made by 0.28.0
keep their old path (the `dreamteamer.workdir` label is absent, so `dt get` reads the new convention
for them and reports no workspace volume); recreate them with plain `rm` + `start` — the volumes
survive.

### `--repo`, `--mount`, `open --vscode`, and the public registry

```bash
dt start container hq-dana --template hq --repo https://github.com/example/hq-dana.git   # join an existing workspace
dt start container hq-dana --template hq --mount ~/Shared:/mnt/shared:ro --mount team-files:/files-team
dt open container hq-dana --vscode        # the Dev Containers attach URI — the host's VS Code inside the container
```

`DT_REGISTRY` now defaults to `ghcr.io/dreamteamer`, where the public images repo publishes `hq` and
`hq-agents`; a host `.env` written by 0.28.0's `dt setup` keeps its `DT_REGISTRY=dreamteamer` line
until you change it.

### `dt set collections/<c> singular=<word>` is a settable scalar

## 0.27.0 → 0.28.0

**Additive. Nothing to do in an existing workspace.** Every record verb behaves as before; `dt compile`
once, as always.

### A root `dreamteamer.md` is a compile source

A `dreamteamer.md` at the workspace root renders VERBATIM into every harness instruction file
(`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, the Cursor rules) — one place for the operator's own standing
text, carried to every harness. compile refuses a `dreamteamer.md` that quotes a managed marker,
because the file would then be rewriting the block that writes it.

### `dt` is a second bin name

`npm i -g dreamteamer` now puts both `dreamteamer` and `dt` on PATH.

### First run, made less clunky (the 2026-09-24 report from a fresh workspace inside code-server)

- **`init` writes `.vscode/extensions.json`** recommending `dreamteamer.dreamteamer-vscode`, and
  **`compile` keeps it** — created when missing, merged when present without the id, left alone (with
  a warning) when it is commented JSON the engine cannot parse. A VS Code, Cursor or code-server
  window now offers the install; nobody has to search a registry for the id.
- **`dt status` has an `editor:` line** — read from `.dreamteamer/editor.json`, which extension
  0.20.0+ writes on every boot outcome (`active` · `engine-too-old` · `engine-failed`, with its
  version, the engine it saw, the host and the time). Older extensions: `editor: not detected`.
- **A module's `dreamteamer.env` entry may be `{ name, description, example }`.** The missing-key
  warning carries the description, and **`.env.example` gains every declared key** (append-only,
  never touching a key already named, commented or not) — so the file the warning points at lists
  what it is cited for.
- **The `x-reference: '*'` warning is raised only for modules authored in this tree** (inline). A
  module from npm or a clone is its author's to fix; its consumers no longer see four warnings they
  cannot act on. The module's own CI, compiling it alone, still does.
- **`npm audit` is clean**: `yaml` 2.8.4, the transitive `fast-uri`, `js-yaml` and `qs` advisories
  resolved within their ranges. No behaviour change.

### Every record verb accepts the singular, and `add` takes the title as one bare positional

```bash
dt add task "call the bank" --status todo     # ≡ dt add tasks --name "call the bank" --status todo
dt get task/call-the-bank · dt list task · dt add-field task --name due … · dt commit task/call-the-bank
dt add rnd/project "Q4 launch"                # a namespaced singular keeps its prefix
```

- Compile stamps `singular` on every descriptor — derived by inflection (`tasks` → `task`,
  `companies` → `company`), authored on the descriptor where inflection is wrong
  (`singular: person` on `people`, `singular: meeting-analysis` on `meeting-analyses`). Nothing to
  do unless you want to author one: the derived word is there after `dt compile`.
- Compile **refuses** two collections whose name or singular coincide, naming both.
- References inside records are unchanged: `tasks/kickoff`, never `task/kickoff` — `check` still
  reports the latter as dangling.
- One bare positional on `add` fills the field the collection's `title_template` names; two
  positionals, or a title given twice, are refused. A collection labelled by `id` has no title
  field and says so.

### A workspace as a container — `containers` and `images`, over the Docker Engine API

Two driver-backed collections that need no workspace at all:

```bash
npm i -g dreamteamer
dt setup                                        # checks Docker, writes ~/.dreamteamer/.env defaults
dt start container hq-dana --template hq      # create-if-absent + start → http://localhost:8100/?folder=/workspace
dt list containers · dt get container hq-dana · dt stop container hq-dana · dt rm container hq-dana [--force]
dt list images · dt add image --template hq · dt rm image <ref>
```

- A template is an IMAGE carrying `dreamteamer.template`, `dreamteamer.ports` and `dreamteamer.modules`
  labels; `--template hq` resolves to `<DT_REGISTRY>/hq:<DT_TEMPLATE_TAG>`, or to `DT_IMAGE_hq` when the
  host `.env` pins one.
- Host ports start at `DT_PORT_BASE` (8100) on `DT_BIND` (127.0.0.1) — loopback only.
- Three named volumes per container: `dreamteamer-<name>-workspace`, `dreamteamer-<name>-home`, `dreamteamer-<name>-files`. Plain
  `rm` keeps them; `--force` removes them.
- **No token is ever injected.** The person logs in to their coding agent inside the container, once;
  the home volume keeps the login.
- `dt start` with no target still serves the REST api. `dt start tasks` (a record collection) is
  refused by name rather than answered with "unknown collection".
- No new dependency: `node:http` over the Docker socket (a named pipe on Windows). `DT_DOCKER_SOCKET`
  overrides the socket path.

## 0.25.1 → 0.26.0

**Additive, and nothing to do. A bare command behaves exactly as it did on 0.25.1.**

### `--vault <path>` runs a command against another workspace

```bash
dreamteamer --vault ../another-workspace add tasks --name "…"
✔ another-workspace · data/tasks/2026-09-15--….task.md
```

The target's schema validates the write, the target's git commits it, and **the working directory is
untouched** — which is the whole difference between this and a `cd`, whose effect outlives the
command and silently steers whatever runs next. The path resolves from the directory you typed it in;
every other relative path in the command resolves inside the target.

It is optional and changes nothing about a bare command, which still resolves from the working
directory as it always has.

### Every record write names the workspace it landed in

`add`, `set`, `rm`, `rename` and `move` now print `✔ <workspace> · …`. `--json` output is unchanged.

The reason is the failure `--vault` cannot prevent: a write aimed at one workspace and issued in
another usually SUCCEEDS, because most collection names are shared between workspaces while the
fields under them are not. Validation has nothing to object to. The confirmation line is the only
thing that can tell you, so it now does — one word, no state, nothing refused.

## 0.25.0 → 0.25.1

**A one-line repair to something 0.25.0 shipped broken. Upgrade if you use the new ordered
`id.generate` list — on 0.25.0 it does not survive `check`.**

0.25.0 taught the id generator to accept a list of templates and did NOT widen the meta-descriptor
that validates a collection, which still declared `id.generate` as `type: string`. So a descriptor
using the new form compiled fine and then failed validation with `must be string` — the feature was
unusable in exactly the workspaces it was written for. Nothing else was affected: a string template
behaved identically throughout.

If you already wrote a list-form `id.generate` and saw `check` refuse it, nothing is wrong with your
descriptor. Upgrade and re-run.

⚠ For anyone extending that schema later: the declaration is `anyOf`, not `oneOf`, and it has to be.
`check` runs ajv with `coerceTypes: 'array'`, which unwraps a one-element list into a string — so a
`oneOf [string, array]` matches BOTH branches for `['{{ name | slug }}']` and rejects it for matching
more than one.

---

## 0.24.1 → 0.25.0

**Three silent losses closed and one new way to spell an id. Nothing to migrate, and every existing
descriptor keeps working unchanged — but two of these change behaviour you may have been working
around, so they are worth reading before you upgrade.**

**`dt commit` is serialized, and the lock moved.** Concurrent publishes were abandoning records:
`commitPending` took no write lock at all, so two processes collided on `.git/index.lock` and `HEAD`
— repository-wide locks that do not care that the records are unrelated — and the loser's records
stayed on disk, uncommitted, for the next unscoped commit to sweep under somebody else's subject.
Measured on six concurrent publishes of six distinct records: five of six were left behind. The whole
verb now takes the lock, planning included, because a plan built from a `git status` taken before a
sibling's commit describes a tree that no longer exists by the time it is applied.
⚠ **The lock now lives in the git common dir, not in `.dreamteamer/`.** What it protects is shared by
every worktree of a repo, while the runtime folder is per-checkout build output — so the old location
serialized a checkout against itself and left two worktrees free to collide. **If you had tooling
that looked for `.dreamteamer/.write-lock`, it should look for `.dreamteamer-write-lock` inside
`git rev-parse --git-common-dir`.** Nothing in a workspace normally does.

**A disabled entity is no longer reported stale.** `dreamteamer.disable` entries of the
`<module>/<entity>` form were skipped by `compile` but still counted as uncompiled sources by
`status` and by the warning every tool entry prints — so a workspace with any entity disabled was
told, forever, to run a compile that could never clear it. If you have been ignoring a stale banner,
run `dt status` after upgrading: what it says now is real.

**`?dry-run=true` on the REST server no longer performs the write.** The query parameter was read by
nothing, so a client asking what a destructive schema verb WOULD do performed it — a module removed,
a collection moved, a field renamed across every record naming it. `modules:rm`, `collections:move`
and `fields:rename` now return a plan and touch nothing; every other schema write REFUSES a dry-run
request with 400 rather than guessing. **If you built a client that sent `dry-run` and relied on the
write happening, it will now be refused** — which is the point.

**`id.generate` accepts an ORDERED LIST.** New, additive, and the reason to upgrade if your values
are not in a latin script:

```yaml
id:
  generate:
    - '{{ code }}'          # used when the record has one
    - '{{ name | slug }}'   # otherwise
```

The first template whose fields are all present wins; one naming a missing field is skipped rather
than fatal, and if every template fails the last error is raised. This was previously inexpressible —
a missing field threw before any fallback could run — so the only way to keep a readable latin handle
was to make a code field REQUIRED on every record, or to pass `--id` on every write.

**And a hash id now announces itself.** A value with no `a-z0-9` in it has nothing to slug, so `slug`
falls back to a deterministic hash and the write succeeds. That has not changed — refusing would
break every workspace whose values are not latin, and existing records keep their ids — but `dt add`
now prints which field it happened to, what the value was, and the list form above. Previously an
`x1a2b3c4` id landed, passed `check`, got referenced by other records, and was discovered only when
a person read the tree, by which point renaming it was a migration.

---

## 0.23.0 → 0.24.0

**One arrival, additive: a dependency or a git clone can be a PACKAGE of modules, and `disable` can
name a whole module.** A root under `node_modules/` or `git_modules/` whose `package.json` carries the
`dreamteamer` key AND whose folder carries `modules/` is a bundle: each `modules/<name>/` with its own
`dreamteamer` key is discovered as a module on that channel, and the bundle root is never compiled. A
bare entry in `dreamteamer.disable` — no slash — drops that module at discovery, so `compile`, `status`
and `install` all see the same set; `<module>/<entity>` entries keep their meaning. Nothing changes for
a workspace whose dependencies and clones are single modules, and the workspace's own `modules/*` never
nest — a `modules/` folder inside one of them is still the unknown-folder error.

- **To consume a bundle:** `npm install <package>` or `dreamteamer install --clone <url> <name>`, then
  `dt compile`. To keep only some of its modules, list the others in `dreamteamer.disable`.
- ⚠ **A bundle's module may not declare `local-assets`** when it arrives through npm — compile refuses
  a local asset under `node_modules/`, because npm owns that folder. Keep large per-machine files
  outside the package (an env-var-addressed folder) and say so in the module's README.
- **Disabling a module another one depends on** fails with the existing "depends on X, which is not
  installed — modules present: …" message.

`dt compile`, then `dt check`, as always.

---

## 0.22.0 → 0.23.0

**One arrival, additive: a `notebooklm` harness.** `dt compile` can now write `NOTEBOOKLM.md` at the
workspace root — the notebook's configuration, the way `CLAUDE.md` is Claude Code's — with a
generated block that names every collection and the fields the export withholds, plus the exact
`notebooklm configure` invocation that applies it. Everything above the block is yours and survives
every compile. Nothing changes for a workspace that does not opt in.

- **To opt in**, add `notebooklm` to `dreamteamer.harnesses` in `package.json` and run `dt compile`.
  A workspace created by `dreamteamer init` on 0.23.0 gets it by default, like the other five.
- ⚠ **The block advises `--mode` explicitly.** An earlier draft advised `--mode default`, which
  silently discards the persona it had just written; the shipped block does not.
- **`dt land` treats `NOTEBOOKLM.md` as a managed block**, so a landing that meets a conflict inside
  the generated section resolves it by recompiling rather than aborting the whole land.

`dt compile`, then `dt check`, as always.

---

## 0.21.0 → 0.22.0

**One release, three arrivals: `install` becomes the one verb that makes a thing ready, three verb
spellings change, `dt prove` arrives with a `proofs/` source kind, and `dt export notebooklm`
renders the workspace for NotebookLM.** ⚠ **The renames are BREAKING** and fail with the
translation printed; everything else is additive. `dt compile` after upgrading, as always.

### The complete mapping

| 0.21.0 | 0.22.0 |
|---|---|
| `dt ensure <id>` | `dt install repos/<id>` |
| `dt ensure --all` | `dt install repos --all` |
| `dt update-field <c> …` | `dt set-field <c> …` |
| `dt remove-field <c> …` | `dt rm-field <c> …` |
| `dt commands <collection>[/<id>]` | `dt next <collection>[/<id>]` |

⚠ **All four retired spellings — and `dt schema`, which went in 0.19.0 — now exit 2 and print
what to type instead.** No alias layer and no deprecation window: 0.12.0's policy, because a
half-working grammar teaches the wrong shape without ever saying so. One exit code for all of them,
so a script asks "did I type a verb that is gone?" once rather than learning which retirement
exits 1 and which exits 2. Grep before you upgrade:

```bash
grep -rnE "(dt|dreamteamer)( --)? (ensure|update-field|remove-field|commands)\b" .
```

It covers the three forms a real workspace actually contains — `dt <verb>`, `dreamteamer <verb>`
(what the engine's own error strings tell you to type), and `npm run dt -- <verb>` (the optional
`--` is npm's argument separator). It does **not** match `dt list commands`, which is the `commands`
ENTITY and stays exactly as it is.

**Why each rename.** The record verbs are `add` · `set` · `rm` · `rename` · `move`, so
`update-field`/`remove-field` were a second spelling for one action inside one grammar — the field
verbs now say `add-field` · `set-field` · `rm-field` · `rename-field`. And `dt commands <ref>` (the
read verb: which bound commands apply to this record, and in which state) collided head-on with
`dt list commands` (the system entity) — one word for two things. `next` also says what it
answers: what can happen to this record next.

**The in-process exports are UNCHANGED.** `updateField`, `removeField`, `removeFieldPlan` and
`commandsFor` keep their names and signatures; only the CLI spelling moved. The internal noun-verb
calls (`commands for`, `repos ensure`) are unchanged too — they are not a surface.

### `install` makes THIS checkout ready

`dt install` used to be `install --clone <url>` alone. With no target it now walks a checkout to
ready, in this order, checking before it acts and printing a board of what it found and what it did:

1. **the engine** — `npm ci --prefer-offline` when there is a lockfile, else `npm install`
2. **`.env`** — linked from the primary when this checkout is a linked worktree UNDER the primary
   root. A worktree outside that root is skipped and says so; `--link-env` overrides for one run,
   and an `.env` the worktree carries itself is never replaced
3. **declared `local-assets`** — linked from the primary (see below)
4. **git modules** — the declared clones that are missing here are restored
5. **compile** — only when the runtime is missing or stale
6. **`dreamteamer.postinstall`** — last, if declared

It is idempotent: a second run is all "already"/"skip". `--dry-run` plans only, `--json` returns the
board as data. `dt install repos/<id>` and `dt install repos --all` are the old `ensure`, and they
are deliberately NOT part of making a checkout ready — materializing an attached repo stays an
explicit ask.

### `worktrees` — an observed CLI noun

```bash
dt add worktrees --name <n> [--path <dir>] [--base <ref>] [--temp]
dt list worktrees
dt get worktrees/<n>
dt rm worktrees/<n> [--force]
```

There is no `worktrees` collection and no record: `git worktree list` is the authority, so nothing
can drift from it. `add` cuts a linked worktree on branch `worktree-<n>`, runs `install` in it, and
prints its absolute path LAST — which is what a creation hook echoes. `--temp` is a detached sandbox
under `.worktrees/.tmp-*` with no branch.

⚠ **`rm` REFUSES by default, and the reason is named.** A worktree holds two things the primary
cannot see: records written but not committed, and commits not yet landed. `git worktree remove`
knows about neither — it checks a dirty tree and stops there. So `rm` counts dirty records, counts
commits not on the primary branch, and for a DETACHED worktree counts commits reachable from no ref
at all (naming the sha, because no branch does). If the reachability measurement itself fails, it
refuses too — a data-loss guard that cannot measure is a refusal, not a pass. `--force` is the
override, and it means what it says.

### Two new `package.json` declarations

- **`dreamteamer.local-assets`** — an array of gitignored heavy folders that a checkout SHARES with
  the primary by symlink instead of copying. Workspace-level paths are root-relative; a module may
  declare its own, module-relative. `install` links them; `compile` REFUSES a declaration that is
  tracked by git, not gitignored, engine-owned (`.env`, `node_modules`, `.dreamteamer`, `.git`), or
  escaping its module or the workspace root with `..`.
- **`dreamteamer.postinstall`** — one shell string, run LAST by `install`. Deliberately not npm's
  own `scripts.postinstall`, which fires before anything is compiled and so cannot depend on the
  runtime it would want to read.

⚠ **A gitignore pattern for a `local-assets` path must NOT carry a trailing slash.** In a worktree
the asset is a SYMLINK, and a dir-only pattern (`big-files/`) matches neither a symlink nor an
absent path — so the compile refusal fires on a path you believe you ignored. Write `big-files`.

### `dt prove` — a proof is a record, and a verdict is an exit code

**A new source kind, `proofs/`, and a new verb.** Purely additive: nothing breaks, no existing
workspace has a proof, and a workspace with none is unaffected beyond one extra line of compile
output.

A **proof** is a record that says what an artifact — a skill, a command, a command-binding, a module
script — actually does, in a form the engine can run and judge. It lives at
`modules/<module>/proofs/<id>.proof.yaml` and is hand-authored: **`dt add proofs` is refused**,
naming the file to write, exactly as skills and commands are. Every other record verb works on it
(`list` · `get` · `set` · `rm` · `rename`). Two kinds: a **gate** (run steps, judged on exit codes)
and a **live** proof (picks one record, runs its steps, and judges the post-state with `expect`).

```bash
dt prove <proof>                 # one proof — the transcript, and one of six exit codes
dt prove skills/<id>             # every proof whose `about` names that artifact — a board
dt prove --all [--kind gate|live] [--external] [--strict] [--json]
dt list proofs [--missing]
dt status [--strict]
```

**The exit code is the contract:**

| code | state | means |
|---|---|---|
| `0` | PASS | every expectation held |
| `1` | FAIL | a step failed, or an expectation did not hold |
| `2` | usage | reserved — what a RETIRED verb spelling answers, never a proof state. A bad flag or an unknown target inside `dt prove` exits `1` |
| `3` | UNAVAILABLE | this machine lacks a required var or binary — not a failure of the artifact |
| `4` | NO-FIXTURE | the `given` matched no record |
| `5` | PENDING | a `perform` step is owed a human or an agent |
| `6` | VACUOUS | every expectation ALREADY held before any step ran — **and `dt prove <artifact>` when NO proof is about it**, which would otherwise report a green board over zero questions — **and a run that declared expectations and produced NO verdict line at all** |

⚠ **`--strict` means two different things**, deliberately: on `dt prove --all` (and the artifact
form) it makes UNAVAILABLE fatal; on `dt status` it fails on a FAIL tail in the ledger and says
nothing about UNAVAILABLE.

⚠ **An `expect` row is exactly ONE of four forms** — `collection`+`where`+`count` ·
`record`+`where` · `step` · `path`+`exists` — and a row whose keys span two is a compile error. A
`path:` is resolved against the WORKSPACE root (the sandbox's, inside a `writes` proof), never the
directory `dt` was typed in.

⚠ **Two strings are contracts from this release on:** the six codes above, and the ledger path
`.dreamteamer/.proofs/<proof-id>.jsonl`. A script may branch on either.

**Inside a live proof, `{record}` is the record the `given` picked** — substituted in `run` and
`perform` steps, in a `path:` expectation, and in every string literal of an expectation's `where`,
which is what makes the commonest shape work: `where: { owner: { _eq: "{record}" } }` counts the
records pointing back at it. Every OTHER brace reaches the shell as written (`awk '{print $1}'` is a
correct step), and compile warns rather than refuses when one looks like a typo.

**The ledger** is per proof, per machine, append-only, capped at the last 50 rows, and gitignored
(it sits under `.dreamteamer/`, and the dot prefix is why compile's kind-folder wipe cannot reach
it). It is EVIDENCE, not data: `rm -rf .dreamteamer && dt compile` takes it with it, and the cost is
re-proving rather than data loss.

**`dt compile` prints one coverage line on every compile, even at zero** —
`proofs: 0 declared · commands 0/3 · skills 0/1 · scripts 0/2 · bindings 0/1` — and nudges once when
a NEW command or script compiles with no proof, naming the file to write. A first-ever compile
nudges nothing, so adopting the engine does not produce forty warnings on day one.
**`dt list proofs`** appends two computed columns — availability on THIS machine (with the fix, never
a `.env` value) and the ledger tail — and **`dt list proofs --missing`** names every artifact no proof
is about. **`dt status`** gains a `proofs:` line counting each proof's last verdict here, and
**`dt status --strict`** exits 1 when any of those tails is a FAIL.

**A `writes` proof runs in a sandbox** — a detached throwaway worktree under `.worktrees/.tmp-*`, cut
from HEAD, carrying the proof's own fixture (`modules/<module>/proofs/fixtures/<id>/data/…`), removed
the moment the verdict is in. The primary store is never touched. `--keep` leaves it for inspection
(and `dt status` counts what was left behind); `--here` is the documented opt-out for a proof meant
to run against a real record, and it says so out loud before it writes anything. ⚠ Because the
sandbox is cut from HEAD, **a descriptor that is not committed is not compiled inside it** — commit
the schema before the proof that needs it.

**What to do after upgrading: nothing.** `dt compile` as always. Then write your first proof — the
cheapest one is a gate over a script you already run by hand:

```yaml
name: export-runs-clean
about: [hr/bin/export.mjs]
kind: gate
description: the export script runs end to end and exits 0.
steps:
  - run: node modules/hr/bin/export.mjs --dry-run
```

`dt compile && dt prove export-runs-clean`. The full reference — the predicate language, the resume
protocol, the sandbox and the eval layer — is `using-dreamteamer › references/proofs.md`.

### `dt status` gains a checkout and a worktrees line

A **`checkout:`** line — primary, or linked worktree and which primary it belongs to — and a
**`worktrees:`** line: how many, how many hold dirty records, how many are ahead. So a session can
tell where it is and what work is sitting in a tree nobody is looking at. Both come from git alone;
neither costs a network request.

### `dt export notebooklm` — the workspace rendered for NotebookLM

Additive; nothing existing changes.

- **`dt export notebooklm [--out <dir>] [--plan …] [--collections …] [--instructions <tpl.md>] [--notebook <id> | --create "<title>"] …`**
  renders the workspace for NotebookLM — one hierarchical schema source, one source per collection
  (sharded by `--max-words`), the persona from a template — and with a notebook id syncs the notebook
  to match by title. Without an id it is a pure render into `.cache/dreamteamer/notebooklm/` and touches
  no network. `using-dreamteamer/references/exporting.md` has the judgment; `dt help` the flags.
- **`sensitive: true` on a collection descriptor** (`dt set collections/<c> sensitive=true`) withholds
  the whole collection from every export and names the omission in what is written.
- **`x-sensitive: true` on a field** (`dt add-field … --sensitive`, `dt set-field … --sensitive [false]`)
  projects that field out of every exported record. A description-only `set-field` carries the mark
  forward, like `x-body`.

⚠ Nothing is inferred from a field's name. **Before the first export of an existing workspace, mark
what must not travel, then read the export's report** — it prints every field it exported per
collection. `init` now gitignores `.cache/`; an existing workspace adds the line by hand if it wants it.

The sync needs the vendor CLI `notebooklm` (notebooklm-py ≥ 0.7.3) on PATH and a login the operator
made in a browser; preflight is `auth check --test`, because the bare check reports an expired session
as valid.

### `dt land` — the one MOVEMENT verb

```
dt land worktrees/<name|path> [--keep] [--dry-run] [--branch <n>] [--json]
```

Brings a linked worktree's commits onto the primary branch. Run it from the primary. It **refuses
while the primary has pending record writes** (read from the store, not from `git status` — a
landing would otherwise sweep another session's unpublished records into it), takes one
engine-owned lock, rebases a **copy** of the branch in a throwaway worktree, recompiles and
`check`s that copy, fast-forwards, then retires the worktree.

Two guarantees worth knowing before you wire it into anything:

- **A landing that cannot proceed leaves every tree byte-identical.** The rebase happens on
  `land/<name>`, never on the branch you are standing on, so a records conflict aborts with the
  paths listed by collection and nothing — not even a reflog entry on your branch — moved.
- **A worktree that CHANGED during the landing is kept, not destroyed.** Cleanliness is measured
  again immediately before the destructive step; if a session wrote a record in there while the
  rebase ran, the tree survives with `worktree kept at <path> — it changed during the landing`.
  The window is milliseconds, not zero, so **a harness hook must never delete a dirty worktree.**

The only conflict resolved automatically is the generated instruction block in the root
`CLAUDE.md` / `AGENTS.md` / `GEMINI.md`, and only when every hunk lies inside its markers — the
primary's block wins and the file is regenerated once at the end. Everything else, records
included, is surfaced and aborted. There is no union merge.

`--json` carries `kept`, read from the disk after the work, so a script can tell a retired
worktree from one that survived.

### hooks — `--hook`, and a shim because a hook has no PATH

`dt install --hook`, `dt add worktrees --hook` and `dt land --hook --dry-run` read a harness hook's
JSON payload from **stdin** (they refuse a terminal rather than blocking on it). `dt install
--print-adapters` prints the configuration for each declared harness, filled in for this workspace.

⚠ **A hook's shell reads no startup file.** A hook runs as `sh -c` / `bash -c`, and neither reads a
profile — so a hook line beginning with `npm` or `npx` can fail with *command not found* in an
environment where the same command works in the operator's terminal, with the error going nowhere.
No profile edit reaches it. The engine therefore ships `bin/dt-hook.sh`, which resolves node
absolutely (`$DREAMTEAMER_NODE` → `command -v node` → the highest `~/.nvm` version → Homebrew →
`/usr/local`) and fails loudly onto stdout when none resolves. And because npm's own shebang is
`#!/usr/bin/env node`, the engine also puts node's directory at the front of the PATH it hands to
any child that needs npm — an absolutely-resolved npm still dies at exit 127 without it.

**After upgrading:** nothing breaks — every verb above is new. To wire a harness up, run `dt install
--print-adapters`, review what it prints, and merge it into that harness's settings file yourself
(the engine does not write your config). If you commit that file, un-ignore exactly it —
`.claude/*` plus `!.claude/settings.json`, since git cannot un-ignore a file inside an ignored
directory. Only Claude Code's adapter ships in this release; the rest are documented in
`using-dreamteamer › references/worktrees.md` as they are measured.

---

## 0.19.1 → 0.20.0

**The orientation block is grouped by MODULE, and a schema write commits the block it regenerated.**
Nothing to do beyond `dt compile` — but read the first bullet, because the block lands in your
committed `CLAUDE.md` / `AGENTS.md` / `GEMINI.md` and the diff is large once:

- **MODULES AND THEIR COLLECTIONS replaces COLLECTIONS.** Each module heads its own group with its
  sentence, its namespaces, and the skills and commands it ships; its collections follow, with
  `use when` clauses as before. The workspace module comes first, then modules by title. The module
  that ships only system collections gets no group — the one `system collections` line stays. A
  hand-written module table in your own `CLAUDE.md` is now a second copy of this; delete it.
- **A module's sentence falls back to npm's `description`.** `dreamteamer.description` still wins;
  a module that authored only the top-level `description` (the one npm already asks for) stops
  reading `-` in `dt list modules` and stops rendering as a bare title in the block.
- **Three new compile WARNINGS, none failing:** a module with no description, a collection-template
  with no description (the engine's own `docs` and `entity` now carry one), and — unchanged — a
  collection with none. Each names what would otherwise render bare.
- **`use_when` is WANTED, not rare.** The meta-descriptor and `data-modeling.md` §18 now say: author
  it for every collection whose trigger is not literally "you have one of these", in both directions
  (search here first · capture here when). The two rules stand — a situation, never a procedure; and
  never a paraphrase of the description. Compile still does not warn on its absence.
- **A schema write COMMITS the harness files its gate compile regenerated** — `CLAUDE.md`,
  `AGENTS.md`, `GEMINI.md` and anything else in `dreamteamer.harnesses`, narrowed to what git already
  TRACKS in that repo. Before, every `dt set collections/…` left the three root files dirty with the
  block naming the change it had just committed, and the next unscoped `git add` swept them into
  someone else's subject. An untracked root file is still yours to add; ignored ones (`.claude/`)
  are never handed to `git add`. The manifest gains `adapter-blocks` (the root files whose managed
  block was written) beside `adapter-outputs`; older readers ignore the key.
- **Each module's `bin/` renders as `runs: bin/<file> · …`** beside its skills and commands, and the
  module record gains a `bin` field compile projects from the folder. A module whose procedure is a
  script was invisible in the block, so a fresh session planned `dt add` writes the tooling forbids.
  The pointer that the procedure exists, never its arguments — those stay in the module's skill.
- **Each collection gets a `write:` line naming only what can REFUSE a write** — required fields with
  no default, closed enums with their size (`analyte enum(103)`), and the first `examples:` value
  where one is authored. A blind session's plan was correct until its first `dt add`, which the store
  refused on a constraint the block never showed. The descriptor stays the authority; this keeps the
  first write from bouncing. A collection nothing can refuse gets no line.
- **Compile WARNS when a `use_when` restates its description** (content-word overlap ≥ 0.5) — the
  clauses that earn their tokens encode an order or a refusal; a paraphrase costs every session. Fix
  by naming the situation (search here first · capture here when), never by deleting the clause.
- **`dt init` seeds a description** on the workspace module's package.json and on the starter `notes`
  collection, so a fresh workspace does not open warning about the module init just made.
- **Field `examples:` is pinned as pass-through** — standard JSON Schema, carried to the compiled
  descriptor unchanged, never gating a write. Use it for values with a non-obvious shape.
- ⚠ **A UI CHANGE: `presentation` no longer emits a collection-level `meta.readonly` for a system
  kind.** Until 0.19.0 `system` and `readonly` were one fact, because nothing could write a compiled
  entity. 0.19.0 gave the record verbs a system write path — `set`/`rename`/`rm` on skills, agents,
  commands, ui-views, collections and modules — but this projection was not touched by that wave, so
  a skill in the workspace's own module rendered padlocked while `dt set` wrote it happily. The flag
  is DELETED rather than narrowed: writability is per RECORD (an inline module's entity is writable,
  an npm-shipped one is refused because the next `npm install` erases the edit), so one
  collection-level flag cannot say both, and on today's verb set a correct predicate would be
  constant-false. **If you consume `presentation` and disable editing on `meta.readonly`, you will
  now offer a control you did not before** — key on the per-field `readonly` (as `id`,
  `last-modified` and relation mirrors do) or on the verb you are about to offer, never on `system`,
  which is unchanged and still what puts a kind in the schema surface. Every remaining refusal is
  per record, per verb or per field, and each answers with its own sentence naming the fix.

---

## 0.18.0 → 0.19.0

**BREAKING — `dt schema <op>` is gone. System entities take the RECORD verbs.**

Modules, collections, skills, agents, commands, command-bindings, ui-views and collection-templates
have been readable with `list`/`get`/`history` since 0.10.0; they are now WRITABLE with the same
verbs, and the separate `schema` grammar is retired. No alias layer and no deprecation window —
0.12.0's policy, because a half-working grammar teaches the wrong shape without ever saying so.

⚠ **`dt schema …` fails with the translation printed**, so a stale script tells you what to type.

### The complete mapping

| 0.18.0 | 0.19.0 |
|---|---|
| `dt schema add-collection --name <c>` | `dt add collections --name <c> [--module <m>]` |
| `dt schema rm-collection <c> [--force]` | `dt rm collections/<c> [--force]` |
| `dt schema rename-collection <old> <new>` | `dt rename collections/<old> <new>` |
| `dt schema add-field <c> …` | `dt add-field <c> …` |
| `dt schema update-field <c> …` | `dt update-field <c> …` |
| `dt schema remove-field <c> …` | `dt remove-field <c> …` |
| *(did not exist)* | `dt rename-field <c> --name <f> --to <g>` |
| `dt schema add-view …` | `dt add ui-views …` |
| `dt schema set-view <id> k=v` | `dt set ui-views/<id> k=v` |
| `dt schema rm-view <id>` | `dt rm ui-views/<id>` |
| *(six manual steps)* | `dt add modules --name <id>` |
| *(no verb)* | `dt set modules/<id> description=… namespaces=… dependencies=modules/<m>` |
| *(no verb)* | `dt rm modules/<id> [--force]` · `dt rename modules/<old> <new>` |
| *(no verb)* | `dt set collections/<c> module=<m>` — moves the collection |
| *(no verb)* | `dt set collections/<c> description=… icon=… order=… list_fields=…` |
| *(no verb)* | `dt add skills --name <id> --description "…"` |
| *(no verb)* | `dt set\|rm\|rename skills\|agents\|commands\|command-bindings\|collection-templates/<id>` |
| `POST /api/schema/collections` | `POST /api/collections/collections/records?module=<m>` |
| `DELETE /api/schema/collections/:c` | `DELETE /api/collections/collections/records/:c` |
| `POST /api/schema/collections/:c/fields` | `POST /api/collections/:c/fields?module=<m>` |
| `PATCH /api/schema/collections/:c/fields/:f` | `PATCH /api/collections/:c/fields/:f?module=<m>` |
| *(did not exist)* | `PATCH /api/collections/:c/fields/:f/name` `{to}` — rename-field |
| `DELETE /api/schema/collections/:c/fields/:f` | `DELETE /api/collections/:c/fields/:f?module=<m>` |
| `POST /api/schema/ui-views` | `POST /api/collections/ui-views/records` |
| `DELETE /api/schema/ui-views/:id` | `DELETE /api/collections/ui-views/records/:id` |

**The in-process exports are UNCHANGED.** `createCollection`, `addField`, `updateField`,
`removeField`, `fieldDef`, `statedKeywords`, `saveUiView`, `removeUiView` and `workspaceSystemDir`
all keep their names and signatures (`moduleId` is an added, optional option). New capabilities are
new exports beside them: `createModule`, `renameModule`, `removeModule`, `setModule`,
`moveCollection`, `renameField`, `renameFieldPlan`, `removeFieldPlan`, `setCollectionScalars`,
`collectionSourceFileFor`, `createSkill`, `refuseHandAuthored`, `removeEntity`, `renameEntity`,
`setEntityFrontmatter`, `gatedTreeOp`, `moduleRecord`, `baseDescriptorSource`, `repoRootOf`.

### The other five changes in this release

- **A field verb follows the module that OWNS the collection.** `add-field` / `update-field` /
  `remove-field` used to write into the WORKSPACE module, so on a collection shipped by any other
  inline module they created an overlay and then failed compile with `module <ws> does not declare
  <owner> in dreamteamer.dependencies`. They now edit the owner's descriptor. **⚠ If a workaround of
  yours points `dreamteamer.workspace-module` at a module you were authoring, undo it** — that was a
  mode switch that also granted the module the workspace module's privileges.
- **A module declares the namespaces it owns.** `"dreamteamer": { "namespaces": ["hr"] }` in a
  module's own package.json; the workspace's effective set is the UNION with its own. Two modules
  declaring one namespace is a compile error; using another module's namespace requires that module
  in `dependencies`. **A workspace-level declaration a module also declares is a WARNING** and
  keeps working — `dt set modules/<m> namespaces=<ns>` removes the redundant workspace entry in the
  same write. ⚠ **Stated trade:** the namespace set is now a function of the installed module set,
  so removing a namespace-owning module re-splits every reference into it; `check` reports the
  dangle and the compile error says the namespace was declared by a module you just removed.
- **A schema commit runs in the repo that holds the source.** A write into a `git_modules/` module
  used to compile, fail to commit and roll back (that path is gitignored at the workspace root). It
  now commits in the clone and says so: `✔ committed in git_modules/hr (3f2a1c, ahead 1 — push when
  ready)`, with `dt status` showing the count. Two repos cannot commit atomically, so a failure in
  the second leaves the first standing, named in the error.
- **`module` is a field on a collection**, carrying the owner as the bare id, with `overlays` beside
  it. `owner` (the `modules/<id>` reference form) is still written and is **COMPAT for this release
  only** — it is removed in 0.20.0. Read `module`.
- **`dt init` writes an adapter for every known harness** (`claude-code`, `codex`, `pi`,
  `gemini-cli`, `cursor`) rather than `claude-code` alone. A missing adapter fails silently; a spare
  one is an empty file. Existing workspaces are unaffected — `dreamteamer.harnesses` already exists
  and wins over the seed.

### Pinning the engine version

Three surfaces, all carrying the same string, for three kinds of consumer:

- `.dreamteamer/manifest.yaml` → **`engine: 0.19.0`** — a plain semver, new in this release, for a
  consumer that has to COMPARE it. (`host: dreamteamer@0.19.0` is a display string and stays one.)
- `engineVersion()` exported from `src/compile.js` — in-process.
- `dt --version` → `dreamteamer@0.19.0` — a subprocess, and it works outside a workspace.

The VS Code extension pins a **hard minimum** and refuses to load below it with a clear message,
rather than negotiating capabilities: the failure it prevents is structural, not per-feature — an
extension built against these exports calling a 0.17 engine throws out of `activate()` before the
tree view exists, and VS Code renders that as its `viewsWelcome` text, which names the one thing
that is definitely fine.

### What to do

```bash
npm install dreamteamer@0.19.0
npx dreamteamer compile
npx dreamteamer check
```

Then grep your own scripts, skills and docs:

```bash
grep -rn "schema add-collection\|schema rm-collection\|schema rename-collection" .
grep -rn "schema add-field\|schema update-field\|schema remove-field" .
grep -rn "schema add-view\|schema set-view\|schema rm-view" .
grep -rn "/api/schema/" .
```

## 0.17.0 → 0.18.0

**Source writes round-trip.** Every schema verb (`add-field`, `update-field`, `remove-field`,
`rename-collection`, `set-view`/`add-view`) now edits a module source through a byte-restoring
Document pass (`writeSource`): comments — nested ones included — key order, quoting, flow forms and
hand-folded scalars all survive, and a verb's diff is only the mutation. Measured on a 92-source
workspace: 92/92 byte-identical round trips; a rename that once cost 194 comment lines now costs 0.
Three textual workarounds retired. Nothing to do beyond `dt compile`; two things to know:

- **A source write that would DELETE comment lines is refused** unless the op legitimately removes
  a commented field (`remove-field` takes the comment with its field). If a verb of yours is
  refused with "would lose N comment line(s)", the file carries reasoning on the node being
  retyped — edit by hand, deliberately.
- One cosmetic trade: a CHANGED flow mapping is re-emitted unpadded (`{ type: string }` →
  `{type: string}`); unchanged nodes are restored byte-for-byte. Record front matter and the
  compiled runtime are untouched — generated output keeps its writer.
- New dependency: `yaml` (exact-pinned), used only for source writes; `js-yaml` still parses and
  writes everything else.

---

## 0.16.1 → 0.17.0

**Fifteen fixes from one issue-triage wave — every open silent-failure filed against the engine,
verified independently against a 4,193-record vault before landing.** Nothing to do beyond
`dt compile` unless a bullet below names you:

- **A repeated flag composes instead of vanishing.** `dt add c --tags a --tags b` writes both;
  `dt list c --filter a=1 --filter b=2` ANDs (it used to keep only the LAST of each, at exit 0).
  A repeated flag on a scalar field, or on a one-value flag (`--sort`, `--where`), is now refused
  by name — if a script of yours leaned on last-wins to override an earlier flag, it breaks
  loudly here.
- **`schema set-view` speaks the CLI's own list spelling**: `options.columns=a,b` writes a YAML
  list (JSON form still works), and `options.sort='""'` writes the literal `sort: ''` the surface
  needs for "explicitly unsorted"; bare `options.sort=` still removes the key.
- **A collection name outranks the type sugar.** In a workspace shipping a `tags` collection,
  `add-field --type tags` now writes `x-reference: tags` (with `--many`, an array of them). Only
  a STATED `--type` resolves, so description-only `update-field`s never retype.
- **`add-field` inserts before the `x-body` field** — a record's body stays last on the form.
- **`remove-field` takes the field's presentation with it**: `list_fields`/`sort_field` in the
  same descriptor are pruned, and ui-views still naming the column are warned about by id.
- **`peerDependencies` is usable.** A declared-but-absent peer compiles with a warning and
  `check`s clean (`unresolved_peers` lands only on the collections that reference the peer, and
  the module record's own list is soft via the new `x-reference-soft` keyword); an installed peer
  validates hard again, exactly as before.
- **A missing `storage.suffix` is DERIVED as singular(bare collection name)** and stamped into
  the compiled descriptor — no more `<id>.undefined.md`. If a collection of yours relied on the
  literal `undefined` tail (nobody's should), author an explicit suffix.
- **compile refuses an empty source by name — every file-shaped kind, not only collections**
  (ui-views, commands, command-bindings, collection-templates, agents, a skill's `SKILL.md`), and
  a YAML parse error now names the source path. ⚠ If a module of yours parks a placeholder
  0-byte source, its next compile fails naming it — write the source or delete the file. Unknown-
  kind folders under a module's legacy `system/` level are now the same error the flat layout
  already got.
- **`Store.add` is ~20× faster** (88 → ~1,600 records/sec measured): the id index is maintained
  across adds instead of rebuilt from disk, and the HEAD memo is dropped only by the four sites
  that actually run `git commit`. `renameCollection` reads each record file once, not twice per
  renamed id (16.0 → 0.4 ms/record at 400 records).
- **`rename` maintains bare `[[basename]]` wikilinks** — rewritten when the basename is
  unambiguous across the store, left and WARNED about (naming the collider and the qualified
  spelling) when it is not. Anchored forms (`[[id#heading]]`, with or without a `|label`) follow
  the rename with the anchor kept verbatim, in both spellings. Qualified wikilinks behave as
  before, and the raw-prose warning no longer counts an occurrence that is really the tail of an
  already-rewritten reference.
- **A write into a declared-but-absent peer collection is accepted**, exactly as `check` excuses
  it — the store reads the same `unresolved_peers` the compile stamps, so a standalone module can
  now write the records it could already validate.
- **A `repos` record's `path` renders `${env:…}` templates** (declared vars only, loud on unset),
  so a repo can live outside the workspace as a machine-level fact; `dt status` survives a record
  whose var this machine lacks and says why instead of offering `ensure`.
- **A replaced `codec: file` record commits as `replace`**, not the `set` the engine itself
  refuses on file records.

---

## 0.16.0 → 0.16.1

Docs and one test; nothing to do beyond `dt compile`. `using-dreamteamer` gains
`references/getting-started.md` (blank workspace · existing data · git in plain words), states
the CLI-default explicitly, carries a verbs-only map that a unit test holds to the dispatch, and
reverses the sample-record advice: the schema is the contract — field `description`s and
`examples:` (passed through to the compiled descriptor) carry conventions; peeking at a sibling
record is a last resort that signals a schema to fix.

---

## 0.15.x → 0.16.0

**`building-dreamteamer` folded into `using-dreamteamer` — core ships ONE skill.** The content
did not shrink; it reorganized into two acts inside `using-dreamteamer` (working with data /
modeling the workspace), and `dt help` became the sole authority for command syntax — the prose
now carries judgment only. Full consumer impact: `docs/one-skill-blast-radius.md`. What you have
to do:

- **Grep your modules for the old name before compiling**:
  `grep -rn 'building-dreamteamer' modules/`. An **agent** whose frontmatter lists
  `skills: [skills/building-dreamteamer]` FAILS COMPILE after the upgrade —
  `references unknown skill` — point it at `skills/using-dreamteamer`. Prose mentions (a skill
  body, a command, your CLAUDE.md) just go stale; reword them at leisure.
- **Deep links to reference files moved.** `using-dreamteamer/references/git-events.md` is now
  `references/changes.md`; every `building-dreamteamer/references/<topic>.md` is now
  `using-dreamteamer/references/<topic>.md`.
- Nothing else: compile prunes the old skill from your staged output and regenerates every
  orientation-block index; one skill description replaces two in your harness's budget.

---

## 0.14.0 → 0.15.0

**`x-inverse` now GENERATES the other side of a two-way link. Compile FIRST, and read what it
says** — MOST of what 0.14 taught still compiles, with a warning naming the field to delete. Some
shapes are now REFUSED, and the complete list of those is at the end of this section. The one a
0.14 workspace is most likely to hit is there: both sides hand-authored AND the target-side field
listed in `required` warns about the duplicate declaration and then FAILS the compile.

`x-inverse` used to NAME a field you had authored on the target, and `check` verified that the two
sides agreed. It now generates that field. Compile stamps a `readOnly` mirror onto the target's
compiled descriptor — carrying `x-inverse-of: <owner>.<field>` and a description pointing back at
the owner — the store maintains its VALUES in the same write as every change to the owning side, and
`check` reports a mirror that has fallen behind as `stale`, naming the `dreamteamer relations
rebuild <collection>` that repairs it. The mirror is not writable: `dt set` on one refuses and names
the owning field to set instead.

**Three source spellings, one compiled pair.** A and B produce byte-identical output, so the choice
is only about where the sentence reads best.

```yaml
# A — on the owning side, the field that holds the foreign key
# collections/recordings.collection.yaml
meeting: { type: string, 'x-reference': meetings, 'x-inverse': recordings }

# B — from the target instead: author the field there, and say whose mirror it is
# collections/meetings.collection.yaml
recordings:
  type: array
  'x-inverse-of': recordings.meeting
  items: { type: string, 'x-reference': recordings }
```

Spelling B's authored field is folded into the owner and then regenerated, so its `description`
survives and every other keyword on it is dropped. Cardinality closes backwards: a SCALAR spelling-B
mirror means the foreign key is one-to-one, and compile writes `x-unique: true` onto it for you.

⚠ **Spelling C is the LEGACY MUTUAL one — `x-inverse` on both sides, each naming the other. It is
what 0.14's own docs taught, and it still compiles: a warning, not an error, for this minor.** Read
as two relations it is fatal (each side's mirror lands on the other's authored field), so compile
collapses it to ONE relation, warns once per pair, and names the side it made the owner and why. The
owner is the SCALAR side, because that is where the foreign key physically lives; where both sides
are the same shape it is the one declaring `x-unique`, and failing that the qualified field name
that sorts first. **The migration is to delete the field the warning says is now generated** and
keep the `x-inverse` on the owner. Its `description` is kept; every other keyword on it is dropped.

⚠ **A hand-authored field on the target that an owner's `x-inverse` names also warns**, for the same
reason and with the same fix: delete it. `description` and `x-title-template` survive; nothing else
does. A field of a genuinely DIFFERENT shape under that name is an error rather than a warning —
rename one of the two.

**Two new keywords, both on the owning side.** `x-unique: true` makes the link one-to-one, so the
generated mirror is a scalar rather than an array, and `check` reports a second owner claiming a
target that is already taken. `x-on-delete` says what removing a TARGET does to the records pointing
at it: `restrict` (the default) refuses the `rm` and names them, `set-null` clears the foreign key.

**New verb.** `dreamteamer relations [<collection>]` lists every pair the compiled runtime declares
— `owner.field → target.mirror`, with the cardinality and the delete rule. `dreamteamer relations
rebuild <collection> [--drop <field>]` regenerates mirror VALUES from the owning side, and is the
repair for a `stale` finding; `--drop <field>` removes a residue key left by a mirror the schema no
longer declares. You should rarely need `--drop` by hand — dropping an inverse through `schema
update-field --inverse=` (or removing the owning field) now clears the mirror's values in the same
write and commit, and reports the record count. It is there for a descriptor edited by hand.

⚠ **A record write now modifies files in OTHER collections.** Setting a foreign key rewrites the
generated mirror on the target record in the same write, so a single `dt add` or `dt set` leaves a
second collection dirty — rows the caller never touched. Anything that stages, diffs or counts what a
write produced sees two files where 0.14 produced one.

⚠ **`dreamteamer commit <collection>/<id>` now SWEEPS relation partners into the commit.**
Publishing one half of a pair leaves a HEAD that fails `check`, so the record-scoped form also
publishes the partner records whose edge to a named record moved since HEAD — and REFUSES, naming
every party, when another session has moved an edge in one of the same files. **A script that assumed
a record-scoped commit touches exactly one file is affected.** The whole-collection form
`dreamteamer commit <collection>` is unchanged — it still publishes exactly that collection, and now
warns which partner records it left pending, with the command that publishes them.

**The schema verbs learned the relation flags.** `schema add-field` and `schema update-field` both
take `--many`, `--inverse [name]`, `--unique`, `--on-delete restrict|set-null` and `--mirror-of
<collection>.<field>`; a bare `--inverse` derives the mirror's name from the owning collection.
`--inverse` on an EXISTING reference is the migration path — a plain foreign key gains its mirror
without restating `--type`, and the records written before the mirror existed are counted for you,
with the `relations rebuild` that repairs them.

⚠ **`update-field` now CARRIES THE WHOLE PROP forward, not just the relation keywords.**
Restating a field to change its description used to rebuild the prop from the flags alone and write
back a plain `{type: string}`. That did not only lose foreign keys — measured on 0.14, one
`update-field --description "…"` turned `{type: string, format: markdown, x-body: true}` into
`{type: string}`, dropped an `enum` to a free string, collapsed `{type: array, items: …}` to a
scalar, and turned a `number` with `default`, `minimum` and `maximum` into a bare string. The rule
now: **a flag that was passed speaks for what it owns, and everything else comes from the previous
prop.** `--type` still owns the whole shape, so a deliberate retype behaves exactly as it did and
takes the old constraints with it. A flag that CLEARS still clears (`--inverse=` drops the mirror,
`--unique false` clears the one-to-one). Two things worth knowing: the HTTP whole-prop path carries
nothing behind its back (it signals itself by passing no flags), and a carried `items` arrives
stripped of relation keywords, so `--inverse=` can still drop a mirror on a list. And an
`update-field` that would change nothing now exits 0 saying so, instead of rewriting an identical
file.

**`--options a,b` and `--default-value` were fixed alongside it.** `--options` with no `--type enum`
used to build no enum at all; it now restates an existing enum's values. `--default-value` was
coerced against a `string` default rather than the field's real type, so `--default-value 7` wrote
the string `"7"` into a number field.

**`--body` marks the field that holds a record's markdown body**, on both `add-field` and
`update-field` — the flag the `x-body` compile refusal below tells you to use. It is carried forward
like everything else; `--body false` clears it.

**Descriptor comments now partly survive a schema verb.** They used to be deleted wholesale. `add-field`
and `remove-field` now reattach TOP-LEVEL comment blocks. Nested comments, and inline `{a: b}` mappings
reflowing to block form, are still lost — and a record write still re-wraps the whole record's folded
scalars. That is one cause (the engine parses to a plain object and re-emits) and the full fix needs a
round-trip YAML library, so treat a hand-commented descriptor as something to check after a schema verb
touches it.

⚠ **The COMPLETE list of what compile now REFUSES.** Each failure names the field; the fix is
beside it. Several of these were perfectly legal in 0.14, where `x-inverse` only pointed at a field
you had already written by hand and nothing was ever generated onto anybody.

- **A `required` list naming a generated mirror.** The mirror is `readOnly`, so the record could
  never be written at all. Drop it from `required`, or drop the `x-inverse` that generates it. ⚠
  **This is the 0.14 shape most likely to break on upgrade** — both sides authored, target-side
  field required, which is what the old worked example looked like. It warns about the duplicate
  declaration, then fails.
- **`x-inverse` on `x-reference: '*'`.** A wildcard has no single target to stamp a mirror onto.
  Drop the `x-inverse`, or name the collections the field may point at.
- **A mirror onto a `codec: file` collection.** The bytes ARE the record, so there is no frontmatter
  to hold a generated field. Leave the link one-way.
- **A mirror onto a `codec: md` collection that declares no `x-body` field.** `serialize` keeps a
  record's body only where the descriptor declares that field, so a mirror write would rebuild the
  file without any prose it holds — silently, in a collection nobody named. Declare an `x-body` field
  on the target, or leave the link one-way. (`dt schema add-collection` with no template produces a
  collection with none.)
- **`x-unique` on an ARRAY foreign key.** x-unique states that the foreign key is one-to-one, which a
  list cannot be — and the components read the contradiction differently. Drop `x-unique`, or make
  the field a single reference.
- **A mirror onto a runtime-based collection.** The store would write into `.dreamteamer/`, which
  the next compile overwrites. Leave the link one-way.
- **An `x-inverse` whose owning module does not declare a dependency on the TARGET's module.** The
  owner stamps a field onto another module's collection, so it may not do that silently — add that
  module to `dreamteamer.dependencies`, or leave the link one-way. (Only the workspace module is
  exempt.) 0.14 could not hit this, because nothing was stamped anywhere.
- **An `x-inverse` crossing `storage.repo`.** The mirror is written in the same act as the foreign
  key, and one commit cannot span two repos. Leave the link one-way.
- **`x-on-delete: set-null` on a `required` field.** Clearing the FK would produce an invalid
  record. Use `restrict`, or drop the `required`.
- **Two relations generating the same mirror name on one target.** One field cannot hold two
  relations, and no rebuild could ever satisfy both. Give one of them a different `x-inverse` name.
- **A both-sides declaration whose two sides disagree about the field name.** Keep one.
- **`x-on-delete: set-null` on a LIST with a floor above one** (`minItems: 2` or more). Clearing the
  foreign key would leave a record below its own floor — measured on 0.14 as a green `rm` followed by
  a `check` failure on a record nobody touched. `minItems: 1` still compiles: the last entry takes the
  key with it, and an absent key reads as empty.
- **A second `x-body` field on one collection.** Every reader takes the FIRST, so the second could
  never receive the body, and `serialize` would write the prose back under the first key — moving a
  record's content between fields. One body per collection.

Two things now WARN rather than refuse, both silent in 0.14: `x-unique` with no `x-inverse` (it is
not a JSON Schema keyword and nothing enforces it on its own, so it did exactly nothing), and the
legacy mutual spelling described above.

---

## 0.13.4 → 0.14.0

**A record can now BE a file: `storage.codec: file`. Nothing to migrate** — it is a new codec, and
no existing collection declares it.

```yaml
storage:
  path: data/assets
  codec: file          # the FILE is the record: no frontmatter, any extension
  shape: file
  suffix: asset
  max_bytes: 204800    # optional, this is the default — `check` reports anything over it
  extensions: [svg, png, jpg, jpeg, webp, gif]   # optional; omitted means any
id: { pattern: '^(icons|logos|images)/[a-z0-9][a-z0-9/._-]*$' }
```

`data/assets/logos/monday.asset.svg` is then the record `assets/logos/monday`, and any field can
point at it with an ordinary `x-reference: assets`. Use it for icons, logos, illustrations and
images — the things a UI shows and a text record cannot hold.

**What is different about an opaque record**, all of it a consequence of having no frontmatter:

- **Its fields are DERIVED, not authored**: `ext` and `bytes`, materialized as the collection's
  schema at compile so `dt values`, the form and every other reader work unchanged. A `schema` in
  such a descriptor is ignored, and compile warns; a `schema` is no longer required on one.
- **It is written by importing a file**: `dt add <collection> <id> --from <path>` — the id is
  positional (nothing can generate it from fields that do not exist), and the file's extension
  becomes the record's. `--force` replaces an existing one, removing its predecessor if the
  extension changed.
- **`dt set` REFUSES it**, naming the `add --from … --force` that replaces it instead.
- **One id is one file.** Two extensions under the same id is a `check` violation rather than a
  silent pick.
- `rm`, `rename`, `history`, `diff`, references and `check`'s dangling-reference rule are unchanged
  — a file record is a record. `diff` on a binary is git's `Binary files … differ`.
- **`shape: folder` with `codec: file` is refused at compile**: a file codec is one file.

⚠ **`check` grew two findings for these collections** — a file over `max_bytes` and an extension
outside `extensions`. Neither can fire on a workspace that declares no file-codec collection.

**`x-reference` now accepts a LIST of target collections — a union. Nothing to migrate** — values
on disk stay fully qualified `<collection>/<id>` in every case, whichever member of the union they
took, so a union is purely a widening of what a descriptor may DECLARE, not a change to what a
record HOLDS.

```yaml
about: { type: string, 'x-reference': [meetings, 'finance/accounts'] }
```

`'*'` (any collection) is unchanged — it was never a special case of the list form and still isn't.

⚠ **The one thing that can break an existing descriptor on upgrade.** `x-inverse` and
`x-title-template` are now normalized at compile onto the node that CARRIES `x-reference` — `items`
for an array field, the property itself for a scalar one; every runtime consumer used to read both
places. A descriptor that hand-authored either keyword on BOTH the property and its `items`, with
different values, used to silently prefer one; **compile now FAILS, naming the field.** Run
`dt compile` after upgrading — a fresh failure here means resolve the duplicate and keep one
spelling. Authoring the keyword on only one of the two, as every descriptor in this vault already
does, is unaffected.

**`presentation.relations` now emits one row per union member**, so `(collection, field)` is **no
longer a unique key** in that array — a union field with three targets produces three rows sharing
the same pair. A consumer written as `relations.find(r => r.field === f)` now silently sees only the
first member; switch it to `.filter(...)` if you have one. A title template is still inherited onto
those rows only when every member's target collection agrees on one — a template that renders half
the values wrong is worse than the raw qualified ref.

**Bare ids are now accepted on input for single-target reference fields.** `dt add notes --about
standup` qualifies to `meetings/standup` before it reaches disk, at the same choke point
(`validate()`) that already canonicalizes datetimes — so a CLI flag, a form widget and an agent can
all write the short spelling and the file still carries the one canonical qualified form. Union and
`'*'` fields still require the fully qualified spelling on input: the prefix is the only type
information those values carry, so there is nothing to infer it from.

---

## 0.13.3 → 0.13.4

**Saving a ui-view that a MODULE ships used to fail. Fixed — nothing to do but `dt compile`.**

`saveUiView` wrote every view into the workspace module's `ui-views/`, whoever shipped it. For a view
another inline module ships that produced a SECOND file carrying the same id, compile refuses that by
name, and the gate rolled the whole write back — so the surface reported

```
name collision on ui-view "health-labs-abnormal"
  - modules/default/ui-views/health-labs-abnormal.ui-view.yaml
  - modules/family/ui-views/health-labs-abnormal.ui-view.yaml
```

instead of saving. Every module-shipped view in a multi-module workspace was unsaveable, and the
error named the symptom rather than the cause. A view is now written back to the source it already
has, exactly as `collections rename` writes a descriptor back to the module that ships it. The test
that decides is `node_modules/`, not "which module": a write there is erased by the next
`npm install`, so it is refused with a message that says so. `removeUiView` follows the same rule.

**Comments survive a save now.** A ui-view source is where a workspace writes down why the view
exists, and `dump` cannot round-trip comments. A comment block above a TOP-LEVEL key is carried back
above that same key; the file header comes with it. ⚠ A comment above a NESTED key is still lost —
re-placing it would risk attaching an explanation to something it does not explain.

---

## 0.13.2 → 0.13.3

**A one-hop relational filter over a NAMESPACED collection matched zero records. Fixed — run
`dt compile` and re-run any filter you had written off as "no results".**

`recordResolver` split a reference at the first slash, so `family/people/dana-levi` asked the store for
the collection `family` — a namespace, not a collection. The read threw, the resolver returned null,
and `filter.js` treats an unresolvable ref as NARROWING. So this matched nothing, in silence:

```bash
dt list family/health/lab-results --where '{"person":{"name":{"_eq":"Dana Levi"}}}'   # 0 rows
dt list meetings --where '{"company":{"name":{"_nnull":true}}}'                        # worked
```

The difference was never the filter — it was whether the target collection lived in a namespace.

⚠ **Not only filtering.** The same resolver evaluates command-bindings' `can-enter` / `can-exit`,
so a binding predicate that hopped a namespaced ref reported the command as *not available*. If you
have bindings over namespaced collections, re-check `dt commands <ref>` after upgrading — commands
may now correctly appear that were silently missing.

Nothing to migrate: no record, descriptor or view changes shape. Filters that returned nothing start
returning rows.

---

## 0.13.1 → 0.13.2

**compile now WARNS when a ui-view hides a real field inside `options`. Nothing to migrate** — run
`dt compile` and read what it says.

`options` is a deliberately open object: every key it does not own rides through untouched to
whichever surface renders the layout. That openness has one sharp edge — a field belonging one level
up, written inside it, was accepted, saved, round-tripped and read by nobody:

```yaml
# silently inert — the view drew every record
options: { filter: { flag: { _in: [high, low] } } }

# what it has to be
filter: { flag: { _in: [high, low] } }
options: { sort: -date }
```

- It is a **warning, not a failure**: `options` is open by contract and a surface may legitimately
  want a colliding key. But the symptom of getting it wrong is a view that *looks* like it works, so
  the operator has to be told.
- It covers **every field `ui-views` owns**, read from the merged descriptor rather than a hardcoded
  list — `filter`, `sort`, `columns`, `path`, `layout` and anything the collection grows later.
- A genuine layout option (`group_by`, or whatever a module's own list registers) is untouched.

---

## 0.13.0 → 0.13.1

**A namespaced collection's DERIVED title no longer repeats its namespace. Run `dt compile`** — that
is the whole migration, and only the label changes.

An unauthored `title` was title-cased from the QUALIFIED name, so `health/doctors` resolved to
"Health Doctors" and `rnd/prototypes` to "Rnd Prototypes". Every surface that draws a namespace as a
folder then said it twice on one screen — "Health > Health Doctors". It derives from the BARE name
now: **Doctors**, **Prototypes**.

```bash
npm install dreamteamer@0.13.1
npx dreamteamer compile      # the labels change here, nothing else
```

- **An authored `title` still wins**, unchanged. If you worked around this by writing a title on every
  namespaced collection, nothing breaks — those titles are simply no longer load-bearing, and you can
  delete the ones that only restate the bare name.
- **A collection in the default namespace is unaffected**, and so is one whose slash-prefix was never
  declared: an undeclared prefix is not a namespace, so there is nothing to strip and the whole name
  stays in the label.
- ⚠ **If you were relying on the prefixed label to tell two collections apart** — `services/accounts`
  and `finance/accounts` both derive "Accounts" now — author a `title` on one of them. The nav folds
  them under different folders, but a flat list will show the same word twice.

---

## 0.12.1 → 0.13.0

**`dt commit` now takes a record REFERENCE as well as a collection. Nothing to migrate** — every
existing spelling means exactly what it did — but if two agents or two sessions ever share one
workspace, the new form is the one to use.

```bash
dt commit finance/transactions/2026/03/rent   # NEW: exactly that record
dt commit finance/transactions                # unchanged: the whole collection
dt commit contacts/jane companies             # targets mix freely, in any order
dt commit                                     # unchanged: everything pending
```

`-m <subject>`, `--dry-run` and `--json` are unchanged and work with every target shape.

**Why.** `dt commit <collection>` publishes everything dirty under that collection's record
directories *regardless of who wrote it*. With one session on a workspace that is the whole point;
with two, one session's commit silently swallows the other's pending records — and because
`git status` is clean afterwards, the sweep leaves no trace to notice. A reference makes the
narrow ask sayable.

**What deliberately did NOT change: the sampler.** The set of things to commit is still sampled
from `git status` over the record directories, which is what makes a record you hand-edited in a
markdown body indistinguishable from one the store wrote — publishable by the same verb, with no
pending file and no cursor to disagree with reality. Only the *targeting* narrowed: the sampled rows
are filtered against what you asked for. Two consequences worth knowing:

- A target naming an unknown collection, or an unknown id under a known one, **fails before
  anything is committed** (exit 1) rather than reporting "nothing pending" — a typo'd id used to be
  indistinguishable from success. A record that exists and is simply already published still reports
  `nothing pending`, as before.
- A reference is resolved against the declared collections, so a namespaced collection with a
  path-shaped id reads correctly: `finance/transactions/2026/03/rent` is one collection and a
  three-segment id, not collection `finance`.

---

## 0.12.0 → 0.12.1

**One silent-failure correctness fix in `${env:…}` resolution. Nothing to migrate**, but if a
declared var's value in `.env` is empty or whitespace-only, re-check anything that consumed the path
it used to render.

A key that is declared in `dreamteamer.vars` and present in `.env` with an **empty value**
(`FILES_FOLDER=`) used to pass `renderTemplate`'s gate and render to an empty string, exiting 0 —
`dt resolve '${env:FILES_FOLDER}/invoices/x.pdf'` printed `/invoices/x.pdf`, a plausible-looking
absolute path pointing nowhere near the intended file, and every consumer walked it happily. An
unset key already failed loudly; an empty one did not, which is exactly the failure class `${…}`
templates exist to eliminate. An empty or whitespace-only value now fails with the same message as
an unset key — the two are indistinguishable from outside and an operator does not need to tell them
apart. `compile`'s declared-var warning had the identical blind spot (a present-but-empty value was
never named) and is fixed the same way, so `compile` and `resolve` still agree on every `.env` line.

This is also the first published tarball carrying the dogfood-vault identifiers anonymised out of a
`renameCollection` comment (no behavior change).

---

## 0.11.0 → 0.12.0

⚠ **BREAKING: the CLI is verb-first.** `dt <collection> <verb> …` is gone. Every command is now `dt
<verb> [<target>] [flags]`, over a closed set of verbs — an unrecognised one fails loudly:

```
✖ unknown verb "<x>" — dreamteamer is verb-first since 0.12.0: dt <verb> [<target>]
```

**There is no alias layer, and none is coming.** A stale noun-first script must fail loudly, not
half-work — the predecessor grammar made the fallback a collection lookup, so a typo answered
"unknown collection", a true sentence about the wrong thing. Grepping your own scripts, aliases and
CI jobs for the old shape is the whole migration; there is no compatibility window to lean on
instead.

### The complete mapping

Record verbs keep their name; only the word order changes — the collection (or `<collection>/<id>`
reference) moves from being the first argument to being the argument AFTER the verb:

| 0.11.0 | 0.12.0 |
| --- | --- |
| `dt <collection> list …` | `dt list <collection> …` |
| `dt <collection> get <id> …` | `dt get <collection>/<id> …` |
| `dt <collection> add --<field> <value> …` | `dt add <collection> --<field> <value> …` |
| `dt <collection> set <id> <field>=<value> …` | `dt set <collection>/<id> <field>=<value> …` |
| `dt <collection> rm <id> …` | `dt rm <collection>/<id> …` |
| `dt <collection> rename <old-id> <new-id>` | `dt rename <collection>/<old-id> <new-id>` |
| `dt <collection> move <id> --after\|--before <id> \| --top \| --bottom` | `dt move <collection>/<id> --after\|--before <id> \| --top \| --bottom` |
| `dt <collection> move --init` | `dt move <collection> --init` |
| `dt <collection> values <field> …` | `dt values <collection> <field> …` |
| `dt <collection> history <id> …` | `dt history <collection>/<id> …` |
| `dt <collection> diff <id> …` | `dt diff <collection>/<id> …` |
| `dt <collection> revert <id> --hash <sha>` | `dt revert <collection>/<id> --hash <sha>` |
| `dt commands for <collection>[/<id>] …` | `dt commands <collection>[/<id>] …` |
| `dt repos ensure <id> \| --all …` | `dt ensure <id> \| --all …` |

The schema group (write SOURCES through a compile gate, never the runtime) got its own verb prefix
rather than sharing the record verbs' spellings:

| 0.11.0 | 0.12.0 |
| --- | --- |
| `dt collections add --name <name> …` | `dt schema add-collection --name <name> …` |
| `dt collections rm <name> …` | `dt schema rm-collection <name> …` |
| `dt collections rename <old> <new>` | `dt schema rename-collection <old> <new>` |
| `dt <collection> add-field --name <field> …` | `dt schema add-field <collection> --name <field> …` |
| `dt <collection> update-field --name <field> …` | `dt schema update-field <collection> --name <field> …` |
| `dt <collection> remove-field --name <field>` | `dt schema remove-field <collection> --name <field>` |
| `dt ui-views add --path </route> …` | `dt schema add-view --path </route> …` |
| `dt ui-views set <id> <key>=<value> …` | `dt schema set-view <id> <key>=<value> …` |
| `dt ui-views rm <id>` | `dt schema rm-view <id>` |

Workspace verbs are **unchanged**: `init`, `install`, `update`, `compile`, `check`, `status`, `start`,
`changes`, `commit`, `help`, `--version`. None of these ever took a collection as its first argument,
so there was no noun to move.

A `<collection>/<id>` argument in the new grammar splits at the **longest declared namespace prefix**
(unchanged from 0.7.0's rule), so `finance/transactions/2026/03/coffee` is still one argument, not
three.

### New: `${…}` templates + `dt resolve`

A record field may now hold a **VS Code-grammar template** — `${env:NAME}`, `${workspaceFolder}`,
`${userHome}` — for a value that differs by machine. Nothing on the read side substitutes it:
`get`, `list`, `check`, the REST server and the file on disk all show the raw template verbatim.
**`dt resolve` is the only place a template becomes a value.**

`${env:NAME}` renders only when `NAME` is BOTH declared in the workspace's own `package.json` and
present in `.env` on the machine running `resolve` — a template can reference a secret without ever
holding one. A worked example (values invented for illustration, not real):

```json
// package.json
"dreamteamer": { "vars": ["FILES_FOLDER"] }
```

```bash
# .env
FILES_FOLDER=/Volumes/annex
```

```yaml
# a record field
source_file: ${env:FILES_FOLDER}/scans/invoice-2026-03.pdf
```

```bash
dt resolve records/some-id source_file
# /Volumes/annex/scans/invoice-2026-03.pdf
```

`dt resolve '<string>'` also renders a bare string directly — useful for testing a template before
it lands in a record. An un-namespaced `${VAR}` (no `env:`, `workspaceFolder` or `userHome`) is
inert and passes through unchanged, so record prose can mention `${…}` freely without it being
mistaken for a template. `dt compile` warns, per declared var, when `dreamteamer.vars` names a key
missing from `.env` — names only, values never reach any output.

---

## 0.10.0 → 0.11.0

**Do nothing but `dt compile`.** One optional descriptor key and one new verb. Nothing existing
changes shape, no record is touched, and a collection that does not opt in behaves exactly as before.

**Collections can declare a field that holds MANUAL order.** Drag a record above another and it stays
there, at a cost of one changed file per move.

```yaml
sort_field: rank          # names a field this collection's own schema declares
schema:
  properties:
    rank:
      type: string
      pattern: '^[a-z]+$'
```

Then:

```bash
dt tasks move --init                     # place records that have no value yet (idempotent)
dt tasks move <id> --after <id>          # …or --before <id>, --top, --bottom
dt ui-views set tasks-board options.sort=rank
```

Three things worth knowing before you use it:

- **The field name is yours.** `sort_field` names it, exactly as Directus does; nothing in the engine
  spells it. Call it `position`, `rank`, `sort` — whatever reads right in your workspace.
- **The value is a fractional index, not an integer**, so inserting between two records changes only
  the record that moved. An integer would renumber everything below it, which against git is a
  commit that buries what actually happened.
- ⚠ **Use the pattern `^[a-z]+$`.** `compareValues` sorts with `localeCompare`, which is locale-aware,
  so the usual base-62 alphabet mis-sorts here — three prepends produce `Zy Zz a0` and the list comes
  back `a0 Zy Zz`. This is the same trap that breaks fractional indexing on PostgreSQL under
  `en_US.utf8` instead of `C`. Lowercase a-z is the range where locale order agrees with codepoint
  order and no value can be read as a number. `dt <collection> move` always writes keys in that range.

Records with no value sort FIRST, so a newly added record surfaces at the top rather than hiding at
the bottom. `move` refuses to place a record next to one that has no value yet, and says to run
`move --init` — it will not guess.

New in the HTTP API: `PATCH /api/collections/:name/position/*id` with `{ after | before | top |
bottom }`.

---

## 0.9.1 → 0.10.0

**Do nothing but `dt compile`.** The orientation block in `CLAUDE.md` / `AGENTS.md` / `GEMINI.md` /
`.cursor/rules/dreamteamer.mdc` grows three derived sections, and one optional descriptor key
appears. Nothing existing changes shape, and no record is touched.

**The block now names your collections.** Until now it stated the *grammar* — what a record file is,
what a reference looks like, which namespaces are declared — and not one noun any of it could be
about. It now carries:

- **COLLECTIONS** — every non-schema-ops collection with its `description:`, grouped by namespace,
  alphabetical within; schema-ops collections collapse to one line. Preceded by the two sentences
  that make the rest safe to omit: the descriptor is the authority on fields and id shape, and
  `dt <collection> add` generates the id and rejects invalid writes before disk.
- **CROSS-CUTTING TEMPLATES** — each `collection-template` rendered from its own `description:`.
- **VERBS BOUND TO COLLECTIONS** — every command-binding grouped by collection, with `can-enter` /
  `can-exit` rendered literally (`enter: status=draft`). This one is on every harness: native
  command discovery tells an agent what a command does and never what it acts on.
- **A command index** for codex / pi / gemini-cli / cursor only. claude-code discovers commands
  natively, so an index there would be a second copy.

⚠ **No record counts, deliberately.** These files are committed, so a number that changes on every
write would re-dirty three tracked files on every compile — and be stale when printed. Ordering is
stable so the block diffs only when your schema actually changed.

### New: an optional `use_when` on a collection descriptor

```yaml
name: issues
description: A defect found while using one of your own repos, with the evidence that proves it.
use_when: you are about to diagnose a defect in one of your repos — search here first
```

A `description` says what a record **is**; for most collections that is also when to reach for it,
and this key should be **absent**. Author one only when an agent that fully understands the
description would still not know to reach for the collection — a prior-art index whose trigger is
"before you derive" is the case it exists for. It is a **when**, never a how: procedure belongs in a
module's skill.

### New: compile warns on a collection with no description

Non-blocking and named per offender, the same shape as the per-missing-env-key warning. A descriptor
with no `description:` renders as a bare name in the block every session loads. There is deliberately
**no** equivalent warning for `use_when`.

---

## 0.9.0 → 0.9.1

**Five bug fixes in `collections rename` and the store. Nothing to migrate**, but if you ran
`dt collections rename` on 0.9.0, read the last item — it may have cost you something silently.

1. **A SELF-reference inside the renamed collection was not rewritten.** The ref pass ran AFTER the
   record folder moved, so it walked the old (now empty) path. A record pointing at its own
   collection dangled. Found on a `finance/accounts` where every card carries `settled_by`.
2. **`recordFiles()` yielded every module source TWICE** — the `modules` collection's storage.path is
   `modules`, and `sourceRoots()` includes the workspace root. Harmless while rewrites were
   idempotent; namespacing is not (`rnd/docs/x` still contains `docs/x`), so the second pass wrote
   `rnd/rnd/docs/x`. `findInboundRefs` was double-counting for the same reason.
3. ⚠ **A rename DESTROYED every comment in the descriptors it touched** — `load` → mutate → `dump`,
   in two places: the descriptor write and the `x-reference` retarget. 194 comment lines across 24
   descriptors in one real migration, including headers stating what a collection is for. Both are
   textual edits now, each proved by re-parsing.
   **If you renamed a collection on 0.9.0, check `git show <rename-commit>~1:<old-path>` for comments
   that are no longer there.**
4. **Rollback restored reference files before undoing the folder move**, so a self-referencing file's
   path no longer existed and the ENOENT masked the real error.
5. **`compile` never pruned `.dreamteamer/modules/`.** A renamed or removed module left a stale
   record behind listing collections that no longer exist, which `check` then read as dangling.

---

## 0.8.0 → 0.9.0

**`dt collections rename` now works on a collection a MODULE ships.** Nothing to migrate; this only
removes a refusal. `dt compile` after upgrading, as always.

### What changed

The guard derived the descriptor's location from the workspace module, which silently meant "only the
workspace module's own collections can be renamed". A workspace's domain collections almost always
live in a module — that is what modules are for — so the verb refused the migration it was built to
perform. One vault hit it on 26 of 26 collections it wanted to namespace.

The guard's real job is to stop a write that gets **erased**, and only `npm install` does that. So the
test is now `node_modules/`, and the descriptor is rewritten **in the module that ships it** rather
than moved into the workspace module.

Two cases are still refused, each naming why:

- **installed from `node_modules`** — "a write there is erased by the next `npm install`"
- **overlaid** (two modules contribute a descriptor) — the overlay's `extends` names the base by its
  current id, so moving the base alone would break it. Merge or remove the overlay first.

⚠ **Cost, measured rather than guessed:** the rename runs one full pass over every record file per
record id. A 2,291-record collection in a 3,391-file workspace takes **3 minutes** (142s of it system
time) even when nothing references it. Fine once; it is O(records x files), so budget accordingly on a
much larger tree.

---

## 0.7.0 → 0.8.0

⚠ **BREAKING: the `users` collection and the `@me` filter token are gone.** If your workspace has
neither an `x-reference: users` nor an `@me` anywhere, there is nothing to do beyond `dt compile`.

**Also: `dt init` now names the workspace module `default`, not after the directory.** This affects
**new workspaces only** — an existing `package.json` already carries a `workspace-module` key and it
still wins, so nothing moves and there is nothing to do. `--workspace-module <name>` overrides it.

Why: named after the workspace, that folder went stale twice in one repo, and each
rename had to rewrite every path that *resolves* while the historical documents kept the old spelling
— so the old `modules/<vault>` was correct in prose and a bug in a path. A role name cannot go
stale. `default` is deliberately the word `RESERVED_NAMESPACES` holds: this module owns the
default-namespace collections, and the default namespace is the empty prefix. `default/tasks` is still
a compile error, and its message says why.

**Why:** `users` was core on a circular justification — it existed because `@me` resolved against it,
and `@me` existed because `users` was core. Nothing in the compiler, the store or `check` ever read a
user record. It was one record per workspace whose only job was to restate `git config user.name` in a
file that then had to agree with it — and when it did not, the symptom was an empty inbox with no
error. Read the operator from git where you need one.

### Required, if you used either

Both failures are LOUD by design — you will not discover this from a view that quietly shows nothing.

1. **A ui-view filtering `@me` now fails compile**, naming the view and the fix. Rewrite it to filter
   on a field you own:

   ```diff
   - filter: { assignee: { _eq: "@me" } }
   + filter: { status: { _eq: todo } }
   ```

2. **A descriptor declaring `x-reference: users` now fails compile** — `users` left
   `CORE_COLLECTIONS`, so it is a target no module provides. Either drop the field, or point it at a
   collection you ship:

   ```diff
   - assignee: { type: string, x-reference: users }
   + assignee: { type: string, x-reference: contacts }
   ```

3. **Records still holding `users/<id>` will report as dangling refs in `dt check`** once the field's
   `x-reference` is gone or retargeted. Rewrite or remove those values. If the field is a constant on a
   single-operator workspace, deleting it is the honest fix — `dt <collection> remove-field --name
   assignee` after you have removed the `x-reference`.

4. **`GET /api/info` no longer returns `user`.** Only a consumer that read that field is affected — a
   custom surface or a script, which should read `git config user.name` itself. The VS Code extension
   is **unaffected**: it has always computed the operator from git directly (`src/api.ts`), never from
   `/info`. Its `@me` expansion is now unreachable, because compile refuses a view that uses it.

`data/users/` is left on disk untouched — nothing deletes your files. Once nothing references it,
remove it yourself.

---

## 0.6.4 → 0.7.0

Adds namespaces, `collections rename`, and a test suite. **Nothing to migrate.**

### Required: nothing

Every collection you have today has no namespace prefix, which means it is already in the **default
namespace**. Same `storage.path`, same reference strings, same files on disk. `dt compile && dt check`
and you are done.

### ⚠ One hard constraint, and it points backwards

**An engine older than 0.7.0 cannot read a runtime that uses a namespace.** It silently omits that
collection — not an error, just absent from the tree, the API and `dt <c> list`. So once a workspace
declares a namespace and puts a collection in one, **every consumer of that workspace has to be on
0.7.0**: the CLI, the VS Code extension's pinned engine, and any script.

If two engines share one workspace (the self-shadowing dev-clone case, decision 24), sort that out
before declaring a namespace. Until you declare one, nothing changes and old engines stay fine.

### Optional: adopting a namespace

Declare it first — an undeclared prefix is a compile error, deliberately:

```json
"dreamteamer": { "namespaces": ["health", "finance", "work/clients"] }
```

Then either create a new collection in it, or move an existing one:

```bash
dt collections add --namespace health --name doctors     # new
dt collections rename doctors health/doctors             # existing: descriptor, records,
                                                         # filenames and refs, ONE commit
```

`health/doctors` stores records in `data/health/doctors/` and a record of it is referenced as
`health/doctors/dana-levi`. Nested namespaces work (`work/clients`), longest declared prefix wins.
`default` is a reserved namespace name.

Full reasoning, per-consumer radius and a verified version-skew table:
[`docs/namespaces-blast-radius.md`](docs/namespaces-blast-radius.md).

### Four things compile now REFUSES

All four were silent before. If you hit one on the first compile after upgrading, the message names
the fix — but here is why each exists:

| Refusal | Why it is not optional |
| --- | --- |
| A collection whose `storage.path` sits **inside** another's | Measured data loss: the outer collection indexed the inner one's records as its own, `check` reported the inner's fields as unknown fields of the outer, and a write through the outer could overwrite a record of the inner. |
| A slashed collection name whose prefix is not declared | It used to compile ✔ and then vanish from the runtime. |
| A namespace colliding with a collection name | Longest-match would pick one and make the other unreferenceable. |
| A malformed `id.pattern` | It used to surface as a raw `Invalid regular expression` from inside a write. |

**This is the one place an existing workspace can fail to compile after upgrading.** Only the first
row can hit a workspace that adopts no namespaces — and if it does, you had the data-loss bug.

### If you call the HTTP API

A collection name can now contain a slash, and `:name` is one path segment, so **percent-encode it**:

```
GET /api/collections/health%2Fdoctors/records
```

Unprefixed names are unaffected. An unencoded slash returns 404 rather than resolving to something
wrong.

### Also in this release

- `dt collections rename <old> <new>` (or `<old> --namespace <ns>`).
- `store.rm` on a **folder-shape** collection (`shape: folder`) can now be rolled back. Before this, a
  failed commit meant the deleted record was gone — `snapshot()` skipped directories.
- A caught git failure no longer prints git's raw error over the engine's own message.
- The generated orientation block in your `CLAUDE.md` / `AGENTS.md` carries the real engine version
  instead of a hardcoded `v0.6`, and states the namespace splitting rule when you declare namespaces.
  It is regenerated by `dt compile`.
- `npm test` exists: 218 assertions, ~8s, zero runtime dependencies. `npm run verify` is the
  pre-commit gate and CI now runs it.

---

## 0.6.3 → 0.6.4

Adds the module dependency graph and the `modules` collection.

### ⚠ Required for MODULES that reference another module's collections

Compile now **fails** if a collection's `x-reference` targets a collection the module neither owns nor
declares. If you maintain a module, declare the edges in its `package.json`:

```json
"dreamteamer": {
  "dependencies": ["crm"],          // HARD: this module cannot compile without crm
  "peerDependencies": ["contacts"]  // SOFT: works without it; references go unresolved
}
```

The error names which to add. The engine's own nine collections are an implicit dependency of every
module — you never declare those.

A workspace that only has its own collections needs nothing.

### `modules` is now a collection

Projected by compile from each module's `package.json` — nothing to seed, nothing to write. If you
happened to have your own collection named `modules`, rename it; the name is taken.

### Optional: title your module

The nav groups by owning module and derives a label from the id, so `crm` renders as "Crm". Set the
real one where only the module knows it:

```json
"dreamteamer": { "title": "CRM" }
```

`group:` on a collection is **deprecated** as a nav axis from this release. It is still read by
nothing and needs no removal.

---

## 0.6.2 → 0.6.3

**⚠ A behaviour change worth checking your scripts for.**

In the meta verbs, an empty value now **UNSETS** a key instead of writing an empty string:

```bash
dt ui-views set my-view options.provider=      # 0.6.2: wrote provider: ''
                                               # 0.6.3: removes the key
```

This matches what `store.set` has always done for top-level record fields. If a script of yours
relied on getting a literal `''`, write it explicitly. Nothing on disk changes until you run such a
command, so there is no data migration.

---

## 0.6.1 → 0.6.2

No action required.

- **compile stopped validating ui-view `layout` ids.** The allowlist mirrored the VS Code extension's
  component registry from a different repo and rejected layouts that worked (`kanban`, `calendar`,
  `map`, then `erd`, `graph`). An unregistered id now degrades to a table rather than failing the
  compile. If you added a `dreamteamer.studio.layouts` key to work around it, you can delete it — it
  is read by nothing.
- **`dt install` no longer abandons the whole restore** when one git module is unreachable. Rerun it
  after a failed restore and the rest come down.

---

## Older than 0.6.1

Upgrade straight to the latest, then `dt compile && dt check`. Read the **0.6.3 → 0.6.4** section
above if you maintain a module — the reference-declaration gate is the one change in this range that
can fail a compile.
