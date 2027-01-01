// One of several processes adding rows at once (rows-write.test.ts). argv: root collection ids(comma)
// fields(JSON). Prints one line per id: `<id> won`, `<id> refused`, or `<id> error:<first line>`.
import { Store } from "../../src/store/Store.ts"

const [root, collection, ids, fields] = process.argv.slice(2)
for (const id of ids.split(",")) {
  try {
    new Store({ root }).add(collection, JSON.parse(fields), { id })
    console.log(`${id} won`)
  } catch (e) {
    console.log(`${id} ${/already exists/.test(e.message) ? "refused" : `error:${e.message.split("\n")[0]}`}`)
  }
}
