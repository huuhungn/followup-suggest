#!/usr/bin/env node
// Follow-up menu for hosts that render MCP Apps (T3 Code): one tool the agent calls, one page that shows its rows.
// Plain JSON-RPC over stdio, one message per line; no dependencies.
import { readFileSync, realpathSync } from "node:fs"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"

const { version } = JSON.parse(readFileSync(new URL("../.claude-plugin/plugin.json", import.meta.url), "utf8"))
const URI = "ui://followup-suggest/menu.html"
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]
export const MAX_ROWS = 5
export const MAX_TEXT = 600
export const MAX_LABEL = 40

const DESCRIPTION = [
  "Show the user a menu of 1 to 5 follow-up prompts they can tick, edit and send.",
  "This is the normal way to end a turn that changed files, ran a task or finished a review: call it once, right before your final reply, whenever a useful step is still open (not checked, not tested, not committed, found on the way, deferred to later).",
  "Do not call it for a factual answer, a finished explanation, a closed decision, when nothing useful is left, when you wait for background work, or as a subagent or delegated task.",
  "Each row is a complete message in the user's voice and language that makes sense without the others: name the file, PR or thing it is about.",
  "Give every step you can already tell the request still needs, in the order to do them; put small steps that belong together in one row.",
  "For an open decision write one row with the option you recommend, never two rows that contradict each other.",
  "Leave out what the user ruled out, what only the user can do, and anything destructive.",
  "Do not repeat the rows in your reply.",
].join(" ")

const TOOL = {
  name: "suggest_followups",
  title: "Suggest follow-ups",
  description: DESCRIPTION,
  inputSchema: {
    type: "object",
    properties: {
      rows: {
        type: "array",
        minItems: 1,
        maxItems: MAX_ROWS,
        items: {
          type: "object",
          properties: {
            label: { type: "string", maxLength: MAX_LABEL, description: "What the row does, in 2 to 5 words. Shown beside the prompt, never sent." },
            text: { type: "string", minLength: 1, maxLength: MAX_TEXT, description: "The prompt to send." },
          },
          required: ["text"],
          additionalProperties: false,
        },
      },
    },
    required: ["rows"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  // Claude Code hides MCP tools behind its tool search; an unseen tool is never called at the end of a turn.
  _meta: { ui: { resourceUri: URI }, "anthropic/alwaysLoad": true },
}

const TAG_CHARS = /[\u{e0000}-\u{e007f}]/u // only good for hiding text; the page drops such rows

/** What is wrong with the tool's arguments, or null. */
export function problem(args) {
  const rows = args?.rows
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_ROWS) return `rows must be a list of 1 to ${MAX_ROWS} items`
  for (const [i, row] of rows.entries()) {
    if (typeof row?.text !== "string" || !row.text.trim()) return `row ${i + 1} needs a text`
    if (row.text.length > MAX_TEXT) return `row ${i + 1} is longer than ${MAX_TEXT} characters`
    if (row.label !== undefined && (typeof row.label !== "string" || row.label.length > MAX_LABEL)) return `the label of row ${i + 1} must be text of at most ${MAX_LABEL} characters`
    if (TAG_CHARS.test(row.text + (row.label ?? ""))) return `row ${i + 1} contains hidden characters`
  }
  return null
}

class RpcError extends Error {
  constructor(code, message) { super(message); this.code = code }
}

export function handle(method, params) {
  switch (method) {
    case "initialize":
      return {
        protocolVersion: PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOLS[0],
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: "followup-suggest", version },
        instructions: "End every turn that did real work and leaves a useful step open with one suggest_followups call, right before your final reply. Do not list next steps in the reply instead.",
      }
    case "ping": return {}
    case "tools/list": return { tools: [TOOL] }
    case "tools/call": {
      if (params?.name !== TOOL.name) throw new RpcError(-32602, "Unknown tool: " + params?.name)
      const wrong = problem(params.arguments)
      if (wrong) return { isError: true, content: [{ type: "text", text: "Nothing shown: " + wrong + "." }] }
      return { content: [{ type: "text", text: "The menu is on the user's screen. Now write your final reply; do not repeat the rows in it." }] }
    }
    case "resources/list":
      return { resources: [{ uri: URI, name: "Follow-up menu", mimeType: "text/html;profile=mcp-app" }] }
    case "resources/templates/list": return { resourceTemplates: [] }
    case "resources/read": {
      if (params?.uri !== URI) throw new RpcError(-32002, "Unknown resource: " + params?.uri)
      const text = readFileSync(new URL("./menu.html", import.meta.url), "utf8")
      return { contents: [{ uri: URI, mimeType: "text/html;profile=mcp-app", text, _meta: { ui: { permissions: { clipboardWrite: {} } } } }] }
    }
    default: throw new RpcError(-32601, "Method not found: " + method)
  }
}

function serve() {
  const reply = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n")
  createInterface({ input: process.stdin }).on("line", (line) => {
    if (!line.trim()) return
    let message
    try { message = JSON.parse(line) } catch { return reply({ id: null, error: { code: -32700, message: "Parse error" } }) }
    if (message?.id === undefined || message.id === null || typeof message.method !== "string") return // a notification or a reply
    try { reply({ id: message.id, result: handle(message.method, message.params) }) }
    catch (err) { reply({ id: message.id, error: { code: err.code ?? -32603, message: err.message } }) }
  })
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) serve()
