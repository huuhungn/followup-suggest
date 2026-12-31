import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { runInNewContext } from "node:vm"
import { cleanText } from "../hooks/register.js"
import { MAX_LABEL, MAX_LEAD, MAX_ROWS, MAX_TEXT, handle, ownLine, problem } from "./server.mjs"

const row = { label: "Run the tests", text: "Run the parser tests and report the failures." }

test("rows are checked before anything is shown", () => {
  assert.equal(problem({ rows: [row] }), null)
  assert.equal(problem({ rows: Array(MAX_ROWS).fill({ text: "x".repeat(MAX_TEXT) }) }), null)
  for (const bad of [undefined, {}, { rows: [] }, { rows: Array(MAX_ROWS + 1).fill(row) }, { rows: ["text"] }, { rows: [null] }, { rows: [{ text: "  " }] },
    { rows: [{ text: "x".repeat(MAX_TEXT + 1) }] }, { rows: [{ text: "x", label: "x".repeat(MAX_LABEL + 1) }] }, { rows: [{ text: "x", label: 1 }] }, { rows: [{ text: "x", approval: "yes" }] },
    { rows: [{ text: "x\u{e0041}" }] }]) {
    assert.ok(problem(bad), JSON.stringify(bad)?.slice(0, 60))
    assert.equal(handle("tools/call", { name: "suggest_followups", arguments: bad }).isError, true)
  }
  assert.equal(handle("tools/call", { name: "suggest_followups", arguments: { rows: [row] } }).isError, undefined)
})

test("the tool points at a page the server can serve", () => {
  const [tool] = handle("tools/list").tools
  const [listed] = handle("resources/list").resources
  assert.equal(tool._meta.ui.resourceUri, listed.uri)
  assert.equal(tool.annotations.readOnlyHint, true)
  const [page] = handle("resources/read", { uri: listed.uri }).contents
  assert.equal(page.mimeType, "text/html;profile=mcp-app")
  // Rows are written by a model: they may only reach the page as text.
  assert.doesNotMatch(page.text, /innerHTML|insertAdjacentHTML|document\.write/)
  assert.doesNotMatch(page.text, /https?:\/\//) // self-contained
  const { version } = JSON.parse(readFileSync(new URL("../.claude-plugin/plugin.json", import.meta.url), "utf8"))
  assert.ok(page.text.includes(`VERSION = "${version}"`)) // pointing at the title tells which version a thread runs
  assert.throws(() => handle("resources/read", { uri: "ui://other" }), /Unknown resource/)
})

test("speaks JSON-RPC over stdio, one line per message, and survives bad input", async () => {
  const child = spawn(process.execPath, [fileURLToPath(new URL("./server.mjs", import.meta.url))], { stdio: ["pipe", "pipe", "inherit"] })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const next = async () => JSON.parse((await lines.next()).value)
  const send = (value) => child.stdin.write((typeof value === "string" ? value : JSON.stringify({ jsonrpc: "2.0", ...value })) + "\n")
  send({ id: 0, method: "initialize", params: { protocolVersion: "2025-06-18" } })
  const init = await next()
  assert.equal(init.id, 0)
  assert.equal(init.result.protocolVersion, "2025-06-18")
  assert.equal(init.result.serverInfo.version, JSON.parse(readFileSync(new URL("../.claude-plugin/plugin.json", import.meta.url), "utf8")).version)
  send({ method: "notifications/initialized" }) // no reply
  send("not json")
  assert.equal((await next()).error.code, -32700)
  send({ id: "a", method: "nope" })
  assert.deepEqual([(await next()).error.code], [-32601])
  send({ id: "b", method: "tools/call", params: { name: "suggest_followups", arguments: { rows: [row] } } })
  assert.equal((await next()).id, "b")
  child.stdin.end()
  assert.deepEqual(await once(child, "exit"), [0, null])
})

// Runs the page's own script against the few DOM calls it makes, with this test as the host.
async function openMenu(rows, lead) {
  const element = (id) => ({ id, hidden: false, value: "", textContent: "", children: [], on: {}, attributes: {},
    append(...nodes) { this.children.push(...nodes) }, replaceChildren(...nodes) { this.children = nodes }, focus() {}, click() { this.on.click() },
    addEventListener(type, run) { this.on[type] = run }, setAttribute(name, value) { this.attributes[name] = value } })
  const byId = {}, posted = [], win = element("window"), $ = (id) => byId[id] ??= element(id)
  const parent = { postMessage: (message) => posted.push(structuredClone(message)) }
  const boxes = () => $("rows").children.map((item) => item.children[0].children[0])
  process.env.FOLLOWUPS_LEAD = lead ?? ""
  const html = handle("resources/read", { uri: "ui://followup-suggest/menu.html" }).contents[0].text
  runInNewContext(html.split("<script>")[1].split("</script>")[0], { parent, navigator: {}, ResizeObserver: class { observe() {} },
    document: { getElementById: $, createElement: element, querySelectorAll: boxes, documentElement: {}, hasFocus: () => false },
    addEventListener: (type, run) => win.addEventListener(type, run), window: win })
  const host = async (message) => { win.on.message({ source: parent, data: { jsonrpc: "2.0", ...message } }); await new Promise(setImmediate) }
  await host({ id: posted[0].id, result: {} })
  await host({ method: "ui/notifications/tool-input", params: { arguments: { rows } } })
  return { $, host, sent: () => posted.filter((m) => m.method === "ui/message"),
    tick(i, isOn = true) { boxes()[i].checked = isOn; boxes()[i].on.change() },
    key(event) { let isStopped = false; win.on.keydown({ key: "Enter", preventDefault() { isStopped = true }, ...event }); return isStopped },
    edit(text) { $("draft").value = text; $("draft").on.input() } }
}
const DO = ["Do A", "Do B", "Do C"].map((text) => ({ text }))

test("the page sends only what is in the box, and only on Send", async () => {
  const { $, host, sent, tick, edit } = await openMenu(DO)
  tick(0); tick(1)
  assert.match($("draft").value, /until all of them are finished.*\n1\. Do A\n2\. Do B$/)
  edit("My own words")
  assert.equal(sent().length, 0)
  $("send").on.click(); $("send").on.click() // the second press while the host asks does nothing
  assert.deepEqual(sent().map((m) => m.params), [{ role: "user", content: [{ type: "text", text: "My own words" }] }])
  await host({ id: sent()[0].id, result: { isError: true } })
  assert.equal($("draft").value, "My own words")
  assert.match($("status").textContent, /^Not sent/)
  $("send").on.click()
  assert.equal(sent().length, 2)
  await host({ id: sent()[1].id, result: {} })
  assert.equal($("status").textContent, "Sent")
  assert.deepEqual($("rows").children.map((item) => item.children[0].children[2].textContent), ["Sent", "Sent", ""])
  assert.equal($("send").textContent, "Send the rest (1)")
  $("send").on.click()
  assert.equal(sent()[2].params.content[0].text, "Do C")
  await host({ id: sent()[2].id, result: {} })
  assert.equal($("send").hidden, true)
  tick(0) // a sent row can go again
  assert.deepEqual([$("send").hidden, $("send").textContent, $("draft").value], [false, "Send (1)", "Do A"])
})

test("with nothing ticked Send takes every row, and a refusal marks none as sent", async () => {
  const { $, host, sent, tick } = await openMenu(DO, "Finish it all")
  assert.deepEqual([$("send").hidden, $("send").disabled, $("send").textContent], [false, false, "Send all (4)"])
  $("send").on.click()
  assert.equal(sent()[0].params.content[0].text, "Finish it all\n1. Do A\n2. Do B\n3. Do C")
  await host({ id: sent()[0].id, error: { message: "Declined by the user." } })
  assert.equal($("status").textContent, "Not sent. ")
  assert.equal($("send").textContent, "Send all (4)")
  tick(1); tick(3)
  assert.equal($("send").textContent, "Send (2)")
  $("send").on.click()
  await host({ id: sent()[1].id, result: {} })
  assert.equal($("send").textContent, "Send the rest (3)") // the own line opens every message
  $("send").on.click()
  assert.equal(sent()[2].params.content[0].text, "Finish it all\n1. Do A\n2. Do C")
  await host({ id: sent()[2].id, result: {} })
  assert.equal($("send").hidden, true)
  assert.equal((await openMenu(DO.slice(0, 1))).$("send").textContent, "Send")
})

test("a row that approves something goes only when it is ticked", async () => {
  const { $, host, sent, tick } = await openMenu([...DO.slice(0, 2), { text: "Release it now", approval: true }], "Finish it all")
  assert.equal($("rows").children[2].children[0].children[2].textContent, "Tick to approve")
  assert.equal($("send").textContent, "Send all (3)")
  $("send").on.click({ detail: 1 })
  assert.equal(sent()[0].params.content[0].text, "Finish it all\n1. Do A\n2. Do B")
  await host({ id: sent()[0].id, result: {} })
  assert.equal($("send").hidden, true)
  tick(2)
  assert.deepEqual([$("send").hidden, $("draft").value], [false, "Release it now"])
  const twice = await openMenu(DO)
  twice.tick(0)
  twice.$("send").on.click({ detail: 1 })
  await twice.host({ id: twice.sent()[0].id, result: {} })
  twice.$("send").on.click({ detail: 2 }) // the rest of a double click
  assert.equal(twice.sent().length, 1)
})

test("after an edit a tick adds its line once and an untick takes it out", async () => {
  const { $, tick, edit } = await openMenu(DO)
  tick(0)
  edit("Do A, carefully")
  tick(1)
  assert.equal($("draft").value, "Do A, carefully\nDo B")
  tick(1, false); tick(1); tick(2); tick(1, false)
  assert.equal($("draft").value, "Do A, carefully\nDo C")
  tick(0, false); tick(2, false); tick(0); tick(1) // nothing ticked: start over
  edit($("draft").value + "\nBe quick")
  tick(1, false) // a numbered line goes too
  assert.match($("draft").value, /\n1\. Do A\nBe quick$/)
})

test("hidden characters never reach the message, by the same rules as the mod", async () => {
  for (const text of ["Run\u200b the\u202e tests", "one\ntwo\u0007", "a\u3164b \ufe0f c", "\x1b[31mred\x1b[0m", "e" + "\u0301".repeat(9), "Ti\u1ebfng Vi\u1ec7t \u{1f600}"]) {
    const { $, tick } = await openMenu([{ text }])
    tick(0)
    assert.equal($("draft").value, cleanText(text, 600))
    assert.equal($("rows").children[0].children[0].children[1].children.at(-1), cleanText(text, 600))
  }
  const { $ } = await openMenu([{ text: "Run the tests\u{e0041}" }])
  assert.equal($("menu").hidden, true)
})

test("the user's own line is a row of its own that opens the message", async () => {
  const lead = 'Finish it all, "in one go" </script><b>', own = lead + " $& $`"
  const { $, tick, edit } = await openMenu(DO, own + "\u200b")
  assert.equal($("rows").children.length, 4)
  assert.match($("title").title, /^followup-suggest \d+\.\d+\.\d+$/)
  tick(0); tick(1); tick(2)
  assert.ok(!$("draft").value.includes("Finish it all"))
  tick(3)
  assert.equal($("draft").value, own + "\n1. Do A\n2. Do B\n3. Do C")
  tick(1, false); tick(2, false)
  assert.equal($("draft").value, own + "\nDo A")
  tick(0, false)
  assert.equal($("draft").value, own) // it can go alone
  tick(3, false)
  assert.equal($("draft").value, "")
  tick(0)
  edit("Do A, carefully")
  tick(3)
  assert.equal($("draft").value, own + "\nDo A, carefully")
  tick(3, false)
  assert.equal($("draft").value, "Do A, carefully")
  edit("")
  tick(3)
  assert.equal($("draft").value, own)
  const several = await openMenu(DO, own)
  several.tick(0); several.tick(1)
  several.edit(several.$("draft").value + "\nBe quick")
  several.tick(3) // the built-in opening line makes way
  assert.equal(several.$("draft").value, own + "\n1. Do A\n2. Do B\nBe quick")
  const one = await openMenu(DO.slice(0, 1), "x".repeat(MAX_LEAD + 1))
  one.$("all").on.click()
  assert.equal(one.$("draft").value, "x".repeat(MAX_LEAD) + "\nDo A")
  assert.equal((await openMenu([], lead)).$("menu").hidden, true)
  assert.equal((await openMenu(DO)).$("rows").children.length, 3)
})

test("without FOLLOWUPS_LEAD the line saved with /fu lead is used", () => {
  const home = mkdtempSync(join(tmpdir(), "followups-")), store = join(home, "plugins", "store"), env = { CLAUDE_CONFIG_DIR: home }
  try {
    assert.equal(ownLine(env), "")
    mkdirSync(store, { recursive: true })
    const save = (name, text, time) => { writeFileSync(join(store, name), text); utimesSync(join(store, name), time, time) }
    save("followup-suggest_inline-a.json", '{"lead":"Old"}', 1000)
    save("followup-suggest_followup-suggest-b.json", JSON.stringify({ lead: "y".repeat(MAX_LEAD + 1) }), 2000)
    save("followup-suggest_inline-a.json.bak", '{"lead":"Backup"}', 3000)
    save("other_inline-c.json", '{"lead":"Other"}', 3000)
    assert.equal(ownLine(env), "y".repeat(MAX_LEAD))
    assert.equal(ownLine({ ...env, FOLLOWUPS_LEAD: "Mine" }), "Mine")
    assert.equal(ownLine({ ...env, FOLLOWUPS_LEAD: "" }), "")
    for (const bad of ["{", "null", '{"lead":1}', "{}"]) { save("followup-suggest_inline-a.json", bad, 4000); assert.equal(ownLine(env), "") }
  } finally { rmSync(home, { recursive: true }) }
})

test("Ctrl+Enter anywhere in the menu presses Send once, Enter does not", async () => {
  const { sent, tick, key } = await openMenu(DO)
  tick(0)
  assert.equal(key({}), false)
  key({ ctrlKey: true, isComposing: true }); key({ ctrlKey: true, repeat: true })
  assert.equal(sent().length, 0)
  assert.equal(key({ ctrlKey: true }), true) // the focused button must not be pressed as well
  assert.equal(sent().length, 1)
  const mac = await openMenu(DO)
  mac.key({ metaKey: true }) // nothing ticked: only the button sends everything
  assert.equal(mac.sent().length, 0)
  mac.tick(0); mac.key({ metaKey: true })
  assert.equal(mac.sent().length, 1)
})

test("a call the server refused shows no menu and sends nothing", async () => {
  const { $, host, sent, tick, key } = await openMenu(DO)
  assert.equal($("menu").hidden, false)
  tick(0)
  await host({ method: "ui/notifications/tool-result", params: { isError: true, content: [] } })
  assert.equal($("menu").hidden, true)
  key({ ctrlKey: true })
  assert.equal(sent().length, 0)
})
