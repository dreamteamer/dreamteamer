import { scaffoldKey } from "./scaffoldKey.ts"

export function readmeText({
  id,
  pkgName,
  description,
  extension,
}: {
  id: string
  pkgName: string
  description?: string | true
  extension?: boolean
}): string {
  const key = scaffoldKey(id)
  return [
    `# ${pkgName}`,
    "",
    description || "A dreamteamer module.",
    "",
    "```bash",
    `dt install ${pkgName}`,
    ...(extension ? [`dt env set ${key}   # in a terminal: typed at a hidden prompt, never on a command line`] : []),
    "```",
    "",
    ...(extension
      ? [
          `${key} is a secret: set it with \`dt env set ${key}\` in a terminal, or on Modules › ${id} › Environment in the app — never with --input.`,
          "",
        ]
      : []),
    "## Developing it",
    "",
    "```bash",
    "dt compile && dt status                  # the inline module is live in this workspace",
    "npm test                                 # node --test on dreamteamer/testing",
    `dt check modules/${id} --alone            # exit 0: publishable`,
    "```",
    "",
    "Writing a module: the `using-dreamteamer` skill, references/writing-a-module.md.",
    "",
  ].join("\n")
}
