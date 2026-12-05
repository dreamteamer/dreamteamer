// A fake terminal for the prompt's injection seam (cr-dt-012 Task 6): an input stream that says it is a
// TTY and records every raw-mode switch, and a screen that records everything drawn on it, so a test can
// type at a prompt and then search what was echoed.
import { PassThrough, Writable } from "node:stream"

export class FakeKeyboard extends PassThrough {
  isTTY = true
  isRaw = false
  /** every setRawMode call, in order: the last one is the state the terminal is left in */
  raw: boolean[] = []
  setRawMode(on: boolean): this {
    this.raw.push(on)
    this.isRaw = on
    return this
  }
}

export class FakeScreen extends Writable {
  isTTY = true
  columns = 120
  rows = 40
  text = ""
  _write(chunk: Buffer | string, _enc: BufferEncoding, cb: () => void): void {
    this.text += chunk.toString()
    this.emit("drawn")
    cb()
  }
  /** resolves once the screen shows `re` — the prompt is up and waiting */
  shows(re: RegExp, ms = 10_000): Promise<void> {
    return new Promise((resolve, reject) => {
      if (re.test(this.text)) return resolve()
      const timer = setTimeout(() => reject(new Error(`the screen never showed ${re}:\n${this.text}`)), ms)
      const check = () => {
        if (!re.test(this.text)) return
        clearTimeout(timer)
        this.off("drawn", check)
        resolve()
      }
      this.on("drawn", check)
    })
  }
}

/** A fresh keyboard and screen. */
export const fakeTty = () => ({ keyboard: new FakeKeyboard(), screen: new FakeScreen() })
