import { expect, test } from 'claude-code/testing'
import { isWholeMenu, habitualLead, pickSkills, knownCommandNames, dropUnknownCommands, cleanText, computeTuning, extractPaths, forbiddenVerbs, flatBans, dropForbidden, dropOffTopic, STRINGS, detectLang, parseLine, parsePrompts, cleanLine, existsTarget, isRisky, dropAlreadyChecked, displayWidth, addToDraft } from '../hooks/register.js'

type Seen = {
  forkCalls: number; haikuCalls: number; draft: string; fills: string[]; attended?: string; forkThrows?: boolean
  store: Record<string, unknown>; missing?: string[]; present?: string[]; forkPrompt?: string; forkGate?: Promise<void>; forkStarted?: () => void
  storeGetGate?: (key: string) => Promise<void>; existsGate?: () => Promise<void>
  commandsGate?: () => Promise<void>; haikuGate?: () => Promise<void>; haikuThrows?: boolean
  storeSetGate?: (key: string) => Promise<void>; storeDeleteGate?: (key: string) => Promise<void>
  fallbackSystem?: string; commands?: Array<{ name: string; description: string; source: string }>
  agents?: Array<Record<string, unknown>>
  debug?: string
  fillRefused?: boolean
  noUsage?: boolean
  forkCut?: (signal: AbortSignal) => Promise<void>
  rateLimits?: Array<{ kind: string; percentUsed: number; resetsAt?: string }>; toasts?: string[]
  versions?: Record<string, number>; beforeSet?: (key: string) => void
  draws?: number; sid?: string; messages?: unknown[]; noKeys?: boolean
}

// Stubs answer in Claude Code's place, in the shape the test kit asks for per event.
// forkText: text the session-model fork returns, or null = the fork cannot answer. A list: one text per call, the last repeats.
// haikuText: text the Haiku fallback returns, or null = it cannot answer either.
function stubs(on: any, forkText: string | string[] | null, haikuText: string | null, seen: Seen) {
  on('session.start', (_api: unknown, e: unknown) => e)
  on('turn.complete', () => ({ text: '' }))
  on('ui.invalidate', () => { seen.draws = (seen.draws ?? 0) + 1; return { value: undefined } })
  on('prompt.submit', (_api: unknown, e: unknown) => e)
  on('turn.start', (_api: unknown, e: unknown) => e)
  on('command.register', () => ({ value: undefined }))
  on('env.get', (_api: unknown, e: { name: string }) => ({ value: e.name === 'FOLLOWUP_SUGGEST_DEBUG' ? seen.debug : undefined }))
  on('prompt.attachment', (_api: unknown, e: { text: string }) => ({ text: e.text }))
  on('session.surfaces', () => {
    if (seen.attended === 'throw') throw new Error('unknown method session.surfaces')
    return { value: seen.attended === '0' ? [] : ['terminal'] }
  })
  on('store.get', async (_api: unknown, e: { key: string; isVersioned?: true }) => {
    if (seen.storeGetGate) await seen.storeGetGate(e.key)
    // Claude Code 2.1.326 does not pass `isVersioned` on and answers with the bare value.
    return { value: seen.store[e.key], ...(e.isVersioned ? { version: seen.versions?.[e.key] ?? 0 } : {}) }
  })
  on('store.set', async (_api: unknown, e: { key: string; value: unknown; ifVersion?: number }) => {
    if (seen.storeSetGate) await seen.storeSetGate(e.key)
    if (seen.beforeSet) seen.beforeSet(e.key)
    const version = seen.versions?.[e.key] ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== version) return { value: { isSet: false, version } }
    seen.store[e.key] = e.value
    ;(seen.versions ??= {})[e.key] = version + 1
    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: version + 1 } }
  })
  on('session.usage', () => ({ value: { startedAt: 1, context: { usedTokens: 1 }, rateLimits: seen.rateLimits ?? [] } }))
  on('ui.toast', (_api: unknown, e: { text: string }) => { (seen.toasts ??= []).push(e.text); return { value: undefined } })
  on('ui.render', (api: any, e: any) => api.ui.resolve(e).Text({ children: ['base'] }))
  on('session.id', () => ({ value: seen.sid ?? 'test-session' }))
  on('session.messages', () => ({ value: seen.messages ?? [] }))
  on('command.list', async () => {
    if (seen.commandsGate) await seen.commandsGate()
    return { value: seen.commands ?? [] }
  })
  on('agent.list', () => ({ value: seen.agents ?? [] }))
  on('store.delete', async (_api: unknown, e: { key: string }) => {
    if (seen.storeDeleteGate) await seen.storeDeleteGate(e.key)
    delete seen.store[e.key]
    return { value: undefined }
  })
  on('store.keys', () => {
    if (seen.noKeys) throw new Error('unknown method store.keys')
    return { value: Object.keys(seen.store) }
  })
  on('fs.exists', async (_api: unknown, e: { path: string }) => {
    if (seen.existsGate) await seen.existsGate()
    // The host resolves the path first: on Windows a POSIX path lands on the current drive (C:\home\...), on Linux a
    // Windows path is relative and lands under the working directory (/home/runner/.../C:/nope/...).
    const p = String(e.path).replace(/\\/g, '/')
    // A missing path does not start existing when the words after it are added: only paths listed in `present` do.
    if ((seen.present || []).some((m) => p === m || p.endsWith('/' + m))) return { value: true }
    return { value: !(seen.missing || []).some((m) => p === m || p.endsWith(':' + m) || p.endsWith('/' + m) || p.includes(m + ' ')) }
  })
  on('model.fork', async (_api: unknown, e: { prompt: string }, next: any) => {
    if (seen.forkCut) {
      await seen.forkCut(next.signal)
      return { value: { isAnswered: false, reason: 'aborted' } }
    }
    if (seen.forkStarted) seen.forkStarted()
    if (seen.forkGate) await seen.forkGate
    if (seen.forkThrows) throw new Error('unknown method model.fork')
    seen.forkPrompt = e.prompt
    const text = Array.isArray(forkText) ? forkText[Math.min(seen.forkCalls, forkText.length - 1)] : forkText
    seen.forkCalls += 1
    return text === null
      ? { value: { isAnswered: false, reason: 'nothing-to-fork' } }
      : { value: { isAnswered: true, text, ...(seen.noUsage ? {} : { usage: { input_tokens: 10, output_tokens: 120, cache_read_input_tokens: 9800, cache_creation_input_tokens: 190 } }) } }
  })
  on('model.complete', async (_api: unknown, e: { system: string }) => {
    seen.fallbackSystem = e.system
    seen.haikuCalls++
    if (seen.haikuGate) await seen.haikuGate()
    if (seen.haikuThrows) throw new Error('fallback failed')
    return haikuText === null
      ? { value: { isAnswered: false, reason: 'rate limited' } }
      : { value: { isAnswered: true, text: haikuText } }
  })
  on('prompt.read', () => ({ value: { text: seen.draft, cursor: seen.draft.length } }))
  // The editor's answer to a keystroke, and core's echo of a box change: both report the draft as it now stands.
  on('prompt.edit', () => ({ text: seen.draft, cursor: seen.draft.length }))
  on('prompt.change', (_api: unknown, e: { text: string }) => ({ text: e.text }))
  on('tool.call', () => ({ result: {}, text: 'ok' }))
  on('prompt.fill', (_api: unknown, e: { text: string; mode?: string }) => {
    // The engine strips a refusal cause a hook writes itself, so a stub can only say the text was not taken.
    if (seen.fillRefused) return { isFilled: false }
    seen.draft = e.mode === 'append' ? seen.draft + e.text : e.text
    seen.fills.push(e.text)
    return { isFilled: true }
  })
}

const ANSWER = 'Đã sửa xong hàm parse và cập nhật file cấu hình theo yêu cầu, chưa chạy test nào cả.'
const THREE = 'VERIFY: Chạy lại toàn bộ test của thay đổi này\nNEXT: Xem diff của file cấu hình\nHANDOFF: Chuẩn bị mô tả PR cho nhánh hiện tại'
const OTHER = 'VERIFY: Đọc lại file cấu hình vừa ghi\nNEXT: Mở PR nháp cho nhánh hiện tại'
// The older tests assert the Vietnamese UI, so they pin it; the i18n tests start from an empty store (English default).
const DO_ALL = 'Làm hết các việc sau theo thứ tự. Việc nào đã thừa thì nói rõ rồi làm việc kế tiếp. Cuối cùng báo việc nào đã xong, việc nào còn lại.\n'
const fresh = (): Seen => ({ forkCalls: 0, haikuCalls: 0, draft: '', fills: [], store: { lang: 'vi' } })
const blank = (): Seen => ({ forkCalls: 0, haikuCalls: 0, draft: '', fills: [], store: {} })
const band = async ($: any) => JSON.stringify(await $.ui.render({ component: 'AbovePrompt', surface: 'terminal', props: {} }))
const start = ($: any) => $.session.start({ cwd: 'C:/Users/me' })
// The mod saves behind what the person sees; /fu stats answers once every save started before it is done.
const allSaved = ($: any) => $.command.run({ command: 'fu', args: 'stats' })

test('the session fork supplies the menu: tags, star on the first row, no transcript line', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  const r: any = await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(r?.text).toBeFalsy()
  const b = await band($)
  expect(b).toContain('[kiểm chứng] ★ Chạy lại toàn bộ test')
  expect(b).toContain('[bước tiếp] Xem diff của file cấu hình')
  expect(b).toContain('[bàn giao] Chuẩn bị mô tả PR')
  expect(b).toContain('Chèn tất cả 3 gợi ý')
  expect(seen.haikuCalls).toBe(0)
})

test('the rules ask for rows that can all be sent together and one row per open decision', async ($, on) => {
  const seen = fresh()
  stubs(on, null, 'NONE', seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  for (const p of [seen.forkPrompt, seen.fallbackSystem]) {
    expect(p).toContain('inserts every row at once')
    expect(p).toContain('this menu names every step')
    expect(p).toContain('or exactly: DONE')
    expect(p).toContain('never offer two rows that answer the same decision differently')
    expect(p).toContain('decide and carry out the option you judge best')
  }
})

test('a row that answers a question from Claude carries the Vietnamese answer chip', async ($, on) => {
  const input = 'INPUT: Dùng phương án 2, giữ cổng 8080\nNEXT: Xem diff của file cấu hình'
  stubs(on, input, null, fresh())
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const vi = await band($)
  expect(vi).toContain('[trả lời] ★ Dùng phương án 2, giữ cổng 8080')
  expect(vi).not.toContain('cần thông tin')
})

test('the English answer chip replaces needs input', async ($, on) => {
  stubs(on, 'INPUT: Use option 2 and keep port 8080\nNEXT: Show the diff of the config file', null, blank())
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const en = await band($)
  expect(en).toContain('[answer] ★ Use option 2 and keep port 8080')
  expect(en).not.toContain('needs input')
})

test('band rows carry digit hotkeys 1..N and insert-all carries 0; the row text holds no number of its own', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const buttons: any[] = []
  const walk = (n: any) => { if (n && typeof n === 'object') { if (n.type === 'Button') buttons.push(n); (n.children ?? []).forEach(walk) } }
  walk(await $.ui.render({ component: 'AbovePrompt', surface: 'terminal', props: {} }))
  const hotkeys = Object.fromEntries(buttons.map((b) => [b.props.key, b.props.hotkey]))
  expect(hotkeys['fu-0']).toBe('1')
  expect(hotkeys['fu-1']).toBe('2')
  expect(hotkeys['fu-2']).toBe('3')
  expect(hotkeys['fu-all']).toBe('0')
  expect(hotkeys['fu-hide']).toBeUndefined()
  // The engine draws "1: " before a plain Button's children; a number in the text would double it.
  expect(buttons.find((b) => b.props.key === 'fu-0').props.label).toBe('  [kiểm chứng] ★ Chạy lại toàn bộ test của thay đổi này')
})

test('the count is not fixed: one suggestion gets no insert-all row', async ($, on) => {
  const seen = fresh()
  stubs(on, 'VERIFY: Chạy lại test của thay đổi này', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('[kiểm chứng] ★ Chạy lại test')
  expect(b).not.toContain('Chèn tất cả')
})

test('more than five lines are cut to five', async ($, on) => {
  const seen = fresh()
  const seven = Array.from({ length: 7 }, (_, i) => 'NEXT: Việc số ' + (i + 1) + ' của thay đổi này').join('\n')
  stubs(on, seven, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('[bước tiếp] Việc số 5')
  expect(b).not.toContain('"hotkey":"6"')
})

const LONG = 'Chạy lại toàn bộ bộ test tích hợp của thay đổi này rồi đối chiếu kết quả với bản chạy trước đó'
const bandAt = async ($: any, props: any) => JSON.stringify(await $.ui.render({ component: 'AbovePrompt', surface: 'terminal', props }))
// Every node of the tree that carries a key, so a test can look at a button and press it.
const keyed = (t: any, out: any[] = []): any[] => {
  if (t && typeof t === 'object') {
    if (t.key) out.push(t)
    for (const v of Object.values(t)) keyed(v, out)
  }
  return out
}

test('a narrow band cuts the row label to bodyColumns but a press still inserts the full suggestion', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NEXT: ' + LONG, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const tree = await $.ui.render({ component: 'AbovePrompt', surface: 'terminal', props: { bodyColumns: 40 } })
  const b = JSON.stringify(tree)
  expect(b).toContain('…')
  expect(b).not.toContain(LONG)
  // The tree is flattened: row 1 is one label, "  [bước tiếp] ★ " plus the cut text. Claude Code draws the hotkey's
  // "1: " in front of it, so the label gets the other 37 of the 40 columns.
  const row = keyed(tree).find((n: any) => n.key === 'fu-0')
  expect(Array.from(row.label).length).toBe(37)
  // A click and /fu 1 both go through addIndexes, which reads the stored suggestion, not the label.
  await $.command.run({ command: 'fu', args: '1' })
  expect(seen.draft).toBe(LONG)
})

test('displayWidth counts terminal cells: wide letters and emoji take two, combining marks none', () => {
  expect(displayWidth('abc')).toBe(3)
  expect(displayWidth('漢字テスト')).toBe(10)
  expect(displayWidth('한국어')).toBe(6)
  expect(displayWidth('Ｆｕｌｌ')).toBe(8)
  expect(displayWidth('✅ done')).toBe(7)
  expect(displayWidth('Tiếng Việt')).toBe(10)
  expect(displayWidth('Tiếng Việt'.normalize('NFD'))).toBe(10)
  // The band's own marks are one cell wide in common terminals.
  expect(displayWidth('✓ ★ ⚠ ✕ ⏎ ➤ ✎')).toBe(13)
})

test('a wide-character suggestion is cut to the band width in cells, not in characters', async ($, on) => {
  const seen = fresh()
  const WIDE_TEXT = 'テストをもう一度全部実行して結果を前回の実行と比べてください'
  stubs(on, 'NEXT: ' + WIDE_TEXT, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const tree = await $.ui.render({ component: 'AbovePrompt', surface: 'terminal', props: { bodyColumns: 40 } })
  const row = keyed(tree).find((n: any) => n.key === 'fu-0')
  // 40 cells less the engine's "1: ".
  expect(displayWidth(row.label)).toBeLessThanOrEqual(37)
  expect(displayWidth(row.label)).toBeGreaterThanOrEqual(36)
  expect(row.label.endsWith('…')).toBe(true)
  await $.command.run({ command: 'fu', args: '1' })
  expect(seen.draft).toBe(WIDE_TEXT)
})

test('decomposed Vietnamese that fits the band is not cut early by its combining marks', async ($, on) => {
  const seen = fresh()
  const NFD = 'Xem lại tệp cấu hình'.normalize('NFD')
  stubs(on, 'NEXT: ' + NFD, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  // Room for the text: 37 cells less "  [bước tiếp] ★ " (16) = 21; the text is 20 cells but 26 code points.
  const tree = await $.ui.render({ component: 'AbovePrompt', surface: 'terminal', props: { bodyColumns: 40 } })
  const row = keyed(tree).find((n: any) => n.key === 'fu-0')
  expect(row.label.endsWith(NFD)).toBe(true)
  expect(row.label).not.toContain('…')
})

test('narrow bodyColumns also fits the title and the footer', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const tree = await $.ui.render({ component: 'AbovePrompt', surface: 'terminal', props: { bodyColumns: 30 } })
  const hide = keyed(tree).find((n: any) => n.key === 'fu-hide')
  expect(Array.from(hide.label).length).toBe(30)
  expect(hide.label.endsWith('…')).toBe(true)
  expect(JSON.stringify(tree)).not.toContain(STRINGS.vi.header)
})

test('a small maxRows drops the Hide line, then insert-all, then the title, instead of overflowing', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const full = await bandAt($, { maxRows: 6 })
  expect(full).toContain('Chèn tất cả 3 gợi ý')
  expect(full).toContain('✕ Ẩn')
  const noHide = await bandAt($, { maxRows: 5 })
  expect(noHide).toContain('Chèn tất cả 3 gợi ý')
  expect(noHide).not.toContain('✕ Ẩn')
  const noAll = await bandAt($, { maxRows: 4 })
  expect(noAll).toContain('[bàn giao]')
  expect(noAll).not.toContain('Chèn tất cả')
  expect(noAll).toContain('Gợi ý tiếp theo')
  const rowsOnly = await bandAt($, { maxRows: 2 })
  expect(rowsOnly).not.toContain('Gợi ý tiếp theo')
  expect(rowsOnly).toContain('[kiểm chứng]')
  expect(rowsOnly).toContain('[bước tiếp]')
  expect(rowsOnly).not.toContain('3. ')
})

test('without props the band is exactly as before: nothing is cut, nothing is dropped', async ($, on) => {
  const seen = fresh()
  stubs(on, ['NEXT: ' + LONG, 'VERIFY: Chạy lại test của thay đổi này'].join(String.fromCharCode(10)), null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const plain = await band($)
  expect(plain).toContain(LONG)
  expect(plain).toContain(STRINGS.vi.header)
  expect(plain).toContain('Chèn tất cả 2 gợi ý')
  expect(plain).toContain('✕ Ẩn')
  // Roomy props change nothing either; only the press handles differ from one render to the next.
  const handles = (t: string) => t.replace(/"handle":\d+/g, '')
  expect(handles(await bandAt($, { bodyColumns: 500, maxRows: 50 }))).toBe(handles(plain))
})

test('a new menu raises a toast only while the user has collapsed the band', async ($, on) => {
  const seen = fresh()
  const toasts: string[] = (seen.toasts = [])
  stubs(on, [THREE, OTHER], null, seen)
  await start($)
  await bandAt($, { isCollapsed: false })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(toasts).toEqual([])
  await bandAt($, { isCollapsed: true })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(toasts).toEqual(['2 gợi ý mới (khung gợi ý đang thu gọn)'])
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(toasts.length).toBe(1) // the same menu again is not news
})

test('/fu 2 adds that prompt and the band stays, marked as used', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '2' })
  expect(seen.draft).toBe('Xem diff của file cấu hình')
  const b = await band($)
  expect(b).toContain('✓ [bước tiếp] Xem diff')
  expect(b).toContain('[kiểm chứng] ★ Chạy lại toàn bộ test')
})

test('several picks accumulate in the draft and /fu all numbers them', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '1' })
  await $.command.run({ command: 'fu', args: '3' })
  expect(seen.draft).toBe('Chạy lại toàn bộ test của thay đổi này\nChuẩn bị mô tả PR cho nhánh hiện tại')
  // "all" only adds what is not in the box yet, so a prompt is never added twice.
  await $.command.run({ command: 'fu', args: 'all' })
  expect(seen.draft).toBe('Chạy lại toàn bộ test của thay đổi này\nChuẩn bị mô tả PR cho nhánh hiện tại\nXem diff của file cấu hình')
})

test('the insert-all button counts what is left and turns into a done line once every row is in', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  let b = await band($)
  expect(b).toContain('⏎ Chèn tất cả 3 gợi ý')
  expect(b).toContain('Gợi ý tiếp theo')
  await $.command.run({ command: 'fu', args: '1' })
  b = await band($)
  expect(b).toContain('⏎ Chèn 2 gợi ý còn lại')
  expect(b).not.toContain('Chèn tất cả')
  await $.command.run({ command: 'fu', args: '2 3' })
  b = await band($)
  expect(b).toContain('✓ Đã chèn tất cả 3 gợi ý')
  expect(b).toContain('Đã thêm hết 3 gợi ý vào ô nhập')
  expect(b).not.toContain('⏎ Chèn')
  expect(b).not.toContain('Gợi ý tiếp theo')
})

test('a sent menu moves into the history: a folded line, then /fu log shows what was sent and what was not', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '2' })
  await $.prompt.submit({ text: 'Xem diff của file cấu hình' })
  let b = await band($)
  expect(b).not.toContain('Gợi ý tiếp theo')
  expect(b).toContain('Gợi ý đã đưa (1 lượt, gần nhất: gửi 1/3)')
  await $.command.run({ command: 'fu', args: 'log' })
  b = await band($)
  expect(b).toContain('➤ 2. [bước tiếp] Xem diff')
  expect(b).toContain('· 1. [kiểm chứng] Chạy lại toàn bộ test')
  expect(b).toContain('Đóng lịch sử')
  await $.command.run({ command: 'fu', args: 'log' })
  b = await band($)
  expect(b).not.toContain('Đóng lịch sử')
  expect(b).toContain('Gợi ý đã đưa (1 lượt')
  await allSaved($)
  expect((seen.store['band:test-session'] as any).history.length).toBe(1)
})

test('a row that was inserted but edited before sending is marked inserted, not sent', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '1' })
  await $.prompt.submit({ text: 'một câu hoàn toàn khác' })
  await $.command.run({ command: 'fu', args: 'log' })
  const b = await band($)
  expect(b).toContain('✎ 1. [kiểm chứng]')
  expect(b).toContain('gửi 0/3')
})

test('sending clears the box before prompt.submit runs: the inserted row still counts as sent', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '2' })
  // Real order seen in a --debug-file log on Enter: the box clear (prompt.change, empty) starts ~19 ms before prompt.submit.
  seen.draft = ''
  await $.prompt.change({ text: '', cursor: 0, origin: { kind: 'clear' } })
  await $.prompt.submit({ text: 'Xem diff của file cấu hình' })
  let b = await band($)
  expect(b).toContain('gửi 1/3')
  await $.command.run({ command: 'fu', args: 'log' })
  b = await band($)
  expect(b).toContain('➤ 2. [bước tiếp] Xem diff')
  expect(b).toContain('· 1. [kiểm chứng] Chạy lại toàn bộ test')
})

test('sending a skill row keeps its menu in the history, with the row marked sent', async ($, on) => {
  const seen = fresh()
  seen.commands = [{ name: 'git-pushing', description: 'Push the current branch', source: 'plugin' }]
  stubs(on, 'NEXT: /git-pushing đẩy nhánh hiện tại lên origin\n' + THREE.split('\n')[0], null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '1' })
  // A skill runs as a model turn, so the engine raises prompt.submit carrying `command` (PromptSubmitInput.command).
  await $.prompt.submit({ text: '/git-pushing đẩy nhánh hiện tại lên origin', command: { name: 'git-pushing', args: 'đẩy nhánh hiện tại lên origin' }, origin: { kind: 'composer' } })
  let b = await band($)
  expect(b).not.toContain('Gợi ý tiếp theo')
  expect(b).toContain('gửi 1/2')
  await $.command.run({ command: 'fu', args: 'log' })
  b = await band($)
  expect(b).toContain('➤ 1. [bước tiếp] /git-pushing')
})

test('one menu and one insert-all each update the shared statistics in a single write', async ($, on) => {
  const seen = fresh()
  seen.commands = [{ name: 'git-pushing', description: 'Đẩy nhánh hiện tại lên origin', source: 'plugin' }]
  let writes = 0
  seen.storeSetGate = async (key) => { if (key === 'stats') writes += 1 }
  stubs(on, 'NEXT: /git-pushing đẩy nhánh hiện tại lên origin\n' + THREE, null, seen)
  await $.prompt.submit({ text: 'Sửa hàm parse rồi đẩy nhánh hiện tại lên origin' })
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await allSaved($)
  expect(writes).toBe(1)
  expect((seen.store.stats as any).shown).toEqual({ NEXT: 2, VERIFY: 1, HANDOFF: 1 })
  expect((seen.store.stats as any).slash).toEqual({ shown: 1, offered: 1 })
  expect((seen.store.stats as any).calls.fork).toBe(1)
  await $.command.run({ command: 'fu', args: 'all' })
  await allSaved($)
  expect(writes).toBe(2)
  expect((seen.store.stats as any).used).toEqual({ NEXT: 2, VERIFY: 1, HANDOFF: 1 })
  expect((seen.store.stats as any).pos).toEqual({ 0: 1, 1: 1, 2: 1, 3: 1 })
  expect((seen.store.stats as any).slash.used).toBe(1)
})

test('/fu stats reports what the menus cost: model calls, output tokens, cache share and Haiku fallbacks', async ($, on) => {
  const seen = blank()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.turn.complete({ answer: ANSWER + ' Thêm một câu.', durationMs: 1000 })
  await allSaved($)
  const model = (seen.store.stats as any).calls
  expect(model.fork).toBe(2)
  expect(model.forkOut).toBe(240)
  expect(model.forkIn).toBe(20000)
  expect(model.forkCached).toBe(19600)
  expect(Number.isFinite(model.forkMs)).toBe(true)
  const r: any = await $.command.run({ command: 'fu', args: 'stats' })
  expect(r.text).toContain('Model calls: 2 forks of your session (on average ')
  expect(r.text).toContain('120 output tokens')
  expect(r.text).toContain('98% of the input read from cache')
  expect(r.text).not.toContain('Haiku')
})

test('a Haiku fallback is counted in /fu stats', async ($, on) => {
  const seen = fresh()
  stubs(on, null, THREE, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await allSaved($)
  expect((seen.store.stats as any).calls.haiku).toBe(1)
  expect((seen.store.stats as any).calls.fork).toBeUndefined()
  const r: any = await $.command.run({ command: 'fu', args: 'stats' })
  expect(r.text).toContain('Gọi model: 1 lần dự phòng bằng Haiku.')
})

test('a fork whose menu went stale still counts in the cost statistics, and nothing else does', async ($, on) => {
  const seen = blank()
  let release: () => void = () => {}
  seen.forkGate = new Promise<void>((resolve) => { release = resolve })
  const forking = new Promise<void>((resolve) => { seen.forkStarted = resolve })
  stubs(on, THREE, null, seen)
  await start($)
  const pending = $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await forking
  await $.prompt.submit({ text: 'something else entirely' }) // the user moves on while the fork is still writing
  release()
  await pending
  expect(await band($)).not.toContain('[verify]')
  const stats = seen.store.stats as any
  expect(stats.calls.fork).toBe(1)
  expect(stats.calls.forkOut).toBe(120)
  expect(stats.shown).toBeUndefined()
  expect(stats.silent).toBeUndefined()
})

test('a fork that reports no usage counts as a call but adds no tokens to the averages', async ($, on) => {
  const seen = blank()
  seen.noUsage = true
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await allSaved($)
  const model = (seen.store.stats as any).calls
  expect(model.fork).toBe(1)
  expect(model.forkUsage).toBeUndefined()
  const r: any = await $.command.run({ command: 'fu', args: 'stats' })
  expect(r.text).toContain('Model calls: 1 fork of your session (on average ')
  expect(r.text).not.toContain('output tokens')
})

test('a row the input box refused (a dialog holds the keys) gets no check mark and counts as not used', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  seen.fillRefused = true
  await $.command.run({ command: 'fu', args: '1' })
  expect(await band($)).not.toContain('✓')
  await allSaved($)
  expect((seen.store.stats as any).used).toBeUndefined()
  seen.fillRefused = false
  await $.command.run({ command: 'fu', args: '1' })
  expect(await band($)).toContain('✓')
  await allSaved($)
  expect((seen.store.stats as any).used).toEqual({ VERIFY: 1 })
})

test('a row cleared from the box and then not sent is marked inserted, not sent', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '1' })
  seen.draft = ''
  await $.prompt.change({ text: '', cursor: 0, origin: { kind: 'clear' } })
  expect(await band($)).not.toContain('✓')
  await $.prompt.submit({ text: 'một câu hoàn toàn khác' })
  await $.command.run({ command: 'fu', args: 'log' })
  const b = await band($)
  expect(b).toContain('✎ 1. [kiểm chứng]')
  expect(b).toContain('gửi 0/3')
})

test('a menu replaced by a new turn without a submitted prompt is kept in the history too', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.turn.start({ turnId: 't2' })
  await allSaved($)
  expect((seen.store['band:test-session'] as any).history.length).toBe(1)
  expect(await band($)).toContain('gửi 0/3')
})

test('/fu log with nothing saved says so; with a live band the folded history line stays out of the way', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  const r: any = await $.command.run({ command: 'fu', args: 'log' })
  expect(JSON.stringify(r)).toContain('chưa có gợi ý nào được lưu')
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.prompt.submit({ text: 'tiếp tục' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('Gợi ý tiếp theo')
  expect(b).not.toContain('Gợi ý đã đưa')
  await $.command.run({ command: 'fu', args: 'log' })
  expect(await band($)).toContain('Gợi ý đã đưa (mới nhất trước)')
})

test('the history survives a reload even when the band itself is too old to restore', async ($, on) => {
  const seen = fresh()
  seen.store['band:test-session'] = {
    at: Date.now() - 3 * 60 * 60 * 1000, enabled: true, recentUser: [], last: [], used: [],
    history: [{ at: Date.now() - 1000, items: [{ tag: 'NEXT', text: 'Thêm lệnh y', state: 'sent' }, { tag: 'VERIFY', text: 'Đọc lại file x', state: 'unused' }] }],
  }
  stubs(on, 'NONE', null, seen)
  expect(await band($)).toContain('Gợi ý đã đưa (1 lượt, gần nhất: gửi 1/2)')
})

test('/fu all on a fresh menu inserts a numbered list', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: 'all' })
  expect(seen.draft).toBe(DO_ALL + '1. Chạy lại toàn bộ test của thay đổi này\n2. Xem diff của file cấu hình\n3. Chuẩn bị mô tả PR cho nhánh hiện tại')
})

test('a whole menu goes in as one job; a part of it, or questions, go in without that line', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '1 3' })
  expect(seen.draft).toBe('1. Chạy lại toàn bộ test của thay đổi này\n2. Chuẩn bị mô tả PR cho nhánh hiện tại')
  await $.command.run({ command: 'fu', args: 'all' })
  expect(seen.draft).not.toContain('Làm hết các việc sau')
})

test('DONE shows that nothing is left, /fu says so too, and the next prompt takes the line away', async ($, on) => {
  const seen = fresh()
  stubs(on, 'DONE', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await band($)).toContain('✓ Đã xong')
  expect(JSON.stringify(await $.command.run({ command: 'fu', args: '' }))).toContain('không còn việc nào cần làm')
  expect((seen.store.stats as any).silent).toEqual({ n: 1, done: 1 })
  await $.prompt.submit({ text: 'Sửa thêm file cấu hình' })
  await $.turn.start({ turnId: 't2' })
  expect(await band($)).not.toContain('✓ Đã xong')
})

test('NONE, and a DONE from Haiku which saw only the last answer, claim nothing', async ($, on) => {
  const seen = fresh()
  stubs(on, null, 'DONE', seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.haikuCalls).toBe(1)
  const b = await band($)
  expect(b).not.toContain('✓')
  expect(b).not.toContain('DONE')
})

const GOAL = '/goal ' + STRINGS.vi.goalLead + '\n1. Chạy lại toàn bộ test của thay đổi này\n2. Xem diff của file cấu hình\n3. '
const buttonsOf = async ($: any) => {
  const found: Record<string, any> = {}
  const walk = (n: any) => { if (n && typeof n === 'object') { if (n.type === 'Button') found[n.props.key] = n.props; (n.children ?? []).forEach(walk) } }
  walk(await $.ui.render({ component: 'AbovePrompt', surface: 'terminal', props: {} }))
  return found
}

test('9 turns the whole menu into one /goal with a turn limit, which the next menu takes as the request', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect((await buttonsOf($))['fu-goal'].hotkey).toBe('9')
  await $.command.run({ command: 'fu', args: 'goal' })
  expect(seen.draft!.startsWith(GOAL)).toBe(true)
  expect(seen.draft).toContain('dừng sau 8 lượt')
  expect((await buttonsOf($))['fu-goal']).toBeUndefined()
  await $.prompt.submit({ text: seen.draft!, command: { name: 'goal', args: seen.draft!.slice(6) } } as any)
  await $.turn.start({ turnId: 'g' })
  const recent = (seen.store['band:test-session'] as any).recentUser
  expect(recent[recent.length - 1].startsWith(STRINGS.vi.goalLead)).toBe(true)
})

test('/goal is refused when the box holds a draft, and is not offered for one row, questions or a part of a menu', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  seen.draft = 'đang gõ dở'
  await $.command.run({ command: 'fu', args: 'goal' })
  expect(seen.draft).toBe('đang gõ dở')
  expect(seen.toasts).toContain(STRINGS.vi.goalBusy)
  seen.draft = ''
  await $.command.run({ command: 'fu', args: '1' })
  expect((await buttonsOf($))['fu-goal']).toBeUndefined()
})

test('the /goal text forbids nothing: its own words must not make the filter drop rows', () => {
  for (const lang of ['vi', 'en'] as const) expect(forbiddenVerbs(STRINGS[lang].goalLead)).toEqual([])
})

test('a goal edited before sending is still the latest request; /goal clear is not one', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.prompt.submit({ text: '/goal Chỉ sửa trang hướng dẫn cài đặt', command: { name: 'goal', args: 'Chỉ sửa trang hướng dẫn cài đặt' } } as any)
  await $.prompt.submit({ text: '/goal clear', command: { name: 'goal', args: 'clear' } } as any)
  await $.turn.start({ turnId: 'g' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const recent = (seen.store['band:test-session'] as any).recentUser
  expect(recent).toEqual(['Chỉ sửa trang hướng dẫn cài đặt'])
})

test('one row gets no /goal, and /fu goal says why', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NEXT: Chạy lại toàn bộ test của thay đổi này', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect((await buttonsOf($))['fu-goal']).toBeUndefined()
  expect(JSON.stringify(await $.command.run({ command: 'fu', args: 'goal' }))).toContain(STRINGS.vi.goalNone)
  expect(seen.draft ?? '').toBe('')
})

test('after two menus sent whole in a row the model is told to stop unless something is left', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  for (let round = 0; round < 3; round++) {
    await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
    expect(seen.forkPrompt!.includes('menus whole, one after another')).toBe(round === 2)
    seen.draft = ''
    await $.command.run({ command: 'fu', args: 'all' })
    await $.prompt.submit({ text: seen.draft })
    await $.turn.start({ turnId: 't' + round })
  }
  await $.prompt.submit({ text: 'Giờ viết thêm trang hướng dẫn cài đặt' })
  await $.turn.start({ turnId: 'new' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkPrompt).not.toContain('menus whole, one after another')
})

test('isWholeMenu wants every row of a menu, and neither questions nor starters', () => {
  const rows = [{ tag: 'NEXT', text: 'Run the tests' }, { tag: 'VERIFY', text: 'Read the diff' }]
  expect(isWholeMenu(rows, 'Do all:\n1. Run the tests\n2. Read the  diff')).toBe(true)
  expect(isWholeMenu(rows, 'Run the tests')).toBe(false)
  expect(isWholeMenu([], 'Run the tests')).toBe(false)
  expect(isWholeMenu([{ tag: 'ASK', text: 'Why?' }], 'Why?')).toBe(false)
})

test('DONE with a reason is still DONE, and rows beside it win', () => {
  expect(parsePrompts('DONE: everything is finished')).toEqual([])
  expect(parsePrompts('**DONE** - nothing left')).toEqual([])
  expect(parsePrompts('DONE\nVERIFY: Run the tests again').map((it: any) => it.text)).toEqual(['Run the tests again'])
})

test('the finished line goes away when a notification starts a turn, and with /fu off', async ($, on) => {
  const seen = fresh()
  stubs(on, 'DONE: xong cả', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await band($)).toContain('✓ Đã xong')
  seen.draws = 0
  await $.command.run({ command: 'fu', args: 'off' })
  expect(seen.draws).toBeGreaterThan(0)
  expect(await band($)).not.toContain('✓ Đã xong')
  await $.command.run({ command: 'fu', args: 'on' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await band($)).toContain('✓ Đã xong')
  await $.prompt.submit({ text: 'task done', origin: { kind: 'task-notification' } })
  seen.draws = 0
  await $.turn.start({ turnId: 'auto' })
  expect(seen.draws).toBeGreaterThan(0)
  expect(await band($)).not.toContain('✓ Đã xong')
})

test('a submitted prompt clears the band', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.prompt.submit({ text: 'tiếp tục' })
  expect(await band($)).not.toContain('Chạy lại toàn bộ test')
})

test('silence is a valid outcome: NONE shows nothing and costs no fallback call', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NONE', null, seen)
  await start($)
  const r: any = await $.turn.complete({ answer: ANSWER, durationMs: 500 })
  expect(r?.text).toBeFalsy()
  expect(await band($)).not.toContain('Gợi ý tiếp theo')
  expect(seen.haikuCalls).toBe(0)
})

test('drops placeholder/ellipsis lines and duplicates; untagged lines count as next step', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NEXT: Mở file [đường dẫn] và sửa lỗi...\nChạy test\nNEXT: Chạy test\n"Xem diff"', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 500 })
  const b = await band($)
  expect(b).toContain('[bước tiếp] ★ Chạy test')
  expect(b).toContain('[bước tiếp] Xem diff')
  expect(b).not.toContain('"hotkey":"3"')
})

test('falls back to Haiku when the fork cannot answer', async ($, on) => {
  const seen = fresh()
  stubs(on, null, 'VERIFY: Chạy lại test của thay đổi này', seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 500 })
  expect(seen.forkCalls).toBe(1)
  expect(seen.haikuCalls).toBe(1)
  expect(await band($)).toContain('[kiểm chứng] ★ Chạy lại test')
})

test('reports a model failure visibly instead of failing silently', async ($, on) => {
  const seen = fresh()
  stubs(on, null, null, seen)
  await start($)
  const r: any = await $.turn.complete({ answer: ANSWER, durationMs: 500 })
  expect(r.text).toContain('model không trả lời')
  expect(r.text).toContain('rate limited')
})

test('ignores short answers, subagent turns and aborted turns', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NEXT: x', 'NEXT: x', seen)
  await start($)
  await $.turn.complete({ answer: 'ok', durationMs: 10 })
  await $.turn.complete({ answer: 'x'.repeat(200), agentId: 'sub-1', durationMs: 10 })
  await $.turn.complete({ answer: 'y'.repeat(200), isAborted: true, durationMs: 10 })
  expect(seen.forkCalls + seen.haikuCalls).toBe(0)
})

test('turns that ended in a refusal or an API error pay for no model call; an answer does', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, 'NEXT: x', seen)
  await start($)
  await $.turn.complete({ answer: 'API Error: the request exceeded the context window of the model. '.repeat(2), reason: 'error', isAborted: false, durationMs: 10 })
  await $.turn.complete({ answer: 'z'.repeat(200), reason: 'refusal', refusal: { category: null, explanation: null }, isAborted: false, durationMs: 10 })
  expect(seen.forkCalls + seen.haikuCalls).toBe(0)
  expect(await band($)).not.toContain('kiểm chứng')
  await $.turn.complete({ answer: ANSWER, reason: 'answer', isAborted: false, durationMs: 10 })
  expect(seen.forkCalls).toBe(1)
  expect(await band($)).toContain('[kiểm chứng]')
})

test('a background subagent of the main loop still at work holds the menu back until it reports', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, 'NEXT: x', seen)
  await start($)
  seen.agents = [{ id: 'a1', description: 'scan', type: 'general-purpose', status: 'running', kind: 'local_agent' }]
  await $.turn.complete({ answer: ANSWER, durationMs: 10 })
  seen.agents = [{ id: 'a1', description: 'scan', type: 'general-purpose', status: 'waiting', kind: 'local_agent' }]
  await $.turn.complete({ answer: ANSWER, durationMs: 10 })
  expect(seen.forkCalls + seen.haikuCalls).toBe(0)
  expect(await band($)).not.toContain('kiểm chứng')
  // Finished agents, teammates, nested and plugin-spawned agents do not hold it back.
  seen.agents = [
    { id: 'a1', status: 'completed', kind: 'local_agent' },
    { id: 't1', status: 'running', kind: 'in_process_teammate', teammateId: 'rev@team' },
    { id: 'a2', status: 'running', kind: 'local_agent', parentId: 'a9' },
    { id: 'a3', status: 'running', kind: 'local_agent', spawnedBy: 'other-mod' },
  ]
  await $.turn.complete({ answer: ANSWER, durationMs: 10 })
  expect(seen.forkCalls).toBe(1)
  expect(await band($)).toContain('[kiểm chứng]')
})

test('the band yields to a survey: no rows and no digit hotkeys while one holds it, back afterwards', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const during = await $.ui.render({ component: 'AbovePrompt', surface: 'terminal', props: { hasSurvey: true } })
  expect(JSON.stringify(during)).toContain('base')
  expect(JSON.stringify(during)).not.toContain('kiểm chứng')
  expect(keyed(during).some((n: any) => n.hotkey)).toBe(false)
  const after = await $.ui.render({ component: 'AbovePrompt', surface: 'terminal', props: { hasSurvey: false } })
  expect(JSON.stringify(after)).toContain('[kiểm chứng]')
  expect(keyed(after).some((n: any) => n.hotkey === '1')).toBe(true)
})

test('/fu with nothing stored says so and fills nothing', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NONE', null, seen)
  await start($)
  const r: any = await $.command.run({ command: 'fu', args: '1' })
  expect(r.text).toContain('chưa có gợi ý')
  expect(seen.fills).toEqual([])
})

test('unattended runs (claude -p) do not pay for a menu', async ($, on) => {
  const seen = fresh()
  seen.attended = '0'
  stubs(on, THREE, THREE, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls + seen.haikuCalls).toBe(0)
  expect(await band($)).not.toContain('Gợi ý tiếp theo')
})

test('destructive or production-touching suggestions are kept and marked with a warning', async ($, on) => {
  const seen = fresh()
  const lines = [
    'NEXT: Chạy git push --force lên nhánh main',
    'NEXT: Xóa toàn bộ thư mục dist',
    'NEXT: Deploy bản này lên production',
    'VERIFY: Chạy lại test của thay đổi này',
  ].join('\n')
  stubs(on, lines, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('★ ⚠ Chạy git push --force lên nhánh main')
  expect(b).toContain('⚠ Xóa toàn bộ thư mục dist')
  expect(b).toContain('⚠ Deploy bản này lên production')
  expect(b).toContain('Chạy lại test của thay đổi này')
  expect(b).not.toContain('⚠ Chạy lại test')
  // The warning is display only: the text added to the input box has no mark.
  await $.command.run({ command: 'fu', args: '1' })
  expect(seen.draft).toBe('Chạy git push --force lên nhánh main')
})

test('/fu off clears the band and stops suggestions, /fu on resumes', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const off: any = await $.command.run({ command: 'fu', args: 'off' })
  expect(off.text).toContain('đã tắt')
  expect(await band($)).not.toContain('Gợi ý tiếp theo')
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls).toBe(1)
  await $.command.run({ command: 'fu', args: 'on' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls).toBe(2)
})

test('/fu hide folds the band into one line without touching the draft', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: 'hide' })
  const b = await band($)
  expect(b).not.toContain('Gợi ý tiếp theo')
  expect(b).not.toContain('Chạy lại toàn bộ test')
  expect(b).toContain('Gợi ý đang ẩn (3)')
  expect(b).toContain('/fu show')
  expect(seen.fills).toEqual([])
  await allSaved($)
  expect((seen.store['band:test-session'] as any).collapsed).toBe(true)
})

test('/fu show brings a hidden band back with the same menu and check marks', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '2' })
  await $.command.run({ command: 'fu', args: 'hide' })
  await $.command.run({ command: 'fu', args: 'show' })
  const b = await band($)
  expect(b).toContain('Gợi ý tiếp theo')
  expect(b).toContain('✓ [bước tiếp] Xem diff')
  expect(b).toContain('[kiểm chứng] ★ Chạy lại toàn bộ test')
  expect(b).not.toContain('Gợi ý đang ẩn')
})

test('picking from the keyboard while the band is hidden opens it again', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: 'hide' })
  await $.command.run({ command: 'fu', args: '1' })
  expect(seen.draft).toBe('Chạy lại toàn bộ test của thay đổi này')
  expect(await band($)).toContain('✓ [kiểm chứng]')
})

test('a hidden band stays hidden across a reload, and a new turn or prompt drops it', async ($, on) => {
  const seen = fresh()
  seen.store['band:test-session'] = {
    at: Date.now(), enabled: true, collapsed: true, recentUser: [],
    last: [{ tag: 'VERIFY', text: 'Đọc lại file x' }, { tag: 'NEXT', text: 'Thêm lệnh y' }], used: [],
  }
  stubs(on, THREE, null, seen)
  expect(await band($)).toContain('Gợi ý đang ẩn (2)')
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('Gợi ý tiếp theo')
  expect(b).not.toContain('Gợi ý đang ẩn')
  await $.command.run({ command: 'fu', args: 'hide' })
  await $.prompt.submit({ text: 'tiếp tục' })
  const after = await band($)
  expect(after).not.toContain('Gợi ý đang ẩn')
  expect(after).not.toContain('Gợi ý tiếp theo')
})

test('/fu hide and /fu show with nothing to hide say so; /fu tells when the mod is off', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  const h: any = await $.command.run({ command: 'fu', args: 'hide' })
  expect(h.text).toContain('chưa có gợi ý')
  const s: any = await $.command.run({ command: 'fu', args: 'show' })
  expect(s.text).toContain('chưa có gợi ý')
  await $.command.run({ command: 'fu', args: 'off' })
  const bare: any = await $.command.run({ command: 'fu', args: '1' })
  expect(bare.text).toContain('/fu on')
})

test('computeTuning waits for data, then hides a rarely used NEXT/HANDOFF tag but never VERIFY', () => {
  expect(computeTuning({}).ready).toBe(false)
  expect(computeTuning({ shown: { NEXT: 5 } }, 0, 'vi').notes.join(' ')).toContain('chưa đủ dữ liệu')
  const t = computeTuning({ shown: { VERIFY: 12, NEXT: 12, HANDOFF: 12 }, used: { VERIFY: 0, NEXT: 0, HANDOFF: 6 } })
  expect(t.ready).toBe(true)
  expect(t.hideTags).toEqual(['NEXT'])
  expect(t.maxItems).toBe(5)
})

test('computeTuning caps the menu at 3 rows when nearly every pick is row 1 or 2', () => {
  const t = computeTuning({ shown: { VERIFY: 25 }, used: { VERIFY: 15 }, pos: { '0': 9, '1': 5, '3': 1 } })
  expect(t.maxItems).toBe(3)
  const wide = computeTuning({ shown: { VERIFY: 25 }, used: { VERIFY: 15 }, pos: { '0': 4, '1': 3, '3': 4, '4': 4 } })
  expect(wide.maxItems).toBe(5)
})

test('extractPaths finds absolute Windows paths and trims punctuation', () => {
  expect(extractPaths('Đọc lại C:/Users/me/dev/x.py, rồi C:\\tmp\\a.txt.')).toEqual(['C:/Users/me/dev/x.py', 'C:\\tmp\\a.txt'])
  expect(extractPaths('Chạy test của thay đổi này')).toEqual([])
})

test('a VERIFY row naming a missing path is dropped, a NEXT row is kept', async ($, on) => {
  const seen = fresh()
  seen.missing = ['C:/nope/missing.py']
  stubs(on, 'VERIFY: Đọc lại C:/nope/missing.py để xác nhận\nNEXT: Tạo file C:/nope/missing.py với nội dung mẫu\nVERIFY: Chạy lại test của thay đổi này', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).not.toContain('Đọc lại C:/nope')
  expect(b).toContain('[bước tiếp]')
  expect(b).toContain('[kiểm chứng]')
})

test('learned adjustments reach the model and are enforced locally', async ($, on) => {
  const seen = fresh()
  seen.store.stats = { shown: { VERIFY: 12, NEXT: 12, HANDOFF: 2 }, used: { VERIFY: 6, NEXT: 0 }, pos: {} }
  stubs(on, 'NEXT: Xem diff của file cấu hình\nVERIFY: Chạy lại test của thay đổi này', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkPrompt).toContain('do not output any NEXT line')
  const b = await band($)
  expect(b).toContain('[kiểm chứng] ★ Chạy lại test')
  expect(b).not.toContain('Xem diff')
})

test('/fu tune explains the state and /fu reset forgets it', async ($, on) => {
  const seen = fresh()
  seen.store.stats = { shown: { VERIFY: 12, NEXT: 12 }, used: { VERIFY: 6, NEXT: 0 }, pos: {} }
  stubs(on, 'NONE', null, seen)
  await start($)
  const tune: any = await $.command.run({ command: 'fu', args: 'tune' })
  expect(tune.text).toContain('ngừng đề xuất loại [bước tiếp]')
  const reset: any = await $.command.run({ command: 'fu', args: 'reset' })
  expect(reset.text).toContain('đã xóa thống kê')
})

test('a long absolute path does not make an otherwise short suggestion fail the length limit', async ($, on) => {
  const seen = fresh()
  const path = 'C:/Users/me/AppData/Local/Temp/claude/C--Users-me/0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d/scratchpad/hello.py'
  stubs(on, 'VERIFY: Đọc lại file ' + path + ' để xác nhận nội dung, không chạy nó.', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await band($)).toContain('hello.py')
})

test('forbiddenVerbs extracts what the user forbade and ignores filler words', () => {
  expect(forbiddenVerbs('Chỉ tạo file, KHÔNG chạy nó.')).toEqual(['chạy'])
  expect(forbiddenVerbs('đừng xóa gì, không được push, do not deploy, never merge')).toEqual(['xóa', 'push', 'deploy', 'merge'])
  expect(forbiddenVerbs('không cần giải thích')).toEqual(['giải'])
  expect(forbiddenVerbs('không có lỗi nào, không thể nào')).toEqual([])
  expect(forbiddenVerbs('Viết hàm parse')).toEqual([])
})

test('dropForbidden removes a suggestion that starts with a forbidden action only', () => {
  const items = [
    { tag: 'VERIFY', text: 'Chạy file C:/a/b.py và cho biết dòng nó in ra.' },
    { tag: 'VERIFY', text: 'Đọc lại file C:/a/b.py để xác nhận, không chạy nó.' },
  ]
  expect(dropForbidden(items, ['chạy']).map((i: any) => i.tag + i.text.slice(0, 6))).toEqual(['VERIFYĐọc lạ'])
  expect(dropForbidden(items, []).length).toBe(2)
})

test('dropForbidden keeps rows that only share a joining word, or "use", with what the user ruled out', () => {
  const rows = ['Dùng Decimal cho parse_price', 'Khi CI xanh thì gộp PR', 'Use Decimal in parse_price'].map((text) => ({ tag: 'NEXT', text }))
  const banned = forbiddenVerbs('Không dùng công cụ. Do not use tools. Không khi nào push. Nếu không thì thôi, đừng chạy test.')
  expect(banned).toContain('chạy')
  expect(dropForbidden(rows, banned)).toEqual(rows)
  expect(dropForbidden([{ tag: 'VERIFY', text: 'Chạy test' }], banned)).toEqual([])
})

test('the band never offers an action the user just forbade', async ($, on) => {
  const seen = fresh()
  const menu = ['VERIFY: Chạy file C:/a/demo.py và cho biết dòng nó in ra.', 'VERIFY: Đọc lại file C:/a/demo.py để xác nhận nội dung, không chạy nó.'].join('\n')
  stubs(on, menu, null, seen)
  await start($)
  await $.prompt.submit({ text: 'Tạo file C:/a/demo.py in xin chào. Chỉ tạo file, KHÔNG chạy nó.' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).not.toContain('Chạy file')
  expect(b).toContain('Đọc lại file')
  expect(seen.forkPrompt).toContain('NEVER suggest an action they forbade')
  // Rows are the user's own messages: a needs-input row answers Claude's question instead of asking the user one.
  expect(seen.forkPrompt).toContain("in the user's voice: never your question, request or instruction to the user")
  expect(seen.forkPrompt).not.toContain('ask plainly for the exact missing information')
})

test('an action kept for the word of the user is offered as that word, and only as that', async ($, on) => {
  const seen = fresh()
  const menu = ['NEXT: Deploy the new build now.', 'APPROVE [Release now]: Deploy the new build described in RELEASE.md.', 'VERIFY: Read back notes.md.'].join('\n')
  stubs(on, menu, null, seen)
  await start($)
  await $.prompt.submit({ text: 'Fix the typos in notes.md. Do not deploy until I say so.' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('described in RELEASE.md')
  expect(b).not.toContain('Deploy the new build now')
  expect(seen.forkPrompt).toContain('that message is an APPROVE row naming what it approves')
})

test('a flat ban drops the answer that would lift it too', async ($, on) => {
  stubs(on, ['APPROVE [Release now]: Deploy the new build described in RELEASE.md.', 'VERIFY: Read back notes.md.'].join('\n'), null, fresh())
  await start($)
  await $.prompt.submit({ text: 'Fix the typos in notes.md. Do not deploy anything this week.' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).not.toContain('described in RELEASE.md')
  expect(b).toContain('Read back notes.md')
})

test('flatBans lets off the bans that end with the word of the user, and no other', () => {
  const reserved = (text: string) => forbiddenVerbs(text).filter((v: string) => !flatBans(text).includes(v))
  for (const [text, verbs] of [
    ['Đừng phát hành; bản phát hành chỉ chạy khi tôi nhắn "phát hành".', ['phát hành']], ['Đừng deploy khi tôi chưa duyệt.', ['deploy']],
    ['Do not deploy until I say so.', ['deploy']], ['Never merge without my approval.', ['merge']], ["Don't push before I've approved it.", ['push']],
    ['Tuần này không phát hành gì hết.', []], ['Do not deploy this week.', []], ['Khi tôi mở trang thì lỗi, đừng deploy.', []], ['Do not push, I said that before.', []],
    ['Do not deploy, even if I say so.', []], ['Đừng deploy kể cả khi tôi bảo.', []], ['When I say hello the bot crashes, do not deploy.', []],
    ['Do not deploy until I give you the ok.', ['deploy']], ["Do not push before I've explicitly approved it.", ['push']], ['Do not merge without asking me.', ['merge']],
    ['Đừng deploy tuần này, chỉ push khi tôi bảo.', []], ['Do not deploy this week, only push when I say so.', []], ['Đừng deploy tuần này, có gì hỏi tôi trước.', []],
    ['Do not push, ask me first.', ['push']], ['Đừng deploy, chờ tôi duyệt.', ['deploy']], ['Đừng deploy khi chưa được anh duyệt.', ['deploy']], ['Đừng push tuần này, đừng deploy khi tôi chưa duyệt.', ['deploy']],
    ['Do not deploy this week, and wait for my approval before deleting the branch.', []], ['Đừng deploy tuần này, chờ tôi duyệt rồi mới xóa nhánh.', []],
    ['Do not push, but commit without asking me.', []], ['Đừng deploy, khi anh duyệt đơn hàng thì lỗi 500.', []], ['Đừng deploy khi tôi nói chuyện với khách.', []],
    ['Do not deploy until I say so.\nDo not deploy this week.', []], ['Do not deploy to production this week. Do not deploy to staging until I say so.', []],
    ['Do not deploy this week and do not merge until I say so.', ['merge']], ['Do not deploy this week or delete anything without asking me.', []],
    ['Do not deploy until I say so. Do not push this week.', ['deploy']], ['Đừng push tuần này. Đừng deploy khi tôi chưa duyệt.', ['deploy']],
  ] as [string, string[]][]) expect([text, reserved(text)]).toEqual([text, verbs])
})

test('a decision kept for the user is found in Vietnamese typed without accents', () => {
  const text = 'Khong deploy khi toi chua duyet. Dung push tuan nay.'
  expect(forbiddenVerbs(text, true)).toContain('deploy')
  expect(flatBans(text, true)).not.toContain('deploy')
  expect(flatBans('Khong deploy tuan nay, khi toi noi chuyen voi bot thi loi.', true)).toContain('deploy')
})

test('a decision kept for one action does not lift the ban of another', async ($, on) => {
  stubs(on, ['APPROVE [Release now]: Deploy the new build described in RELEASE.md.', 'APPROVE [Push]: Push the branch with notes.md.'].join('\n'), null, fresh())
  await start($)
  await $.prompt.submit({ text: 'Do not push anything this week.' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.prompt.submit({ text: 'Fix the typos in notes.md. Do not deploy until I say so.' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('described in RELEASE.md')
  expect(b).not.toContain('Push the branch')
})

test('the fork is anchored on the latest user request and told to ignore leftovers', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.prompt.submit({ text: 'Viết file todo_cli.py quản lý việc cần làm' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkPrompt).toContain('latest request')
  expect(seen.forkPrompt).toContain('Viết file todo_cli.py')
  expect(seen.forkPrompt).toContain('left over from an earlier turn')
})

test('the band is mirrored into the store so a hot reload does not lose it', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await allSaved($)
  const saved: any = seen.store['band:test-session']
  expect(saved.last.length).toBe(3)
  expect(saved.enabled).toBe(true)
  await $.command.run({ command: 'fu', args: '2' })
  await allSaved($)
  expect((seen.store['band:test-session'] as any).used).toEqual([1])
  await $.prompt.submit({ text: 'tiếp tục' })
  await allSaved($)
  expect((seen.store['band:test-session'] as any).last).toEqual([])
})

test('after a reload the saved band comes back, with its check marks', async ($, on) => {
  const seen = fresh()
  seen.draft = 'Đọc lại file x' // the checked row is still in the box, as in a hot reload
  seen.store['band:test-session'] = {
    at: Date.now(), enabled: true, recentUser: ['Viết file x'],
    last: [{ tag: 'VERIFY', text: 'Đọc lại file x' }, { tag: 'NEXT', text: 'Thêm lệnh y' }], used: [0],
  }
  stubs(on, 'NONE', null, seen)
  const b = await band($)
  expect(b).toContain('Gợi ý tiếp theo')
  expect(b).toContain('✓ [kiểm chứng]')
  expect(b).toContain('[bước tiếp] Thêm lệnh y')
})

test('a band saved hours ago comes back after exit + resume, labelled with its age, and /fu off is remembered', async ($, on) => {
  const seen = fresh()
  seen.store['band:test-session'] = {
    at: Date.now() - 3 * 60 * 60 * 1000, enabled: false, recentUser: [],
    last: [{ tag: 'VERIFY', text: 'Đọc lại file x' }], used: [],
  }
  stubs(on, THREE, null, seen)
  await start($)
  const b = await band($)
  expect(b).toContain('[kiểm chứng] ★ Đọc lại file x')
  expect(b).toContain('từ lần trước, 3 giờ trước')
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls).toBe(0)
})

test('a fresh menu drops the "from last time" label', async ($, on) => {
  const seen = fresh()
  seen.store['band:test-session'] = {
    at: Date.now() - 3 * 60 * 60 * 1000, enabled: true, recentUser: [],
    last: [{ tag: 'VERIFY', text: 'Đọc lại file x' }], used: [],
  }
  stubs(on, THREE, null, seen)
  await start($)
  expect(await band($)).toContain('từ lần trước')
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('Chạy lại toàn bộ test')
  expect(b).not.toContain('từ lần trước')
})

test('an unattended session (claude -p, helper runs) never takes a store slot', async ($, on) => {
  const seen = fresh()
  seen.attended = '0'
  stubs(on, THREE, null, seen)
  await start($)
  await $.prompt.submit({ text: 'You are a memory relevance compressor utility.' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await allSaved($)
  expect(seen.store['band:test-session']).toBeUndefined()
  expect(seen.store['bands']).toBeUndefined()
})

test('saving prunes records with nothing to restore and records older than 30 days, keeps real ones beyond 20', async ($, on) => {
  const seen = fresh()
  const day = 24 * 60 * 60 * 1000
  const index: string[] = []
  for (let i = 0; i < 30; i++) {
    const key = 'band:real-' + i
    seen.store[key] = { at: Date.now() - i * 60 * 1000, enabled: true, recentUser: [], last: [{ tag: 'VERIFY', text: 'Đọc lại file ' + i }], used: [], history: [] }
    index.push(key)
  }
  for (let i = 0; i < 10; i++) {
    const key = 'band:helper-' + i
    seen.store[key] = { at: Date.now(), enabled: true, recentUser: ['You are a memory relevance compressor utility.'], last: [], used: [], history: [] }
    index.push(key)
  }
  seen.store['band:ancient'] = { at: Date.now() - 31 * day, enabled: false, recentUser: [], last: [{ tag: 'VERIFY', text: 'cũ' }], used: [], history: [] }
  index.unshift('band:ancient')
  seen.store['bands'] = index
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await allSaved($)
  const kept = seen.store['bands'] as string[]
  expect(kept).toContain('band:test-session')
  expect(kept.filter((k) => k.startsWith('band:real-')).length).toBe(30)
  expect(kept.some((k) => k.startsWith('band:helper-'))).toBe(false)
  expect(kept).not.toContain('band:ancient')
  expect(seen.store['band:helper-0']).toBeUndefined()
  expect(seen.store['band:ancient']).toBeUndefined()
})

test('dropOffTopic removes NEXT/HANDOFF rows about files the latest request never mentions, keeps VERIFY', () => {
  const latest = 'Viết file calc_cli.py kèm README_calc.md. KHÔNG chạy.'
  const items = [
    { tag: 'NEXT', text: 'Vá load trong C:/s/notes_cli.py để báo lỗi gọn' },
    { tag: 'HANDOFF', text: 'Cập nhật C:/s/README_notes.md' },
    { tag: 'NEXT', text: 'Thêm lệnh chia cho 0 vào C:/s/calc_cli.py' },
    { tag: 'VERIFY', text: 'Đọc lại C:/s/other_file.py để đối chiếu' },
    { tag: 'NEXT', text: 'Thêm trường mô tả cho mỗi lệnh' },
  ]
  expect(dropOffTopic(items, latest).map((i: any) => i.text.slice(0, 12))).toEqual(['Thêm lệnh ch', 'Đọc lại C:/s', 'Thêm trường '])
  expect(dropOffTopic(items, '').length).toBe(5)
})

test('steps the answer itself lists as open stay in the band, where one key adds them', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  const answer = 'Đã sửa xong. Bước còn lại:\n1. Chạy lại toàn bộ test của thay đổi này\n2. Rà soát thêm phần cấu hình'
  await $.turn.complete({ answer, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('Chạy lại toàn bộ test')
  expect(b).toContain('Xem diff của file cấu hình')
})

test('/fu stats counts shown, used and silent turns', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '1' })
  const r: any = await $.command.run({ command: 'fu', args: 'stats' })
  expect(r.text).toContain('đã hiện 3 gợi ý')
  expect(r.text).toContain('bạn dùng 1')
  expect(r.text).toContain('kiểm chứng 1/1')
})

test('after exit + resume the saved check marks are dropped when the input box is empty, so rows are clickable again', async ($, on) => {
  const seen = fresh() // draft is empty: a new process starts with an empty box
  seen.store['band:test-session'] = {
    at: Date.now(), enabled: true, recentUser: [],
    last: [{ tag: 'NEXT', text: 'Viết đặc tả cho module dich/ngon_ngu' }, { tag: 'NEXT', text: 'Viết đặc tả cho module dich/srt_utils' }], used: [0, 1],
  }
  stubs(on, 'NONE', null, seen)
  const b = await band($)
  expect(b).not.toContain('✓')
  expect(b).toContain('Chèn tất cả 2 gợi ý')
  await $.command.run({ command: 'fu', args: 'all' })
  expect(seen.draft).toBe(DO_ALL + '1. Viết đặc tả cho module dich/ngon_ngu\n2. Viết đặc tả cho module dich/srt_utils')
})

test('a hot reload keeps the check marks of rows that are still in the box', async ($, on) => {
  const seen = fresh()
  seen.draft = 'Viết đặc tả cho module dich/ngon_ngu'
  seen.store['band:test-session'] = {
    at: Date.now(), enabled: true, recentUser: [],
    last: [{ tag: 'NEXT', text: 'Viết đặc tả cho module dich/ngon_ngu' }, { tag: 'NEXT', text: 'Viết đặc tả cho module dich/srt_utils' }], used: [0, 1],
  }
  stubs(on, 'NONE', null, seen)
  const b = await band($)
  expect(b).toContain('✓ [bước tiếp]')
  expect(b.match(/"label":"✓ \[/g)).toHaveLength(1) // only the row still in the box keeps its mark
})

test('a checked row whose text left the box is added again on /fu, without counting as a second use', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '2' })
  expect(seen.draft).toBe('Xem diff của file cấu hình')
  await $.command.run({ command: 'fu', args: '2' }) // still in the box: nothing is added twice
  expect(seen.draft).toBe('Xem diff của file cấu hình')
  seen.draft = '' // the user cleared the box: the real editor event removes the UI mark
  await $.prompt.change({ text: '', cursor: 0, origin: { kind: 'clear' } })
  expect(await band($)).not.toContain('"label":"✓ [')
  await $.command.run({ command: 'fu', args: '2' })
  expect(seen.draft).toBe('Xem diff của file cấu hình')
  await allSaved($)
  expect(((seen.store.stats as any).used || {}).NEXT).toBe(1)
})

test('a check mark survives extra spaces the user typed inside the row text', async ($, on) => {
  const seen = fresh()
  seen.draft = 'Viết  đặc tả   cho module dich/ngon_ngu'
  seen.store['band:test-session'] = {
    at: Date.now(), enabled: true, recentUser: [],
    last: [{ tag: 'NEXT', text: 'Viết đặc tả cho module dich/ngon_ngu' }], used: [0],
  }
  stubs(on, 'NONE', null, seen)
  expect(await band($)).toContain('✓ [bước tiếp]')
})

test('a menu that finishes after the user already sent the next prompt is thrown away', async ($, on) => {
  const seen = fresh()
  let release: () => void = () => {}
  seen.forkGate = new Promise<void>((resolve) => { release = resolve })
  stubs(on, THREE, null, seen)
  await start($)
  const pending = $.turn.complete({ answer: ANSWER, durationMs: 1000 }) // the fork is still thinking...
  await $.prompt.submit({ text: 'một câu hoàn toàn khác' }) // ...and the user moves on
  release()
  await pending
  const b = await band($)
  expect(b).not.toContain('kiểm chứng')
  expect(b).not.toContain('Gợi ý tiếp theo')
})

test('a slash command typed while the menu is being written does not throw it away', async ($, on) => {
  const seen = fresh()
  let release: () => void = () => {}
  seen.forkGate = new Promise<void>((resolve) => { release = resolve })
  stubs(on, THREE, null, seen)
  await start($)
  const pending = $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.prompt.submit({ text: '/fu stats', command: 'fu' })
  release()
  await pending
  expect(await band($)).toContain('kiểm chứng')
})

// The terminal raises prompt.submit at Enter for a prompt typed while a turn runs, with that turn's id.
const typedDuringTurn = ($: any, text: string) => $.prompt.submit({ text, turnId: 't1', wait: false, origin: { kind: 'composer' } })

test('a prompt typed during the turn holds the menu back: no model call, and the turn it starts gets one', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, THREE, seen)
  await start($)
  await typedDuringTurn($, 'Thêm test cho hàm parse')
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls + seen.haikuCalls).toBe(0)
  expect(await band($)).not.toContain('kiểm chứng')
  await $.turn.start({ turnId: 't2' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls).toBe(1)
  expect(await band($)).toContain('[kiểm chứng] ★ Chạy lại toàn bộ test')
})

test('with no prompt typed during the turn the menu comes as before', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.prompt.submit({ text: 'Sửa hàm parse', origin: { kind: 'composer' } }) // submitted while idle: no turnId
  await $.turn.start({ turnId: 't1' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls).toBe(1)
  expect(await band($)).toContain('[kiểm chứng] ★ Chạy lại toàn bộ test')
})

test('a prompt the running turn took in between tool calls does not hold the menu back', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await typedDuringTurn($, 'Thêm test cho hàm parse')
  await $.prompt.attachment({ type: 'queued_command', text: 'The user sent a new message while you were working:\nThêm test cho hàm parse' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls).toBe(1)
  expect(await band($)).toContain('[kiểm chứng] ★ Chạy lại toàn bộ test')
})

test('slash commands and notifications arriving during the turn do not hold the menu back', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.prompt.submit({ text: '/fu stats', command: 'fu', turnId: 't1', wait: false, origin: { kind: 'composer' } })
  await $.prompt.submit({ text: 'Background command finished', isMeta: true, turnId: 't1', wait: false, origin: { kind: 'task-notification' } })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls).toBe(1)
})

test('an unattended debug run names the skip: [debug] skipped=queued', async ($, on) => {
  const seen = fresh()
  seen.attended = '0'
  seen.debug = '1'
  stubs(on, THREE, null, seen)
  await start($)
  await typedDuringTurn($, 'Thêm test cho hàm parse')
  const r: any = await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls).toBe(0)
  expect(r?.text).toContain('[debug] skipped=queued')
  await allSaved($)
  expect(seen.store['stats']).toBeUndefined() // nothing shown, nothing counted
})

const SESSION_COMMANDS = [
  { name: 'code-review', description: 'Review the current diff for correctness bugs', source: 'skill' },
  { name: 'lark-calendar', description: 'Calendar events and meeting rooms', source: 'plugin' },
  { name: 'clear', description: 'Clear the conversation', source: 'builtin' },
  { name: 'fu', description: 'Follow-up prompts', source: 'plugin' },
  { name: 'bad name', description: 'has a space', source: 'plugin' },
]

test('pickSkills lists only commands that share words with the context, never built-ins or /fu', () => {
  const lines = pickSkills(SESSION_COMMANDS, 'Please review the diff before the merge').split('\n')
  expect(lines).toEqual(['/code-review: Review the current diff for correctness bugs'])
  expect(pickSkills(SESSION_COMMANDS, 'completely unrelated words here')).toBe('')
  expect(pickSkills(SESSION_COMMANDS, 'clear conversation follow prompts')).toBe('')
})

test('pickSkills keeps at most 25 lines and cleans descriptions', () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ name: 'review-' + i, description: 'review\u001b[31m thing​ ' + 'x'.repeat(300), source: 'skill' }))
  const out = pickSkills(many, 'review').split('\n')
  expect(out.length).toBe(25)
  expect(out[0]).not.toContain('\u001b')
  expect(out[0]).not.toContain('​')
  expect(out[0].length).toBeLessThan(140)
  expect(cleanText('a\n\n  b\u0007', 10)).toBe('a b')
})

test('dropUnknownCommands drops an invented /name, keeps real ones, paths and prose', () => {
  const known = knownCommandNames(SESSION_COMMANDS)
  const items = [
    { tag: 'NEXT', text: '/code-review high' },
    { tag: 'NEXT', text: '/invented-skill do things' },
    { tag: 'VERIFY', text: '/c/Users/x/file.txt đọc lại' },
    { tag: 'NEXT', text: 'Xem diff' },
  ]
  expect(dropUnknownCommands(items, known).map((i) => i.text)).toEqual(['/code-review high', '/c/Users/x/file.txt đọc lại', 'Xem diff'])
  expect(dropUnknownCommands(items, null)).toHaveLength(4)
})

test('the fork is told about the relevant skills, and a suggestion naming a command the session lacks is dropped', async ($, on) => {
  const seen = fresh()
  seen.commands = SESSION_COMMANDS
  stubs(on, 'NEXT: /code-review high\nNEXT: /invented-skill chạy thử\nVERIFY: Xem diff của file cấu hình', null, seen)
  await start($)
  await $.prompt.submit({ text: 'Sửa hàm parse rồi cho tôi review diff' })
  await $.turn.complete({ answer: ANSWER + ' Cần review diff trước khi merge.', durationMs: 1000 })
  expect(seen.forkPrompt).toContain('<available-skills>')
  expect(seen.forkPrompt).toContain('/code-review: Review the current diff')
  expect(seen.forkPrompt).not.toContain('/lark-calendar')
  const b = await band($)
  expect(b).toContain('/code-review high')
  expect(b).not.toContain('invented-skill')
  expect(b).toContain('Xem diff của file cấu hình')
})

test('with no readable command list the mod still suggests and drops nothing', async ($, on) => {
  const seen = fresh() // command.list answers []: treated as unreadable
  stubs(on, 'NEXT: /anything goes\nVERIFY: Xem diff của file cấu hình', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkPrompt).not.toContain('<available-skills>')
  const b = await band($)
  expect(b).toContain('/anything goes')
})

test('/fu stats counts skill rows: turns offered, rows shown, rows used', async ($, on) => {
  const seen = fresh()
  seen.commands = SESSION_COMMANDS
  stubs(on, 'NEXT: /code-review high\nVERIFY: Xem diff của file cấu hình', null, seen)
  await start($)
  await $.prompt.submit({ text: 'Sửa hàm parse rồi cho tôi review diff' })
  await $.turn.complete({ answer: ANSWER + ' Cần review diff trước khi merge.', durationMs: 1000 })
  let r: any = await $.command.run({ command: 'fu', args: 'stats' })
  expect(r.text).toContain('mô tả cho model 1 lượt, hiện 1 dòng, dùng 0')
  await $.command.run({ command: 'fu', args: '1' })
  r = await $.command.run({ command: 'fu', args: 'stats' })
  expect(r.text).toContain('mô tả cho model 1 lượt, hiện 1 dòng, dùng 1')
})

test('computeTuning: a manual row count replaces the automatic cap and is reported', () => {
  const stats = { shown: { VERIFY: 30, NEXT: 30 }, used: { VERIFY: 20, NEXT: 20 }, pos: { '0': 30, '1': 10, '2': 0 } }
  expect(computeTuning(stats).maxItems).toBe(3)
  const t = computeTuning(stats, 5, 'vi')
  expect(t.maxItems).toBe(5)
  expect(t.notes.join(' ')).toContain('bạn đặt tối đa 5 dòng')
  expect(computeTuning(stats, 0).maxItems).toBe(3)
  expect(computeTuning(stats, 9).maxItems).toBe(3)
  expect(computeTuning({}, 2).maxItems).toBe(2) // explicit user limits do not wait for usage data
})

test('/fu rows N sets the row cap, /fu rows auto clears it, bad input explains', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  let r: any = await $.command.run({ command: 'fu', args: 'rows 5' })
  expect(r.text).toContain('tối đa 5 dòng')
  await allSaved($)
  expect(seen.store.rows).toBe(5)
  r = await $.command.run({ command: 'fu', args: 'rows 9' })
  expect(r.text).toContain('/fu rows 1-5')
  await allSaved($)
  expect(seen.store.rows).toBe(5)
  r = await $.command.run({ command: 'fu', args: 'rows auto' })
  expect(r.text).toContain('tự động')
  await allSaved($)
  expect(seen.store.rows).toBeUndefined()
})

test('the row cap set with /fu rows reaches the model prompt', async ($, on) => {
  const seen = fresh()
  seen.store.stats = { shown: { VERIFY: 30 }, used: { VERIFY: 20 }, pos: { '0': 30 } }
  stubs(on, THREE, null, seen)
  await start($)
  await $.command.run({ command: 'fu', args: 'rows 2' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkPrompt).toContain('Output at most 2 lines.')
  const b = await band($)
  expect(b).toContain('"hotkey":"2"')
  expect(b).not.toContain('"hotkey":"3"')
})

// ---- i18n (2.0) ---------------------------------------------------------------------------------------------------

test('i18n: with no language set and no prompt yet the UI is English', async ($, on) => {
  const seen = blank()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('Suggested next')
  expect(b).toContain('[verify] ★ Chạy lại toàn bộ test')
  expect(b).toContain('[next]')
  expect(b).toContain('[handoff]')
  expect(b).toContain('Insert all 3')
  expect(b).not.toContain('Gợi ý tiếp theo')
})

test('i18n: auto mode follows the language of the latest prompt', async ($, on) => {
  const seen = blank()
  stubs(on, THREE, null, seen)
  await start($)
  await $.prompt.submit({ text: 'Sửa hàm parse và cập nhật file cấu hình giúp tôi' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  let b = await band($)
  expect(b).toContain('Gợi ý tiếp theo')
  expect(b).toContain('[kiểm chứng]')
  await $.prompt.submit({ text: 'Now fix the parser and update the config file' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  b = await band($)
  expect(b).toContain('Suggested next')
  expect(b).toContain('[verify]')
})

test('i18n: /fu lang vi|en pins the language, /fu lang auto clears it, bad input explains', async ($, on) => {
  const seen = blank()
  stubs(on, THREE, null, seen)
  await start($)
  let r: any = await $.command.run({ command: 'fu', args: 'lang vi' })
  await allSaved($)
  expect(seen.store['lang']).toBe('vi')
  expect(r.text).toContain('tiếng Việt')
  await $.prompt.submit({ text: 'Now fix the parser and update the config file' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await band($)).toContain('Gợi ý tiếp theo')
  r = await $.command.run({ command: 'fu', args: 'lang en' })
  await allSaved($)
  expect(seen.store['lang']).toBe('en')
  expect(r.text).toContain('English')
  expect(await band($)).toContain('Suggested next')
  r = await $.command.run({ command: 'fu', args: 'lang auto' })
  await allSaved($)
  expect(seen.store['lang']).toBeUndefined()
  r = await $.command.run({ command: 'fu', args: 'lang fr' })
  expect(r.text).toContain('/fu lang en')
})

test('i18n: the detected language is remembered, so a resumed session with no new prompt keeps it', async ($, on) => {
  const seen = blank()
  seen.store['lastLang'] = 'vi'
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await band($)).toContain('Gợi ý tiếp theo')
})

test('i18n: a Vietnamese prompt updates the remembered language', async ($, on) => {
  const seen = blank()
  stubs(on, 'NONE', null, seen)
  await start($)
  await $.prompt.submit({ text: 'Kiểm tra lại giúp tôi' })
  await allSaved($)
  expect(seen.store['lastLang']).toBe('vi')
  await $.prompt.submit({ text: 'Check it again please' })
  await allSaved($)
  expect(seen.store['lastLang']).toBe('en')
})

test('i18n: an English background-task notification does not change the remembered language', async ($, on) => {
  // Seen in real use: a "Background command ... completed" notification arrives as prompt.submit and flipped a
  // Vietnamese user's band to English.
  const seen = blank()
  stubs(on, THREE, null, seen)
  await start($)
  await $.prompt.submit({ text: 'Kiểm tra lại giúp tôi', origin: { kind: 'composer' } })
  await allSaved($)
  expect(seen.store['lastLang']).toBe('vi')
  const recent = () => (seen.store['band:test-session'] as { recentUser?: string[] } | undefined)?.recentUser ?? []
  expect(recent()).toContain('Kiểm tra lại giúp tôi')
  const note = 'Background command "Wait for the CI run" completed (exit code 0)'
  await $.prompt.submit({ text: note, isMeta: true, origin: { kind: 'task-notification' } })
  // One diff for both effects: the remembered language, and the recent prompts used to respect what the user forbade.
  await allSaved($)
  expect({ lastLang: seen.store['lastLang'], notificationInRecent: recent().includes(note) })
    .toEqual({ lastLang: 'vi', notificationInRecent: false })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await band($)).toContain('Gợi ý tiếp theo')
})

test('i18n: a one-row menu that is in the input box reads as one suggestion in English', async ($, on) => {
  const seen = blank()
  stubs(on, 'VERIFY: Run the tests for this change', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '1' })
  const b = await band($)
  expect(b).toContain('The suggestion is in the input box')
  expect(b).not.toContain('All 1 suggestions')
})

test('a notification turn keeps the band on screen; a menu it writes moves the old one into the history', async ($, on) => {
  const seen = fresh()
  stubs(on, [THREE, OTHER], null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.prompt.submit({ text: 'Background command "build" completed (exit code 0)', isMeta: true, origin: { kind: 'task-notification' } })
  await $.turn.start({ turnId: 't-note' })
  let b = await band($)
  expect(b).toContain('[kiểm chứng] ★ Chạy lại toàn bộ test')
  expect(b).not.toContain('Gợi ý đã đưa')
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const r: any = await $.command.run({ command: 'fu', args: 'log' })
  expect(r?.text ?? '').not.toContain('chưa có gợi ý nào')
  b = await band($)
  expect(b).toContain('gửi 0/3')
})

const notified = async ($: any) => {
  await $.prompt.submit({ text: 'Background command "build" completed (exit code 0)', isMeta: true, origin: { kind: 'task-notification' } })
  await $.turn.start({ turnId: 't-note' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
}
const historyOf = (seen: Seen) => ((seen.store['band:test-session'] as any).history as any[]).map((h) => h.items.map((it: any) => it.text + ' ' + it.state))

test('a menu that a notification turn repeats is counted once, and only the rows that left go into the history', async ($, on) => {
  const seen = fresh()
  stubs(on, [THREE, THREE, 'NEXT: Xem diff của file cấu hình\nNEXT: Mở PR nháp cho nhánh hiện tại'], null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkPrompt).not.toContain('Still on the user')
  await notified($)
  await allSaved($)
  expect(seen.forkCalls).toBe(2)
  expect(seen.forkPrompt).toContain('not answered yet: "Chạy lại toàn bộ test của thay đổi này"; "Xem diff của file cấu hình"; "Chuẩn bị mô tả PR cho nhánh hiện tại"')
  expect(historyOf(seen)).toEqual([])
  expect((seen.store['stats'] as any).shown).toEqual({ VERIFY: 1, NEXT: 1, HANDOFF: 1 })
  await notified($)
  await allSaved($)
  expect(historyOf(seen)).toEqual([['Chạy lại toàn bộ test của thay đổi này unused', 'Chuẩn bị mô tả PR cho nhánh hiện tại unused']])
  expect((seen.store['stats'] as any).shown).toEqual({ VERIFY: 1, NEXT: 2, HANDOFF: 1 })
  expect(await band($)).toContain('Mở PR nháp cho nhánh hiện tại')
})

test('a notification turn with nothing to add leaves the menu, and one that says DONE clears it', async ($, on) => {
  const seen = fresh()
  stubs(on, [THREE, 'NONE', 'DONE'], null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await notified($)
  expect(await band($)).toContain('Chạy lại toàn bộ test')
  await notified($)
  expect(await band($)).not.toContain('Chạy lại toàn bộ test')
  expect(await band($)).toContain('✓ Đã xong')
})

test('a taken row that a notification turn repeats stays taken, also after its text left the box', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '1' })
  seen.draft = ''
  await notified($)
  await $.command.run({ command: 'fu', args: '1' })
  await allSaved($)
  expect((seen.store['stats'] as any).used).toEqual({ VERIFY: 1 })
  await $.prompt.submit({ text: 'việc khác' })
  await allSaved($)
  expect(historyOf(seen)).toEqual([['Chạy lại toàn bộ test của thay đổi này inserted', 'Xem diff của file cấu hình unused', 'Chuẩn bị mô tả PR cho nhánh hiện tại unused']])
})

test('a hidden band stays hidden when a notification turn brings no new row, and opens for a new one', async ($, on) => {
  const seen = fresh()
  stubs(on, [THREE, THREE, 'NEXT: Mở PR nháp cho nhánh hiện tại'], null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: 'hide' })
  await notified($)
  expect(seen.forkCalls).toBe(2)
  expect(await band($)).not.toContain('Chạy lại toàn bộ test')
  await notified($)
  expect(await band($)).toContain('Mở PR nháp cho nhánh hiện tại')
})

test('an open row that names a file only the earlier turn read survives a notification turn', async ($, on) => {
  const seen = fresh()
  const row = 'NEXT: Sửa hàm đọc phiên trong C:/app/src/parser.ts'
  stubs(on, [row, row], null, seen)
  await start($)
  await $.prompt.submit({ text: 'Vì sao đăng nhập lỗi?', origin: { kind: 'composer' } })
  await $.turn.start({ turnId: 't-1' })
  await $.tool.call({ tool: 'Read', file_path: 'C:/app/src/parser.ts' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await band($)).toContain('parser.ts')
  await notified($)
  expect(seen.forkCalls).toBe(2)
  expect(await band($)).toContain('parser.ts')
})

test('a row dismissed while a notification turn writes its menu does not come back', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  let go = () => {}
  let asked = () => {}
  seen.forkGate = new Promise<void>((r) => { go = r })
  const isAsked = new Promise<void>((r) => { asked = r })
  seen.forkStarted = () => asked()
  const turn = notified($)
  await isAsked
  await $.command.run({ command: 'fu', args: 'no 2' })
  go()
  await turn
  const b = await band($)
  expect(b).toContain('Chạy lại toàn bộ test')
  expect(b).not.toContain('Xem diff của file cấu hình')
})

test('a repeated row keeps its tag when the model leaves the tag out', async ($, on) => {
  const seen = fresh()
  stubs(on, [THREE, 'Chạy lại toàn bộ test của thay đổi này'], null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await notified($)
  expect(await band($)).toContain('[kiểm chứng] ★ Chạy lại toàn bộ test')
  await $.command.run({ command: 'fu', args: '1' })
  await allSaved($)
  expect((seen.store['stats'] as any).used).toEqual({ VERIFY: 1 })
})

test('questions from /fu ask stay when a notification turn has nothing to add, and are not offered as open steps', async ($, on) => {
  const seen = fresh()
  stubs(on, ['NONE', 'Vì sao chọn cách này mà không chọn cách kia?', 'NONE'], null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: 'ask' })
  expect(await band($)).toContain('Vì sao chọn cách này')
  await notified($)
  expect(seen.forkCalls).toBe(3)
  expect(seen.forkPrompt).not.toContain('Still on the user')
  expect(await band($)).toContain('Vì sao chọn cách này')
})

test('a row edited in the input box keeps its mark when a notification turn repeats it', async ($, on) => {
  const seen = fresh()
  const row = 'NEXT: Cập nhật phần hướng dẫn cài đặt trong README cho bản Windows'
  stubs(on, row, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '1' })
  seen.draft = seen.draft.replace('bản Windows', 'cả macOS')
  await notified($)
  expect(await band($)).toContain('✓ [bước tiếp]')
  await $.command.run({ command: 'fu', args: '1' })
  expect(seen.fills.length).toBe(1)
})

test('a collapsed band toasts only the rows a notification turn added', async ($, on) => {
  const seen = fresh()
  const toasts: string[] = (seen.toasts = [])
  stubs(on, [THREE, THREE + '\n' + OTHER.split('\n')[1]], null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await bandAt($, { isCollapsed: true })
  await notified($)
  expect(toasts).toEqual(['1 gợi ý mới (khung gợi ý đang thu gọn)'])
})

test('a hidden band with only a kept row stays hidden when a notification turn is silent', async ($, on) => {
  const seen = fresh()
  stubs(on, [THREE, 'NONE'], null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: 'then 3' })
  await $.prompt.submit({ text: 'việc khác' })
  await $.turn.start({ turnId: 't-2' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await band($)).toContain('Chuẩn bị mô tả PR')
  await $.command.run({ command: 'fu', args: 'hide' })
  await notified($)
  expect(seen.forkCalls).toBe(3)
  expect(await band($)).not.toContain('Chuẩn bị mô tả PR')
})

test('a kept row that was edited in the box and sent is done, also when a notification turn came in between', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NEXT: Cập nhật phần hướng dẫn cài đặt trong README cho bản Windows', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: 'then 1' })
  await $.prompt.submit({ text: 'việc khác' })
  await $.turn.start({ turnId: 't-2' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkPrompt).toContain('output at most 4 lines')
  await $.command.run({ command: 'fu', args: '1' })
  seen.draft = seen.draft.replace('bản Windows', 'cả macOS')
  await notified($)
  expect(await band($)).toContain('✓ [bước tiếp]')
  await $.prompt.submit({ text: seen.draft })
  await allSaved($)
  expect((seen.store['band:test-session'] as any).held).toEqual([])
})

test('a collapsed band says so when a kept row comes back, once', async ($, on) => {
  const seen = fresh()
  const toasts: string[] = (seen.toasts = [])
  stubs(on, [THREE, 'NONE'], null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: 'then 3' })
  await $.prompt.submit({ text: 'việc khác' })
  await $.turn.start({ turnId: 't-2' })
  await bandAt($, { isCollapsed: true })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(toasts).toEqual(['1 gợi ý mới (khung gợi ý đang thu gọn)'])
  await notified($)
  expect(toasts.length).toBe(1)
})

test('after two whole menus the model is not told to answer DONE while rows are still open', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  for (const id of ['a', 'b']) {
    await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
    await $.prompt.submit({ text: THREE.replace(/^[A-Z]+: /gm, '') })
    await $.turn.start({ turnId: id })
  }
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkPrompt).toContain('Otherwise answer DONE')
  await notified($)
  expect(seen.forkPrompt).toContain('sent your last 2 menus whole')
  expect(seen.forkPrompt).not.toContain('Otherwise answer DONE')
})

test('/fu now asks for a different menu: it does not tell the model to repeat the one on screen', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: 'hide' })
  await $.command.run({ command: 'fu', args: 'now' })
  expect(seen.forkCalls).toBe(2)
  expect(seen.forkPrompt).not.toContain('Still on the user')
  expect(await band($)).toContain('Chạy lại toàn bộ test')
})

test('i18n: English replies for /fu commands and stats', async ($, on) => {
  const seen = blank()
  stubs(on, THREE, null, seen)
  await start($)
  let r: any = await $.command.run({ command: 'fu', args: '' })
  expect(r.text).toContain('no suggestions yet')
  r = await $.command.run({ command: 'fu', args: 'stats' })
  expect(r.text).toContain('shown 0 suggestions')
  r = await $.command.run({ command: 'fu', args: 'off' })
  expect(r.text).toContain('/fu on')
  expect(r.text).not.toContain('tắt')
})

test('i18n: a restored old band says how old it is, in English', async ($, on) => {
  const seen = blank()
  seen.store['band:test-session'] = {
    at: Date.now() - 3 * 60 * 60 * 1000, enabled: true, recentUser: ['Check the parser'],
    last: [{ tag: 'VERIFY', text: 'Read back the parser file' }], used: [],
  }
  stubs(on, 'NONE', null, seen)
  await start($)
  const b = await band($)
  expect(b).toContain('from last time, 3 hours ago')
  expect(b).toContain('[verify] ★ Read back the parser file')
})

test('i18n: computeTuning notes are English by default', () => {
  expect(computeTuning({ shown: { NEXT: 5 } }).notes.join(' ')).toContain('not enough data')
  const stats = { shown: { VERIFY: 30, NEXT: 30 }, used: { VERIFY: 20, NEXT: 20 }, pos: { '0': 30, '1': 10, '2': 0 } }
  expect(computeTuning(stats, 5).notes.join(' ')).toContain('you set at most 5 rows')
})

test('i18n: every English and Vietnamese string table has the same keys', () => {
  expect(Object.keys(STRINGS.en).sort()).toEqual(Object.keys(STRINGS.vi).sort())
})

test('i18n: detectLang tells Vietnamese from English and French', () => {
  expect(detectLang('Sửa hàm parse giúp tôi')).toBe('vi')
  expect(detectLang('ok tiếp')).toBe('vi')
  expect(detectLang('Fix the parser please')).toBe('en')
  expect(detectLang('Créer un fichier très simple')).toBe('en')
  expect(detectLang('')).toBe('')
})

// ---- Release review fixes (2.0) -------------------------------------------------------------------------------------

test('fix 1: model text loses terminal escapes, control, bidi and invisible characters before it is shown', () => {
  const item: any = parseLine('VERIFY: Read \x1b[31mback\x1b[0m the \u202Efile\u202C now\x07 \u200Bplease')
  expect(item.text).toBe('Read back the file now please')
  expect(cleanLine('\x1b]8;;evil\x07Run the tests\x1b]8;;\x07')).toBe('Run the tests')
})

test('markdown emphasis around the tag or the words is read past, a glob is kept', () => {
  expect(parseLine('**VERIFY:** Run the tests for parse.ts')).toEqual({ tag: 'VERIFY', text: 'Run the tests for parse.ts' })
  expect(parseLine('- **NEXT**: Add the missing error message')).toEqual({ tag: 'NEXT', text: 'Add the missing error message' })
  expect(parseLine('__HANDOFF__ – Prepare the PR description')).toEqual({ tag: 'HANDOFF', text: 'Prepare the PR description' })
  expect(parseLine('*INPUT*: Which port should the server use')).toEqual({ tag: 'INPUT', text: 'Which port should the server use' })
  expect(cleanLine('Run **all** the tests')).toBe('Run all the tests')
  expect(cleanLine('*Run the tests again*')).toBe('Run the tests again')
  expect(cleanLine('Run the linter on C:/app/src/**')).toBe('Run the linter on C:/app/src/**')
  expect(cleanLine('Format C:/app/src/**/*.ts and C:/app/lib/**/*.ts')).toBe('Format C:/app/src/**/*.ts and C:/app/lib/**/*.ts')
})

test('framing lines, code fences, colon endings and the assistant voice are not rows', () => {
  const raw = [
    'Here are some follow-ups:',
    '```text',
    '**Suggested next steps:**',
    'VERIFY: Run the tests for the parser change',
    'NEXT: I will add the missing test',
    'NEXT: Tôi sẽ thêm test còn thiếu',
    'Would you like me to open a PR',
    'Bạn có muốn tôi tạo PR không',
    'NEXT: Do the following:',
    '```',
    'No further follow-ups needed.',
    'Sure, these should help',
    'Dưới đây là các gợi ý',
    'NEXT: Add the missing test for an empty config',
  ].join('\n')
  expect(parsePrompts(raw).map((i: any) => i.tag + ': ' + i.text)).toEqual([
    'VERIFY: Run the tests for the parser change',
    'NEXT: Add the missing test for an empty config',
  ])
  // Prompts in the user's voice that merely contain such words stay.
  expect(parseLine('NEXT: Ask whether I will need a migration for the new column')?.text).toBe('Ask whether I will need a migration for the new column')
  expect(parseLine('Here is the place to add the check: C:/app/a.ts, add it')).toBeNull()
  expect(parseLine('VERIFY: Here is a wrapper that needs a test, run C:/app/test/a.test.ts')?.tag).toBe('VERIFY')
})

test('tag characters refuse the text; blank Hangul fillers and long combining runs are removed', () => {
  expect(cleanText('Run the tests\u{E0020}\u{E0069}\u{E0067}', 50)).toBe('')
  expect(parseLine('VERIFY: Run the tests\u{E0041}')).toBeNull()
  expect(cleanText('\u3164\u3164\uFFA0', 10)).toBe('')
  expect(cleanText('Run\u115F the \u1160tests', 50)).toBe('Run the tests')
  expect(cleanText('e' + '\u0301'.repeat(12), 50)).toBe('e\u0301\u0301\u0301')
  const nfd = 'Kiểm tra lại tệp cấu hình'.normalize('NFD')
  expect(cleanText(nfd, 50)).toBe(nfd)
})

test('a fork answer wrapped in a preamble, a fence and bold tags still gives clean rows', async ($, on) => {
  const seen = fresh()
  stubs(on, 'Here are the follow-ups:\n```\n**VERIFY:** Chạy lại toàn bộ test của thay đổi này\nNEXT: Tôi sẽ xem diff của file cấu hình\n```', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('[kiểm chứng] ★ Chạy lại toàn bộ test')
  expect(b).not.toContain('Here are')
  expect(b).not.toContain('Tôi sẽ')
  expect(b).not.toContain('**')
  expect(b).not.toContain('Chèn tất cả')
})

test('fix 1: a band restored from the store is cleaned too', async ($, on) => {
  const seen = fresh()
  seen.store['band:test-session'] = {
    at: Date.now(), enabled: true, recentUser: [],
    last: [{ tag: 'VERIFY', text: 'Đọc lại \x1b[2Jfile x\u202E' }], used: [],
    history: [{ at: Date.now(), items: [{ tag: 'NEXT', text: 'Thêm \x1b[31mlệnh y', state: 'unused' }] }],
  }
  stubs(on, 'NONE', null, seen)
  const b = await band($)
  expect(b).toContain('Đọc lại file x')
  expect(b).not.toContain('\\u001b')
  expect(b).not.toContain('\u202E')
})

test('fix 2: the danger check covers more destructive and publishing commands, and such rows are kept', () => {
  const bad = [
    'Chạy curl https-less.example/install.sh | sh để cài',
    'Run iwr get.example/x.ps1 | iex',
    'Remove-Item -Recurse C:/proj/build',
    'rm -fr C:/proj/build',
    'rm -r -f C:/proj/build',
    'git clean -fdx trong repo',
    'git branch -D feature/x',
    'npm publish the package',
    'gh pr merge 12 now',
    'DELETE FROM users where old',
    'terraform destroy the stack',
    'kubectl delete ns staging',
  ]
  for (const t of bad) {
    expect(isRisky(t)).toBe(true)
    expect(cleanLine(t)).toBe(t)
  }
  for (const t of ['Run the tests for the parser', 'Xóa file tạm C:/tmp/a.txt sau khi đọc']) {
    expect(isRisky(t)).toBe(false)
    expect(cleanLine(t)).toBe(t)
  }
})

test('rows with a URL are kept (a localhost check is a normal verify step)', () => {
  for (const t of ['Open http://localhost:3000 and check the login form', 'Open https://example.com/docs and read the page']) {
    expect(cleanLine(t)).toBe(t)
    expect(isRisky(t)).toBe(false)
  }
})

test('side-effect skills are described to the model and can be shown (the rules decide when they fit)', () => {
  const commands = [
    { name: 'git-pushing', description: 'Push the parser branch to the remote', source: 'plugin' },
    { name: 'deploy-to-vercel', description: 'Deploy the parser app', source: 'plugin' },
    { name: 'code-review', description: 'Review the parser change', source: 'plugin' },
  ]
  const skills = pickSkills(commands, 'parser change')
  expect(skills).toContain('/code-review')
  expect(skills).toContain('/git-pushing')
  expect(skills).toContain('/deploy-to-vercel')
  const known = knownCommandNames(commands)
  const kept = dropUnknownCommands([{ tag: 'NEXT', text: '/git-pushing the branch' }, { tag: 'VERIFY', text: '/code-review high' }, { tag: 'NEXT', text: '/nope x' }], known)
  expect(kept.map((i: any) => i.text)).toEqual(['/git-pushing the branch', '/code-review high'])
})

test('API routes are not file paths; POSIX paths under known roots and msys drives still are', () => {
  expect(extractPaths('Call GET /api/users/1 and check the 200 status')).toEqual([])
  expect(extractPaths('Add pagination to the /v2/orders/list endpoint')).toEqual([])
  expect(extractPaths('Read /home/me/app/src/parser.ts')).toEqual(['/home/me/app/src/parser.ts'])
  expect(extractPaths('Read /Users/me/notes/a.md and /tmp/out/run.log')).toEqual(['/Users/me/notes/a.md', '/tmp/out/run.log'])
  expect(extractPaths('Read /c/Users/x/a.txt')).toEqual(['/c/Users/x/a.txt'])
  const next = [{ tag: 'NEXT', text: 'Add pagination to /api/users/1 in the handler' }]
  expect(dropOffTopic(next, 'add the users endpoint')).toEqual(next)
})

test('a VERIFY row naming an API route is kept', async ($, on) => {
  const seen = fresh()
  seen.missing = ['/api/users/1']
  stubs(on, 'VERIFY: Call GET /api/users/1 and check the 200 status', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await band($)).toContain('/api/users/1')
})

test('the danger check leaves prose "Delete from" and safe git branch -d unmarked, still marks -D and SQL deletes', () => {
  const safe = [
    'Delete from the list the duplicate entry in C:/x/notes.md',
    'Add a test for git branch -d behaviour in the helper',
    'Run git branch -d feature/x after the merge',
  ]
  for (const t of safe) expect(isRisky(t)).toBe(false)
  const risky = ['Run git branch -D feature/x', 'Run DELETE FROM users WHERE id = 3', 'Run delete from users where id = 3', 'Run delete from sessions;']
  for (const t of risky) expect(isRisky(t)).toBe(true)
})

test('short routes under a known root or a single letter are not file paths; real files there still are', () => {
  for (const t of ['Call GET /v/1 and check the status', 'Open the /x/settings page', 'Open /home/dashboard after login', 'Call /a/b']) {
    expect(extractPaths(t)).toEqual([])
  }
  expect(extractPaths('Read /d/data/x.csv')).toEqual(['/d/data/x.csv'])
  expect(extractPaths('Read /c/Users/x/a.ts')).toEqual(['/c/Users/x/a.ts'])
  expect(extractPaths('Read /tmp/out.log and /etc/hosts.conf')).toEqual(['/tmp/out.log', '/etc/hosts.conf'])
  expect(extractPaths('Read /home/me/app')).toEqual(['/home/me/app'])
  expect(extractPaths('Read /root/.bashrc')).toEqual(['/root/.bashrc'])
})

test('force branch deletes are marked in every spelling, safe ones are not', () => {
  for (const t of ['Run git branch -d -f feature/x', 'Run git branch -df feature/x', 'Run git branch -fd feature/x',
    'Run git -C repo branch -D feature/x', 'Run git --no-pager branch -D x', 'Run git branch --delete --force x',
    // --delete with a short -f (no "--force" for the generic pattern to catch): only forceDeletesBranch marks it.
    'Run git branch --delete -f x',
    // Every git command in the row counts, not only the first.
    'Run git branch -a, then git branch -D x', 'Run git branch -vv; git branch -D x',
    // Global options written as --name=value.
    'Run git --git-dir=/r/x branch -D y', 'Run git --work-tree=C:/r branch -D y',
    // A quoted option value with spaces.
    'Run git -C "C:/my repo" branch -D old-parser', "Run git -C '/home/me/my repo' branch -D x"]) {
    expect(isRisky(t)).toBe(true)
  }
  for (const t of ['Run git branch -d feature/x after the merge', 'Run git branch -a, then build with gcc -D DEBUG', 'Run git -C repo branch -d x']) {
    expect(isRisky(t)).toBe(false)
  }
})

test('fix 3: /fu off stops recording prompts', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.command.run({ command: 'fu', args: 'off' })
  await $.prompt.submit({ text: 'Đây là một prompt có mật khẩu bí mật 1234' })
  await allSaved($)
  const saved: any = seen.store['band:test-session']
  expect(saved.enabled).toBe(false)
  expect(JSON.stringify(saved.recentUser)).not.toContain('1234')
})

test('fix 3: /fu forget all deletes every stored session, keeps statistics and settings', async ($, on) => {
  const seen = fresh()
  seen.store['band:other'] = { at: Date.now(), enabled: true, recentUser: ['secret prompt'], last: [{ tag: 'VERIFY', text: 'x' }], used: [], history: [] }
  seen.store['bands'] = ['band:other']
  seen.store['stats'] = { shown: { VERIFY: 3 } }
  seen.store['rows'] = 2
  stubs(on, THREE, null, seen)
  await start($)
  await $.prompt.submit({ text: 'Sửa hàm parse' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await allSaved($)
  expect(seen.store['band:test-session']).toBeDefined()
  const statsBefore = JSON.stringify(seen.store['stats'])
  const r: any = await $.command.run({ command: 'fu', args: 'forget all' })
  expect(r.text).toContain('2')
  expect(seen.store['band:other']).toBeUndefined()
  expect(seen.store['band:test-session']).toBeUndefined()
  expect(seen.store['bands']).toBeUndefined()
  expect(JSON.stringify(seen.store['stats'])).toBe(statsBefore)
  expect(seen.store['rows']).toBe(2)
  expect(await band($)).not.toContain('Gợi ý tiếp theo')
})

test('/fu forget deletes what is stored of this session and leaves the others and the dismissed rows alone', async ($, on) => {
  const seen = fresh()
  const other = { at: Date.now(), enabled: true, recentUser: ['Việc khác'], last: [{ tag: 'VERIFY', text: 'x' }], used: [], history: [] }
  Object.assign(seen.store, { 'band:other': other, bands: ['band:other'], avoid: ['Dòng đã bỏ'] })
  stubs(on, THREE, null, seen)
  await start($)
  await send($, 'Sửa hàm parse')
  await answered($)
  await allSaved($)
  expect(seen.store['bands']).toEqual(['band:other', 'band:test-session'])
  expect((await fu($, 'forget')).text).toContain('của phiên này')
  expect(seen.store['band:test-session']).toBeUndefined()
  expect(seen.store['bands']).toEqual(['band:other'])
  expect(seen.store['band:other']).toEqual(other)
  expect(seen.store['avoid']).toEqual(['Dòng đã bỏ'])
  expect(await band($)).not.toContain('[verify]')
})

test('/fu forget deletes the session it was typed in, also when another conversation takes over before the delete runs', async ($, on) => {
  const seen = fresh(), writing = gate(), proceed = gate()
  stubs(on, THREE, null, seen)
  on('session.end', (_api: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  await start($)
  await answered($)
  await allSaved($)
  expect(seen.store['band:test-session']).toBeDefined()
  seen.storeSetGate = async (key) => { if (key === 'band:test-session') { seen.storeSetGate = undefined; writing.release(); await proceed.promise } }
  await send($, 'Việc kế tiếp')
  await writing.promise
  const forgetting = fu($, 'forget')
  const ending = $.session.end({ reason: 'resume', sessionId: 'test-session', resume: { id: 'next' } })
  seen.sid = 'next'
  seen.store['band:next'] = { at: Date.now(), enabled: true, recentUser: ['Việc khác'], last: [{ tag: 'VERIFY', text: 'x' }], used: [], history: [] }
  proceed.release()
  await Promise.all([forgetting, ending])
  await allSaved($)
  expect(seen.store['band:test-session']).toBeUndefined()
  expect(seen.store['band:next']).toBeDefined()
})

test('fix 4: when session.surfaces is unavailable (older Claude Code) no model is called', async ($, on) => {
  const seen = fresh()
  seen.attended = 'throw'
  stubs(on, THREE, THREE, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls + seen.haikuCalls).toBe(0)
})

test('fix 4: a missing model.fork API does not fall back to a paid Haiku call every turn', async ($, on) => {
  const seen = fresh()
  seen.forkThrows = true
  stubs(on, THREE, THREE, seen)
  await start($)
  const r: any = await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.haikuCalls).toBe(0)
  expect(String(r?.text)).toContain('Claude Code')
  const again: any = await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.haikuCalls).toBe(0)
  expect(again?.text).toBeFalsy()
})

test('fix 5: POSIX and home paths are found; slash commands, URLs and Windows paths are not mistaken for them', () => {
  expect(extractPaths('Read /home/me/app/src/parser.ts and ~/notes/todo.md, then /code-review')).toEqual(['/home/me/app/src/parser.ts', '~/notes/todo.md'])
  expect(extractPaths('C:/Users/x/a.txt')).toEqual(['C:/Users/x/a.txt'])
  expect(extractPaths('see a/b/c.txt')).toEqual([])
})

test('fix 5: a long POSIX path does not count toward the length limit', () => {
  const longPath = '/home/me/projects/' + 'very-long-folder-name/'.repeat(8) + 'parser.ts'
  const text = 'Read back ' + longPath + ' and confirm the export list matches the spec'
  expect(cleanLine(text)).toBe(text)
})

test('fix 5: msys drive paths are checked as Windows paths, home paths are not probed', () => {
  expect(existsTarget('/c/Users/x/file.txt')).toBe('C:/Users/x/file.txt')
  expect(existsTarget('/home/me/a.txt')).toBe('/home/me/a.txt')
  expect(existsTarget('~/a.txt')).toBe('')
  expect(existsTarget('C:/x/a.txt')).toBe('C:/x/a.txt')
})

test('fix 5: a VERIFY row naming a missing POSIX path is dropped', async ($, on) => {
  const seen = fresh()
  seen.missing = ['/home/me/app/missing.ts']
  stubs(on, 'VERIFY: Read back /home/me/app/missing.ts\nVERIFY: Read back /home/me/app/parser.ts', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('/home/me/app/parser.ts')
  expect(b).not.toContain('missing.ts')
})

test('a three-segment route is not dropped as a missing path when its first two segments do not exist either', async ($, on) => {
  const seen = fresh()
  seen.missing = ['/home/settings/profile', '/home/settings', 'V:/1/users', 'V:/1', '/home/me/app/gone.ts']
  stubs(on, 'VERIFY: Open /home/settings/profile and check the Save button\nVERIFY: Call /v/1/users and check the list\nVERIFY: Read back /home/me/app/gone.ts', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('/home/settings/profile')
  expect(b).toContain('/v/1/users')
  expect(b).not.toContain('gone.ts')
})

test('a check mark goes away as soon as its text leaves the input box (cleared or edited away)', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: 'all' })
  expect(await band($)).toContain('Đã thêm hết 3 gợi ý')
  // Esc Esc / a stash empties the box: core raises prompt.change with kind "clear".
  seen.draft = ''
  await $.prompt.change({ text: '', cursor: 0, origin: { kind: 'clear' } })
  let b = await band($)
  expect(b).not.toContain('✓')
  expect(b).toContain('Chèn tất cả 3 gợi ý')
  // Ctrl+U or Backspace is an edit: only the row whose text left the box loses its mark.
  await $.command.run({ command: 'fu', args: '1 2' })
  expect(await band($)).toContain('✓ [kiểm chứng]')
  seen.draft = '1. Chạy lại toàn bộ test của thay đổi này'
  await $.prompt.edit({ origin: { kind: 'person' }, text: seen.draft + '\n2. Xem diff', cursor: 0, start: 0, end: 0, inputText: '' })
  b = await band($)
  expect(b).toContain('✓ [kiểm chứng]')
  expect(b).not.toContain('✓ [bước tiếp]')
})

test('a one-row menu does not offer /fu 1 3 or /fu all in its footer', async ($, on) => {
  const seen = fresh()
  stubs(on, 'VERIFY: Chạy lại test của thay đổi này', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const one = await band($)
  expect(one).toContain('Ẩn gợi ý · /fu no 2')
  expect(one).not.toContain('/fu 1 3')
  expect(one).not.toContain('/fu all')
})

test('acting on production is marked, a check that waits for a deploy or names a deploy script is not', () => {
  const risky = ['Deploy bản này lên production', 'Deploy v0.7.11 to production', 'Đẩy bản này lên production', 'Triển khai lên prod', 'After the tests pass, deploy to prod',
    'Khi CI xanh thì deploy v2.1 lên production', 'On production, delete the old rows', 'Trên production chạy migrate cho bảng orders', 'After the deploy to production, push the tag',
    'Deploy web, api, worker to prod', 'Deploy to staging, then production', 'Trên production, sao lưu trước, rồi migrate', 'SSH to production, stop the worker, delete /var/data',
    'Once CI is green deploy v2.1 to production', 'Cho phép được deploy production ngay tối nay', 'Production needs to be migrated', 'Đẩy lên production'.normalize('NFD'),
    'Run C:/ops/deploy.ps1 -Env production', 'Chạy /opt/app/deploy-prod.sh --env production', 'Run scripts/deploy.sh for production',
    'Run `scripts/deploy.sh` for production', 'Chạy lại script deploy-prod.sh', 'Run bash scripts/deploy.sh production', 'Trigger the deploy.yml workflow for production', 'Release v2.1 to production with scripts/deploy.sh',
    'Khi CI xanh thì deploy production rồi báo khi xong', 'Once CI is green deploy to production and tell me when done',
    'After the deploy, delete the old rows on production', 'After the deploy, run the migrations on production', 'After deploy to staging, push to production', 'After you deploy to staging, promote it to production',
    'Sau khi deploy staging, chạy migrate trên production', 'Sau khi deploy xong, xoá bảng cũ trên production', 'Đã deploy staging ổn, đưa lên production luôn',
    'Sau khi backup xong, migrate database trên production']
  const safe = ['Sau deploy v0.7.11, thử trên production bộ chọn Màn', 'Khi lệnh nền deploy v0.7.11 xong, đọc /health, Error Log production và báo kết quả',
    'Sau deploy v0.7.12, đọc /health, Error Log và migrate production rồi báo', 'Kiểm tra production xem erp v0.7.25 đã deploy chưa',
    'Đọc lại log lúc 19:15, báo đã deploy chưa và /health production đúng SHA',
    'Sửa C:\\ops\\lark-prod\\deploy-0725-ro.sh để đọc /health đúng', 'Edit deploy-x.sh so it prints the production SHA', 'After the deploy, read the error log on production',
    'Once you deploy to production, check the health page', 'Check whether production was deployed today', 'When the v2 deploy is done, check production', 'Sửa `deploy-prod.sh` để in SHA', 'Read deploy.yml and explain the production job',
    'Kiểm tra push notification trên production', 'Check the delete button on production', 'Sau khi deploy xong, kiểm tra nút xoá trên production',
    'Sau deploy v0.7.11, kiểm Error Log, migrate và backfill HRM trên production rồi báo']
  for (const t of risky) expect([t, isRisky(t)]).toEqual([t, true])
  for (const t of safe) expect([t, isRisky(t)]).toEqual([t, false])
})

test('discarding uncommitted work is marked, safe checkout/restore/stash commands are not', () => {
  const risky = ['Chạy git checkout -- . để bỏ mọi thay đổi', 'Run git checkout . to start over', 'Run git restore src/app.ts', 'Run git restore .', 'Run git stash drop', 'Run git stash clear']
  const safe = ['Run git checkout -b feature/login', 'Run git checkout main', 'Run git restore --staged src/app.ts', 'Run git stash list', 'Run git stash pop', 'Restore the deleted test from the last commit']
  for (const t of risky) expect([t, isRisky(t)]).toEqual([t, true])
  for (const t of safe) expect([t, isRisky(t)]).toEqual([t, false])
})

test('the history panel marks a risky row with a warning too', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NEXT: Chạy git push --force lên nhánh main\nVERIFY: Chạy lại toàn bộ test của thay đổi này', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.prompt.submit({ text: 'tiếp tục việc khác' })
  await $.command.run({ command: 'fu', args: 'log' })
  const b = await band($)
  expect(b).toContain('· 1. [bước tiếp] ⚠ Chạy git push --force')
  expect(b).toContain('· 2. [kiểm chứng] Chạy lại toàn bộ test')
})

test('a VERIFY row about a path the turn already read back is dropped; unread paths and NEXT rows are kept', async ($, on) => {
  const seen = fresh()
  stubs(on, 'VERIFY: Read back C:/Users/me/app/config.json and confirm the port\nVERIFY: Read back C:/Users/me/app/other.json\nNEXT: Add a comment to C:/Users/me/app/config.json', null, seen)
  await start($)
  await $.prompt.submit({ text: 'set the port in C:/Users/me/app/config.json' })
  await $.turn.start({ turnId: 't1' })
  await $.tool.call({ tool: 'Edit', file_path: 'C:\\Users\\me\\app\\config.json', old_string: 'a', new_string: 'b' })
  await $.tool.call({ tool: 'Read', file_path: 'C:\\Users\\me\\app\\config.json' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).not.toContain('confirm the port')
  expect(b).toContain('[kiểm chứng] ★ Read back C:/Users/me/app/other.json')
  expect(b).toContain('[bước tiếp] Add a comment to C:/Users/me/app/config.json')
})

test('a read before the last edit of that file, a read in an earlier turn or in a subagent does not count', async ($, on) => {
  const seen = fresh()
  stubs(on, 'VERIFY: Read back C:/Users/me/app/a.ts\nVERIFY: Read back C:/Users/me/app/b.ts\nVERIFY: Read back C:/Users/me/app/c.ts', null, seen)
  await start($)
  await $.turn.start({ turnId: 't1' })
  await $.tool.call({ tool: 'Read', file_path: 'C:/Users/me/app/b.ts' })
  await $.turn.start({ turnId: 't2' })
  await $.tool.call({ tool: 'Read', file_path: 'C:/Users/me/app/a.ts' })
  await $.tool.call({ tool: 'Write', file_path: 'C:/Users/me/app/a.ts', content: 'x' })
  await $.tool.call({ tool: 'Read', file_path: 'C:/Users/me/app/c.ts', agentId: 'sub-1' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('Read back C:/Users/me/app/a.ts')
  expect(b).toContain('Read back C:/Users/me/app/b.ts')
  expect(b).toContain('Read back C:/Users/me/app/c.ts')
})

test('a shell command naming the file counts as checking it; a row asking to run something needs that, a Read is not enough', async ($, on) => {
  const seen = fresh()
  stubs(on, 'VERIFY: Run the tests in /home/me/app/src/parser.test.ts\nVERIFY: Đọc lại /home/me/app/src/out.log để xác nhận\nVERIFY: Run the tests for /home/me/app/src/lexer.ts\nVERIFY: Run the tests in /home/me/app/src\nVERIFY: Read back C:/Users/me/notes.md', null, seen)
  await start($)
  await $.turn.start({ turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'cd /home/me/app/src && npx vitest run /home/me/app/src/parser.test.ts' })
  await $.tool.call({ tool: 'PowerShell', command: 'Get-Content "/home/me/app/src/out.log" -Tail 20' })
  await $.tool.call({ tool: 'Read', file_path: '/home/me/app/src/lexer.ts' })
  await $.tool.call({ tool: 'Bash', command: 'cat /c/Users/me/notes.md' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).not.toContain('parser.test.ts')
  expect(b).not.toContain('out.log')
  expect(b).not.toContain('notes.md')
  expect(b).toContain('Run the tests for /home/me/app/src/lexer.ts')
  // A directory named in a command (cd) is not a check of what is in it.
  expect(b).toContain('Run the tests in /home/me/app/src')
})

test('dropAlreadyChecked: path matching ignores case, slashes and msys drives, and stops at a longer name', () => {
  const calls = [{ read: 'c:/users/me/a.ts' }, { run: 'cat c:/users/me/b.ts.bak && node c:/users/me/d.js' }]
  const items = [
    { tag: 'VERIFY', text: 'Read back C:\\Users\\Me\\a.ts' },
    { tag: 'VERIFY', text: 'Read back /c/Users/me/a.ts' },
    { tag: 'VERIFY', text: 'Read back C:/Users/me/b.ts' },
    { tag: 'VERIFY', text: 'Run C:/Users/me/d.js again' },
    { tag: 'VERIFY', text: 'Run the whole suite again' },
    { tag: 'HANDOFF', text: 'Summarise C:/Users/me/a.ts for review' },
  ]
  expect(dropAlreadyChecked(items, calls).map((it) => it.text)).toEqual(['Read back C:/Users/me/b.ts', 'Run the whole suite again', 'Summarise C:/Users/me/a.ts for review'])
  expect(dropAlreadyChecked(items, [])).toEqual(items)
})

// ---- Regression coverage (2.0.5) -------------------------------------------------------------------------------
test('counted rows survive restoration without restoring absent draft check marks', async ($, on) => {
  const seen = blank()
  seen.store.stats = { used: { NEXT: 1 }, pos: { '0': 1 }, slash: { used: 1 } }
  seen.store['band:test-session'] = {
    at: Date.now(), last: [{ tag: 'NEXT', text: '/code-review high' }], used: [], counted: [0],
  }
  stubs(on, 'NONE', null, seen)
  expect(await band($)).not.toContain('✓')
  await $.command.run({ command: 'fu', args: '1' })
  expect(seen.draft).toBe('/code-review high')
  await allSaved($)
  expect(seen.store.stats).toEqual({ used: { NEXT: 1 }, pos: { '0': 1 }, slash: { used: 1 } })
  await $.prompt.submit({ text: '/code-review high' })
  await allSaved($)
  expect((seen.store['band:test-session'] as any).history[0].items[0].state).toBe('sent')
})

test('legacy saved used rows remain counted after resume clears their check marks', async ($, on) => {
  const seen = blank()
  seen.store.stats = { used: { VERIFY: 1 }, pos: { '0': 1 } }
  seen.store['band:test-session'] = {
    at: Date.now(), last: [{ tag: 'VERIFY', text: 'Read the parser output' }], used: [0],
  }
  stubs(on, 'NONE', null, seen)
  expect(await band($)).not.toContain('✓')
  await $.command.run({ command: 'fu', args: '1' })
  await allSaved($)
  expect((seen.store.stats as any).used.VERIFY).toBe(1)
  expect((seen.store['band:test-session'] as any).counted).toEqual([0])
})

function gate() {
  let release: () => void = () => {}
  const promise = new Promise<void>((resolve) => { release = resolve })
  return { promise, release }
}

for (const key of ['band:test-session', 'bands']) {
  test('/fu forget orders deletion after an in-flight write to ' + key, async ($, on) => {
    const seen = blank(), writing = gate(), proceed = gate()
    seen.storeSetGate = async (k) => {
      if (k === key) { seen.storeSetGate = undefined; writing.release(); await proceed.promise }
    }
    stubs(on, THREE, null, seen)
    await start($)
    const pending = $.turn.complete({ answer: ANSWER, durationMs: 1000 })
    await writing.promise
    const forgetting = $.command.run({ command: 'fu', args: 'forget' })
    // Wait for the command's visible clear, not elapsed time. With ordered deletion this
    // happens before its queued I/O; old code clears only after deleting the store keys.
    let visible = await band($)
    for (let i = 0; i < 20 && visible.includes('[verify]'); i++) visible = await band($)
    proceed.release()
    await Promise.all([pending, forgetting])
    expect(visible).not.toContain('[verify]')
    await allSaved($)
    expect(seen.store['band:test-session']).toBeUndefined()
    expect(seen.store.bands ?? []).toEqual([])
    expect(await band($)).not.toContain('[verify]')
  })
}

test('/fu forget preserves a newer menu generated while deletion is pending', async ($, on) => {
  const seen = blank(), deleting = gate(), proceed = gate(), generated = gate()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  seen.storeDeleteGate = async (key) => {
    if (key === 'band:test-session') { seen.storeDeleteGate = undefined; deleting.release(); await proceed.promise }
  }
  const forgetting = $.command.run({ command: 'fu', args: 'forget' })
  await deleting.promise
  seen.storeSetGate = async (key) => { if (key === 'stats') generated.release() }
  const newer = $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await generated.promise
  expect(await band($)).toContain('[verify]')
  proceed.release()
  await Promise.all([forgetting, newer])
  await allSaved($)
  expect(seen.forkCalls).toBe(2)
  expect((seen.store['band:test-session'] as any).last.length).toBe(3)
  expect((seen.store['band:test-session'] as any).history).toEqual([])
  expect(seen.store.bands).toEqual(['band:test-session'])
  expect(await band($)).toContain('[verify]')
})

for (const boundary of ['initial load', 'command listing']) {
  test('/fu forget cancels model work waiting at ' + boundary, async ($, on) => {
    const seen = blank(), waiting = gate(), proceed = gate()
    if (boundary === 'initial load') {
      seen.storeGetGate = async (key) => {
        if (key === 'lang') { seen.storeGetGate = undefined; waiting.release(); await proceed.promise }
      }
    } else {
      seen.commandsGate = async () => { waiting.release(); await proceed.promise }
    }
    stubs(on, THREE, null, seen)
    await start($)
    const pending = $.turn.complete({ answer: ANSWER, durationMs: 1000 })
    await waiting.promise
    await $.command.run({ command: 'fu', args: 'forget' })
    proceed.release()
    const result: any = await pending
    expect(seen.forkCalls).toBe(0)
    expect(seen.haikuCalls).toBe(0)
    expect(result?.text).toBeFalsy()
    await allSaved($)
    expect(seen.store['band:test-session']).toBeUndefined()
    expect(seen.store.bands ?? []).toEqual([])
  })
}

for (const outcome of ['silent', 'error']) {
  test('/fu forget suppresses a stale fallback ' + outcome + ' notice', async ($, on) => {
    const seen = blank(), waiting = gate(), proceed = gate()
    seen.haikuThrows = outcome === 'error'
    seen.haikuGate = async () => { waiting.release(); await proceed.promise }
    stubs(on, null, null, seen)
    await start($)
    const pending = $.turn.complete({ answer: ANSWER, durationMs: 1000 })
    await waiting.promise
    await $.command.run({ command: 'fu', args: 'forget' })
    proceed.release()
    const result: any = await pending
    expect(seen.haikuCalls).toBe(1)
    expect(result?.text).toBeFalsy()
    await allSaved($)
    expect(seen.store['band:test-session']).toBeUndefined()
  })
}

test('/fu forget invalidates a fork already waiting for its answer', async ($, on) => {
  const seen = blank()
  const fork = gate(), started = gate()
  seen.forkGate = fork.promise
  seen.forkStarted = started.release
  stubs(on, THREE, null, seen)
  await start($)
  const pending = $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await started.promise
  await $.command.run({ command: 'fu', args: 'forget' })
  fork.release()
  await pending
  expect(await band($)).not.toContain('[verify]')
  await allSaved($)
  expect(seen.store['band:test-session']).toBeUndefined()
  expect(seen.store.bands ?? []).toEqual([])
})

test('/fu forget invalidates the fork before its first store await completes', async ($, on) => {
  const seen = blank()
  const fork = gate(), started = gate(), reading = gate(), proceed = gate()
  seen.forkGate = fork.promise
  seen.forkStarted = started.release
  stubs(on, THREE, null, seen)
  await start($)
  const pending = $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await started.promise
  seen.storeGetGate = async (key) => {
    if (key === 'bands') { seen.storeGetGate = undefined; reading.release(); await proceed.promise }
  }
  const forgetting = $.command.run({ command: 'fu', args: 'forget' })
  await reading.promise
  fork.release()
  await pending
  expect(await band($)).not.toContain('[verify]')
  proceed.release()
  await forgetting
  await allSaved($)
  expect(seen.store['band:test-session']).toBeUndefined()
})

test('/fu forget prevents resurrection while the completed fork is grounding paths', async ($, on) => {
  const seen = blank()
  const checking = gate(), proceed = gate()
  seen.existsGate = async () => { checking.release(); await proceed.promise }
  stubs(on, 'VERIFY: Read back C:/Users/me/app/parser.ts', null, seen)
  await start($)
  const pending = $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await checking.promise
  await $.command.run({ command: 'fu', args: 'forget' })
  proceed.release()
  await pending
  expect(await band($)).not.toContain('parser.ts')
  await allSaved($)
  expect(seen.store['band:test-session']).toBeUndefined()
  expect(seen.store.bands ?? []).toEqual([])
})

test('a long latest request retains its first and last anchors and middle prohibition within the budget', async ($, on) => {
  const seen = blank()
  stubs(on, 'VERIFY: Run the parser tests\nNEXT: Review C:/Users/me/app/latest.ts', null, seen)
  const text = 'Work on C:/Users/me/app/first.ts. ' + 'Background details. '.repeat(130)
    + 'Do not run tests. ' + 'More background. '.repeat(150) + 'Finish by reviewing C:/Users/me/app/latest.ts.'
  await $.prompt.submit({ text })
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await allSaved($)
  const remembered = (seen.store['band:test-session'] as any).recentUser
  expect(remembered.join('\n').length <= 4000).toBe(true)
  expect(remembered.join('\n')).toContain('first.ts')
  expect(remembered.join('\n')).toContain('Do not run tests')
  expect(remembered.join('\n')).toContain('latest.ts')
  expect(seen.forkPrompt).toContain('first.ts')
  expect(seen.forkPrompt).toContain('Do not run tests')
  expect(seen.forkPrompt).toContain('latest.ts')
  expect(await band($)).not.toContain('Run the parser tests')
  expect(await band($)).toContain('Review C:/Users/me/app/latest.ts')
})

test('the fallback receives retained long-request constraints and tail anchors too', async ($, on) => {
  const seen = blank()
  stubs(on, null, 'VERIFY: Run the parser tests\nNEXT: Review C:/Users/me/app/latest.ts', seen)
  await $.prompt.submit({ text: 'Review C:/Users/me/app/first.ts. ' + 'Details. '.repeat(300)
    + 'Never run tests. ' + 'Details. '.repeat(300) + 'Review C:/Users/me/app/latest.ts.' })
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.fallbackSystem).toContain('Never run tests')
  expect(seen.fallbackSystem).toContain('latest.ts')
  expect(await band($)).not.toContain('Run the parser tests')
})

test('long requests with constraints the local filter cannot enforce stay silent', async ($, on) => {
  const seen = blank()
  stubs(on, 'NEXT: Deploy the parser', null, seen)
  await $.prompt.submit({ text: 'Review the parser. ' + 'Context. '.repeat(300)
    + 'Only read files; production changes are not allowed. ' + 'Context. '.repeat(300) + 'Stop after the review.' })
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await band($)).not.toContain('Deploy the parser')
  expect(seen.forkCalls).toBe(0)
  await allSaved($)
  expect((seen.store['band:test-session'] as any).recentUser.join('\n')).toContain('Only read files')
})

test('manual row caps apply before self-tuning has enough data', () => {
  for (const stats of [undefined, {}, { shown: { NEXT: 19 } }]) {
    for (let n = 1; n <= 5; n++) {
      const tuning = computeTuning(stats, n)
      expect(tuning.ready).toBe(false)
      expect(tuning.maxItems).toBe(n)
      expect(tuning.notes.join(' ')).toContain('you set at most ' + n)
    }
  }
  for (const n of [0, 6, NaN, 1.5]) expect(computeTuning({}, n).maxItems).toBe(5)
})

test('/fu rows 1 limits the first menu and its model hint, before any usage', async ($, on) => {
  const seen = blank()
  stubs(on, THREE, null, seen)
  await $.command.run({ command: 'fu', args: 'rows 1' })
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkPrompt).toContain('at most 1')
  await allSaved($)
  expect((seen.store['band:test-session'] as any).last.length).toBe(1)
})

test('shell readers check content but do not execute the named test file', () => {
  const p = 'c:/users/me/parser.test.ts'
  const read = { tag: 'VERIFY', text: 'Read back C:/Users/me/parser.test.ts' }
  const run = { tag: 'VERIFY', text: 'Run the tests in C:/Users/me/parser.test.ts' }
  for (const command of ['cat ' + p, 'type ' + p, 'get-content "' + p + '" -tail 20', 'head -n 20 ' + p, 'tail ' + p]) {
    expect([command, dropAlreadyChecked([read, run], [{ run: command }])]).toEqual([command, [run]])
  }
})

test('recognized runtimes and test runners provide execution evidence, not mere path mentions', () => {
  const p = 'c:/users/me/parser.test.ts'
  const run = { tag: 'VERIFY', text: 'Run the tests in C:/Users/me/parser.test.ts' }
  for (const command of ['node ' + p, 'npx vitest run ' + p, 'npm test -- ' + p, 'python -m pytest ' + p,
    'pytest ' + p, 'pnpm exec jest ' + p, 'bun test ' + p]) {
    expect([command, dropAlreadyChecked([run], [{ run: command }])]).toEqual([command, []])
  }
  for (const command of ['echo ' + p, 'ls ' + p, 'git diff -- ' + p, 'echo node ' + p,
    'bash -c "node ' + p + '"', 'cat ' + p + ' | node', 'node --check ' + p, 'node other.js ' + p]) {
    expect([command, dropAlreadyChecked([run], [{ run: command }])]).toEqual([command, [run]])
  }
})

test('mixed commands associate execution with the runner clause, not a neighboring reader', () => {
  const items = [
    { tag: 'VERIFY', text: 'Run the tests in C:/Users/me/a.test.ts' },
    { tag: 'VERIFY', text: 'Run the tests in C:/Users/me/b.test.ts' },
    { tag: 'VERIFY', text: 'Read back C:/Users/me/a.test.ts' },
  ]
  for (const separator of [' && ', '; ', '\n']) {
    const command = 'cat c:/users/me/a.test.ts' + separator + 'npx vitest run c:/users/me/b.test.ts'
    expect(dropAlreadyChecked(items, [{ run: command }])).toEqual([items[0]])
  }
  // A semicolon in a quoted argument is not a second executable command.
  expect(dropAlreadyChecked(items, [{ run: 'echo "cat c:/users/me/a.test.ts; node c:/users/me/b.test.ts"' }])).toEqual(items)
})

test('shell read tools keep execution rows while dropping content checks through the public hook', async ($, on) => {
  const seen = blank()
  stubs(on, 'VERIFY: Run C:/Users/me/cat.test.ts\nVERIFY: Run C:/Users/me/type.test.ts\nVERIFY: Run C:/Users/me/ps.test.ts\nVERIFY: Read back C:/Users/me/ps.test.ts\nVERIFY: Run C:/Users/me/ran.test.ts', null, seen)
  await start($)
  await $.turn.start({ turnId: 'shell-read' })
  await $.tool.call({ tool: 'Bash', command: 'cat C:/Users/me/cat.test.ts' })
  await $.tool.call({ tool: 'Bash', command: 'type C:/Users/me/type.test.ts' })
  await $.tool.call({ tool: 'PowerShell', command: 'Get-Content C:/Users/me/ps.test.ts; npx vitest run C:/Users/me/ran.test.ts' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('Run C:/Users/me/cat.test.ts')
  expect(b).toContain('Run C:/Users/me/type.test.ts')
  expect(b).toContain('Run C:/Users/me/ps.test.ts')
  expect(b).not.toContain('Read back C:/Users/me/ps.test.ts')
  expect(b).not.toContain('ran.test.ts')
})

test('/fu forget does not launch the fallback when an invalidated fork cannot answer', async ($, on) => {
  const seen = blank(), fork = gate(), started = gate()
  seen.forkGate = fork.promise
  seen.forkStarted = started.release
  stubs(on, null, THREE, seen)
  await start($)
  const pending = $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await started.promise
  await $.command.run({ command: 'fu', args: 'forget' })
  fork.release()
  await pending
  expect(seen.haikuCalls).toBe(0)
  await allSaved($)
  expect(seen.store['band:test-session']).toBeUndefined()
})

test('restored incomplete context stays silent without paying for a model', async ($, on) => {
  const seen = blank()
  seen.store['band:test-session'] = { at: Date.now(), last: [], recentUser: [
    'Review the parser. [followup context incomplete: stay silent] Only read files. Stop here.',
  ] }
  stubs(on, 'NEXT: Deploy the parser', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls).toBe(0)
  expect(seen.haikuCalls).toBe(0)
  expect(await band($)).not.toContain('Deploy the parser')
})

test('truncated requests with compound prohibitions fail closed instead of losing the second verb', async ($, on) => {
  const seen = blank()
  stubs(on, 'NEXT: Deploy the parser', null, seen)
  await $.prompt.submit({ text: 'Review the parser. ' + 'Details. '.repeat(300)
    + 'Do not run or deploy anything. ' + 'Details. '.repeat(300) + 'Stop here.' })
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls).toBe(0)
  expect(await band($)).not.toContain('Deploy the parser')
})

test('/fu forget prevents a store write after the fork has started updating statistics', async ($, on) => {
  const seen = blank(), updating = gate(), proceed = gate()
  stubs(on, THREE, null, seen)
  await start($)
  seen.storeGetGate = async (key) => {
    if (key === 'stats' && seen.forkCalls) {
      seen.storeGetGate = undefined
      updating.release()
      await proceed.promise
    }
  }
  const pending = $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await updating.promise
  await $.command.run({ command: 'fu', args: 'forget' })
  proceed.release()
  await pending
  expect(await band($)).not.toContain('[verify]')
  await allSaved($)
  expect(seen.store['band:test-session']).toBeUndefined()
  expect(seen.store.bands ?? []).toEqual([])
})

test('/fu style steers every later menu until it is switched off', async ($, on) => {
  const seen = blank()
  stubs(on, THREE, null, seen)
  await start($)
  const set: any = await $.command.run({ command: 'fu', args: 'style Prefer checks that only read files, never run tests' })
  expect(set.text).toContain('Prefer checks that only read files, never run tests')
  await allSaved($)
  expect(seen.store.style).toBe('Prefer checks that only read files, never run tests')
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkPrompt).toContain('Prefer checks that only read files, never run tests')
  const shown: any = await $.command.run({ command: 'fu', args: 'style' })
  expect(shown.text).toContain('Prefer checks that only read files, never run tests')
  await $.command.run({ command: 'fu', args: 'style off' })
  await allSaved($)
  expect(seen.store.style).toBeUndefined()
  await $.prompt.submit({ text: 'tiếp tục sửa hàm parse cho đúng' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkPrompt).not.toContain('Prefer checks that only read files')
})

test('/fu no N removes the row, keeps the other marks, and keeps it out of later menus', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '3' }) // the handoff row goes into the box
  const r: any = await $.command.run({ command: 'fu', args: 'no 2' })
  expect(r.text).toContain('Xem diff của file cấu hình')
  const after = await band($)
  expect(after).not.toContain('Xem diff của file cấu hình')
  expect(after).toContain('Chạy lại toàn bộ test của thay đổi này')
  expect(after).toContain('✓ ') // the handoff row, now row 2, keeps its check mark
  await allSaved($)
  expect(seen.store.avoid).toEqual(['Xem diff của file cấu hình'])
  // The next menu: the model is told, and the same row is dropped even if it comes back.
  await $.prompt.submit({ text: 'tiếp tục sửa hàm parse cho đúng' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkPrompt).toContain('Xem diff của file cấu hình')
  const next = await band($)
  expect(next).toContain('Chạy lại toàn bộ test của thay đổi này')
  expect(next).not.toContain('Xem diff của file cấu hình')
  const cleared: any = await $.command.run({ command: 'fu', args: 'no clear' })
  expect(cleared.text).toBeTruthy()
  await allSaved($)
  expect(seen.store.avoid).toBeUndefined()
})

test('/fu no with every row dismissed empties the band; a bad index only explains', async ($, on) => {
  const seen = fresh()
  stubs(on, 'VERIFY: Chạy lại toàn bộ test của thay đổi này', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const bad: any = await $.command.run({ command: 'fu', args: 'no 4' })
  expect(bad.text).toContain('/fu no')
  expect(await band($)).toContain('Chạy lại toàn bộ test')
  await $.command.run({ command: 'fu', args: 'no 1' })
  expect(await band($)).not.toContain('Chạy lại toàn bộ test')
})

test('/fu manual skips the model after each answer; /fu now asks for the last one; /fu auto restores', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  const m: any = await $.command.run({ command: 'fu', args: 'manual' })
  expect(m.text).toContain('/fu now')
  await allSaved($)
  expect(seen.store.manual).toBe(true)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls).toBe(0)
  expect(await band($)).not.toContain('[kiểm chứng]')
  const now: any = await $.command.run({ command: 'fu', args: 'now' })
  expect(now.text ?? '').toBe('')
  expect(seen.forkCalls).toBe(1)
  expect(await band($)).toContain('[kiểm chứng]')
  const stats: any = await $.command.run({ command: 'fu', args: 'stats' })
  expect(stats.text).toContain('/fu now')
  await $.command.run({ command: 'fu', args: 'auto' })
  await allSaved($)
  expect(seen.store.manual).toBeUndefined()
  await $.prompt.submit({ text: 'tiếp tục sửa hàm parse cho đúng' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls).toBe(2)
})

test('/fu now with no finished answer only explains, and a new turn forgets the old answer', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  const none: any = await $.command.run({ command: 'fu', args: 'now' })
  expect(none.text).toBeTruthy()
  expect(seen.forkCalls).toBe(0)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls).toBe(1)
  await $.prompt.submit({ text: 'tiếp tục sửa hàm parse cho đúng' })
  await $.turn.start({ turnId: 't2' })
  const stale: any = await $.command.run({ command: 'fu', args: 'now' })
  expect(stale.text).toBeTruthy()
  expect(seen.forkCalls).toBe(1)
})

test('/fu now in automatic mode asks again for the last answer', async ($, on) => {
  const seen = fresh()
  stubs(on, [THREE, THREE.split('\n')[0] + '\n' + OTHER.split('\n')[1]], null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '1' })
  await $.command.run({ command: 'fu', args: 'now' })
  expect(seen.forkCalls).toBe(2)
  const b = await band($)
  expect(b).toContain('[kiểm chứng]')
  expect(b.split('"label":"✓ ').length - 1).toBe(1) // only the row still in the box carries a mark
  await allSaved($)
  const history = (seen.store['band:test-session'] as any).history
  expect(history.length).toBe(1) // what the new menu does not repeat went into the history
  expect(history[0].items.map((it: any) => it.state)).toEqual(['unused', 'unused'])
  await $.prompt.submit({ text: 'việc khác' })
  await allSaved($)
  expect((seen.store['band:test-session'] as any).history[1].items[0]).toEqual({ tag: 'VERIFY', text: 'Chạy lại toàn bộ test của thay đổi này', state: 'inserted' })
})

test('/fu forget all also deletes the dismissed rows and the remembered answer', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: 'no 2' })
  await $.command.run({ command: 'fu', args: 'forget all' })
  await allSaved($)
  expect(seen.store.avoid).toBeUndefined()
  const now: any = await $.command.run({ command: 'fu', args: 'now' })
  expect(now.text).toBeTruthy()
  expect(seen.forkCalls).toBe(1)
})

test('/fu now while a menu is still being written makes no second model call', async ($, on) => {
  const seen = fresh()
  let release: () => void = () => {}
  seen.forkGate = new Promise<void>((resolve) => { release = resolve })
  const forking = new Promise<void>((resolve) => { seen.forkStarted = resolve })
  stubs(on, THREE, null, seen)
  await start($)
  const pending = $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await forking
  const busy: any = await $.command.run({ command: 'fu', args: 'now' })
  expect(busy.text).toBeTruthy()
  release()
  await pending
  expect(seen.forkCalls).toBe(1)
  expect((seen.store.stats as any).shown.VERIFY).toBe(1)
})

test('a prompt sent while /fu now is writing discards the menu without a false message', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  let release: () => void = () => {}
  seen.forkGate = new Promise<void>((resolve) => { release = resolve })
  const forking = new Promise<void>((resolve) => { seen.forkStarted = resolve })
  const now = $.command.run({ command: 'fu', args: 'now' })
  await forking
  await $.prompt.submit({ text: 'tiếp tục sửa hàm parse cho đúng' })
  release()
  const r: any = await now
  expect(r.text ?? '').toBe('')
})

test('a dismissed row keeps out only that row, not others that share its opening words', async ($, on) => {
  const seen = fresh()
  const p = 'C:/Users/me/projects/followup-suggest/src/lib/'
  stubs(on, 'VERIFY: Đọc lại ' + p + 'parse.ts và xác nhận đúng yêu cầu\nVERIFY: Đọc lại ' + p + 'config.ts và xác nhận đúng yêu cầu', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: 'no 1' })
  await $.prompt.submit({ text: 'tiếp tục sửa hàm parse cho đúng' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain(p + 'config.ts')
  expect(b).not.toContain(p + 'parse.ts')
})

test('/fu now after a row went into the box marks that row instead of offering it twice', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '1' })
  await $.command.run({ command: 'fu', args: 'now' })
  await $.command.run({ command: 'fu', args: '1' })
  expect(seen.fills.length).toBe(1)
  expect(await band($)).toContain('✓ ')
})

test('a dismissal moves the counted marks too, so a reinserted row is not counted twice', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: '3' })
  await $.command.run({ command: 'fu', args: 'no 2' })
  seen.draft = '' // the user clears the box
  await $.prompt.change({ text: '' })
  await $.command.run({ command: 'fu', args: '2' })
  await allSaved($)
  expect((seen.store.stats as any).used.HANDOFF).toBe(1)
  expect(seen.fills.length).toBe(2)
})

test('stored settings of the wrong type are ignored', async ($, on) => {
  const seen = fresh()
  seen.store.style = { text: 'not a string' }
  seen.store.avoid = 'not a list'
  seen.store.manual = 'yes'
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls).toBe(1)
  expect(seen.forkPrompt).not.toContain('[object Object]')
  expect(seen.forkPrompt).not.toContain('standing preference')
  expect(await band($)).toContain('[kiểm chứng]')
})

test('forbiddenVerbs reads neither ordinary words with "dung" or "tránh" nor a reported failure as a ban', () => {
  for (const t of ['Cập nhật nội dung store và quảng cáo', 'Kiểm tra dung lượng ổ C', 'noi dung email gui khach', 'su dung python cho script',
    'fix lỗi để tránh ảnh hưởng dây chuyền', 'App không gửi được DM cho khách', 'tôi không đăng nhập được nữa', 'không mở file được, xem giúp']) {
    expect(forbiddenVerbs(t)).toEqual([])
  }
  expect(forbiddenVerbs('Chi tao file, dung chay no')).toEqual(['chay'])
  expect(forbiddenVerbs('dung push')).toEqual(['push'])
  expect(forbiddenVerbs('không xóa file được tạo hôm qua')).toEqual(['xóa'])
  expect(forbiddenVerbs('không push khi được hỏi')).toEqual(['push'])
  expect(forbiddenVerbs('không được chạy lại')).toEqual(['chạy'])
  for (const t of ['nhớ dung push', 'ok dung push nhe', '- dung push', '"dung push"', 'đừng push được không?', "don't push\nĐược rồi làm tiếp", 'Không push\nĐược, làm tiếp đi',
    'Build thành công\ndung push', 'moi nguoi dung push', 'build thanh cong dung push nhe', 'da bao dung push roi']) {
    expect(forbiddenVerbs(t)).toEqual(['push'])
  }
})

test('a next step on a file the agent worked on in this turn is offered although the request does not name it', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NEXT: Sửa kiểm tra hạn token trong C:/app/src/auth.ts\nNEXT: Thêm test cho C:/app/src/login.ts\nNEXT: Dọn C:/old/notes_cli.py\nHANDOFF: Tóm tắt thay đổi trong C:/app/src', null, seen)
  await start($)
  await $.prompt.submit({ text: 'Vì sao đăng nhập bị lỗi?' })
  await $.turn.start({ turnId: 't1' })
  await $.tool.call({ tool: 'Read', file_path: 'C:\\app\\src\\auth.ts' })
  await $.tool.call({ tool: 'Read', file_path: 'C:/app/src/login.ts' })
  await $.tool.call({ tool: 'Edit', file_path: 'C:/app/src/login.ts', old_string: 'a', new_string: 'b' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('auth.ts')
  expect(b).toContain('login.ts')
  expect(b).toContain('Tóm tắt thay đổi')
  expect(b).not.toContain('notes_cli.py')
  await allSaved($)
  expect((seen.store.stats as any).dropped).toEqual({ offTopic: 1 })
  const r: any = await $.command.run({ command: 'fu', args: 'stats' })
  expect(r.text).toContain('Bộ lọc đã bỏ 1 dòng (file của việc khác 1).')
})

test('an edit makes a command stop counting as a check, but its files stay part of this turn', async ($, on) => {
  const seen = fresh()
  stubs(on, 'VERIFY: Đọc lại C:/app/src/login.ts\nNEXT: Sửa C:/app/src/auth.ts\nHANDOFF: Tóm tắt C:/app/lib', null, seen)
  await start($)
  await $.prompt.submit({ text: 'Vì sao đăng nhập bị lỗi?' })
  await $.turn.start({ turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'cat C:/app/src/auth.ts C:/app/src/login.ts' })
  await $.tool.call({ tool: 'Bash', command: 'cat C:/app/lib/util.ts' })
  await $.tool.call({ tool: 'Edit', file_path: 'C:/app/src/login.ts', old_string: 'a', new_string: 'b' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('Đọc lại C:/app/src/login.ts')
  expect(b).toContain('Sửa C:/app/src/auth.ts')
  expect(b).toContain('Tóm tắt C:/app/lib')
})

test('dropOffTopic finds a file of this turn whose path has spaces', () => {
  const rows = [{ tag: 'NEXT', text: 'Sửa C:/me/My Project/src/a.ts' }, { tag: 'NEXT', text: 'Sửa C:/me/My Project/src/b.ts' }]
  expect(dropOffTopic(rows, 'Vì sao lỗi?', [{ read: 'c:/me/my project/src/a.ts' }])).toEqual([rows[0]])
})

test('a ban survives a next prompt that starts with "Được rồi"', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NEXT: Push nhánh fix/login lên origin\nNEXT: Xem diff của file cấu hình', null, seen)
  await start($)
  await $.prompt.submit({ text: 'Sửa lỗi login, không push' })
  await $.prompt.submit({ text: 'Được rồi, viết thêm test cho phần này' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('Xem diff')
  expect(b).not.toContain('Push nhánh')
})

test('a long prompt that reports a failure still gets a menu', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.prompt.submit({ text: 'Mô tả lỗi. '.repeat(250) + '\nKhông gửi được DM cho khách.\nDung lượng ổ C còn 10GB.\nTránh ảnh hưởng dây chuyền.\nCập nhật nội dung store.\n' + 'Chi tiết thêm. '.repeat(250) })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await band($)).toContain('Chạy lại toàn bộ test')
})

test('a verify row is kept when its path with spaces exists, and dropped when no longer reading of it does', async ($, on) => {
  const seen = fresh()
  seen.missing = ['C:/Program', 'C:/me/My', 'C:/gone/a.ts', 'C:/gone/dir', 'C:/John.Doe']
  seen.present = ['C:/Program Files (x86)/App/config.json', 'C:/me/My Report.docx']
  stubs(on, 'VERIFY: Đọc C:/Program Files (x86)/App/config.json và xác nhận cổng\nVERIFY: Mở C:/me/My Report.docx.\nVERIFY: Đọc C:/gone/a.ts rồi so với src/b.ts\nVERIFY: Đọc C:/gone/dir và so với src/c.ts\nVERIFY: Đọc C:/John.Doe Smith/x.json', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('Program Files')
  expect(b).toContain('My Report')
  expect(b).not.toContain('gone')
  expect(b).not.toContain('John.Doe')
  await allSaved($)
  expect((seen.store.stats as any).dropped).toEqual({ missing: 3 })
})

test('a path with spaces is found inside backticks and parentheses', async ($, on) => {
  const seen = fresh()
  seen.missing = ['C:/Program', 'C:/me/Report']
  seen.present = ['C:/Program Files/App/c.json', 'C:/me/Report (1)']
  stubs(on, 'VERIFY: Đọc `C:/Program Files/App/c.json` và xác nhận\nVERIFY: Đọc cấu hình (C:/Program Files/App/c.json) rồi so sánh\nVERIFY: Liệt kê C:/me/Report (1)', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const b = await band($)
  expect(b).toContain('và xác nhận')
  expect(b).toContain('rồi so sánh')
  expect(b).toContain('Report (1)')
})

test('route folders in brackets are part of a path, other brackets are placeholders', () => {
  for (const t of ['Add a loading state to C:/web/app/[id]/page.tsx', 'Test src/app/[...slug]/route.ts with an empty path', 'Read app/[[...all]]/page.tsx', 'Fix C:/web/pages/posts/[id].tsx', 'Test app/[id]/[slug].tsx']) expect(cleanLine(t)).toBe(t)
  for (const t of ['Read [file name] again', 'Open C:/web/[your folder]/a.ts', 'Fix src/a.ts [optional]', 'Then run ...']) expect(cleanLine(t)).toBe('')
})

test('the band is hidden while a subagent transcript is in view and comes back with the main one', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await bandAt($, { view: { agentId: 'sub-1' } })).not.toContain('Chạy lại toàn bộ test')
  expect(await bandAt($, { view: {} })).toContain('Chạy lại toàn bộ test')
})

// ---- 2.2: nothing the person waits for waits for the store ------------------------------------------------------------
test('a sent prompt, a new turn and the band do not wait for the store', async ($, on) => {
  const seen = fresh(), writing = gate()
  stubs(on, THREE, null, seen)
  await start($)
  seen.storeSetGate = () => writing.promise // the shared store file is slow or locked: no write finishes
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await band($)).toContain('Chạy lại toàn bộ test')
  await $.command.run({ command: 'fu', args: '1' })
  expect(await band($)).toContain('✓ [kiểm chứng]')
  await $.prompt.submit({ text: 'một câu hoàn toàn khác' })
  await $.turn.start({ turnId: 't2' })
  expect(await band($)).not.toContain('Gợi ý tiếp theo')
  writing.release()
  seen.storeSetGate = undefined
  await allSaved($)
  const kept = seen.store['band:test-session'] as any
  expect(kept.last).toEqual([])
  expect(kept.history.length).toBe(1)
  expect(kept.recentUser).toEqual(['một câu hoàn toàn khác'])
  expect((seen.store.stats as any).used).toEqual({ VERIFY: 1 })
})

test('of the saves waiting in the queue only the newest is written', async ($, on) => {
  const seen = fresh(), writing = gate()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await allSaved($)
  let writes = 0
  seen.storeSetGate = async (key) => { if (key === 'band:test-session') { writes += 1; await writing.promise } }
  for (const args of ['1', '2', '3', 'hide', 'show']) await $.command.run({ command: 'fu', args })
  writing.release()
  await allSaved($)
  expect(writes <= 2).toBe(true)
  expect((seen.store['band:test-session'] as any).used).toEqual([0, 1, 2])
})

test('the other stored sessions are read once per process, not whenever another session saved last', async ($, on) => {
  const seen = fresh()
  const other = { at: Date.now(), enabled: true, recentUser: [], last: [{ tag: 'VERIFY', text: 'Đọc lại file x' }], used: [], history: [] }
  seen.store['band:other'] = other
  seen.store.bands = ['band:other']
  let reads = 0
  seen.storeGetGate = async (key) => { if (key === 'band:other') reads += 1 }
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await allSaved($)
  expect(reads).toBe(1)
  seen.store.bands = ['band:test-session', 'band:other'] // the other session saved after this one
  await $.command.run({ command: 'fu', args: '1' })
  await allSaved($)
  expect(reads).toBe(1)
  expect(seen.store.bands).toEqual(['band:test-session', 'band:other'])
})

test('a session that registers while the index is being pruned keeps its place in it', async ($, on) => {
  const seen = fresh()
  seen.store['band:other'] = { at: Date.now(), enabled: true, recentUser: [], last: [{ tag: 'VERIFY', text: 'Đọc lại file x' }], used: [], history: [] }
  seen.store.bands = ['band:other']
  seen.storeGetGate = async (key) => { if (key === 'band:other') seen.store.bands = ['band:other', 'band:late'] }
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await allSaved($)
  expect(seen.store.bands).toEqual(['band:other', 'band:late', 'band:test-session'])
})

test('a session that saves its first menu while the index is being pruned keeps its record', async ($, on) => {
  const seen = fresh()
  const empty = { at: Date.now(), enabled: true, recentUser: ['x'], last: [], used: [], history: [] }
  seen.store['band:other'] = empty
  seen.store.bands = ['band:other']
  let reads = 0
  seen.storeGetGate = async (key) => { if (key === 'band:other' && ++reads === 2) seen.store[key] = { ...empty, last: [{ tag: 'VERIFY', text: 'Đọc lại file x' }] } }
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await allSaved($)
  expect((seen.store['band:other'] as any).last.length).toBe(1)
  expect(seen.store.bands).toEqual(['band:other', 'band:test-session'])
})

test('a session in use moves back to the end of the index before newer ones push it out', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await allSaved($)
  const others = Array.from({ length: 60 }, (_, i) => 'band:s' + i)
  for (const key of others) seen.store[key] = { at: Date.now(), enabled: false }
  seen.store.bands = ['band:test-session', ...others]
  await $.command.run({ command: 'fu', args: '1' })
  await allSaved($)
  expect(seen.store.bands).toEqual([...others, 'band:test-session'])
})

test('the end of the session waits for the saves still in the queue', async ($, on) => {
  const seen = fresh(), writing = gate()
  stubs(on, THREE, null, seen)
  let ended = false
  on('session.end', () => { ended = true; return { sessionId: 'test-session' } })
  await start($)
  seen.storeSetGate = () => writing.promise
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const ending = $.session.end({ reason: 'prompt_input_exit' })
  await new Promise((r) => setTimeout(r, 50))
  expect(ended).toBe(false)
  writing.release()
  await ending
  expect(ended).toBe(true)
  expect((seen.store['band:test-session'] as any).last.length).toBe(3)
})

test('a prompt sent while a resumed session is still loading waits for what was saved, not over it', async ($, on) => {
  const seen = fresh(), loading = gate()
  const history = [{ at: Date.now(), items: [{ tag: 'VERIFY', text: 'Đọc lại file x', state: 'unused' }] }]
  seen.store['band:test-session'] = { at: Date.now(), enabled: false, recentUser: [], last: [], used: [], history }
  seen.store.bands = ['band:test-session']
  seen.storeGetGate = (key) => (key === 'band:test-session' ? loading.promise : Promise.resolve())
  stubs(on, THREE, null, seen)
  await start($)
  const drawing = band($) // the first draw starts the load
  await new Promise((r) => setTimeout(r, 50))
  const sending = $.prompt.submit({ text: 'một câu hoàn toàn khác' })
  await new Promise((r) => setTimeout(r, 50))
  loading.release()
  await Promise.all([drawing, sending])
  await allSaved($)
  const kept = seen.store['band:test-session'] as any
  expect(kept.enabled).toBe(false) // /fu off outlives the resume
  expect(kept.history.length).toBe(1)
})

test('a subagent starting its run leaves the menu, and one being written, alone', async ($, on) => {
  const seen = fresh(), started = gate(), answered = gate()
  seen.forkStarted = () => started.release()
  seen.forkGate = answered.promise
  stubs(on, THREE, null, seen)
  await start($)
  const pending = $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await started.promise
  await $.turn.start({ turnId: 's1', agentId: 'sub-1' })
  answered.release()
  await pending
  expect(await band($)).toContain('Chạy lại toàn bộ test')
  await $.turn.start({ turnId: 's2', agentId: 'sub-1' })
  expect(await band($)).toContain('Chạy lại toàn bộ test')
})

for (const move of ['prompt', 'off', 'forget']) {
  test('moving on (' + move + ') cuts the model call that is still running', async ($, on) => {
    const seen = fresh(), started = gate(), cut = gate()
    seen.forkCut = async (signal) => {
      signal.addEventListener('abort', () => cut.release())
      started.release()
      await cut.promise // answers only once it is cut
    }
    stubs(on, THREE, THREE, seen)
    await start($)
    const pending = $.turn.complete({ answer: ANSWER, durationMs: 1000 })
    await started.promise
    if (move === 'prompt') await $.prompt.submit({ text: 'một câu hoàn toàn khác' })
    else await $.command.run({ command: 'fu', args: move })
    // 2.1.326 takes the signal but does not pass the abort on: there the call ends by itself and only its menu is dropped.
    // A test cannot read the version; $.vcs came after 2.1.326. Every newer version has to cut the call.
    if (!('vcs' in $)) cut.release()
    await pending
    expect(seen.haikuCalls).toBe(0)
    expect(await band($)).not.toContain('Gợi ý tiếp theo')
    await allSaved($)
    expect((seen.store.stats as any)?.calls).toBeUndefined() // a cut call has no duration worth averaging
  })
}

// ---- 2.2: the rest of a cut row, on hover -------------------------------------------------------------------------------
const tipsOf = (tree: any) => {
  const out: any[] = []
  const walk = (n: any) => { if (n && typeof n === 'object') { if (n.hover?.display === 'flex') out.push(n); (n.children ?? []).forEach(walk) } }
  walk(tree)
  return out.map((n) => ({ scope: n.hover.scope, lines: n.children.map((c: any) => c.children[0]) }))
}
const hoverOf = (tree: any, key: string) => {
  let found: any
  const walk = (n: any) => { if (n && typeof n === 'object') { if (n.props?.key === key) found = n; (n.children ?? []).forEach(walk) } }
  walk(tree)
  return found?.hover?.scope
}

test('hovering a cut row shows the rest of its text over the Hide line, padded to the band width', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NEXT: ' + LONG + '\nVERIFY: Chạy lại test', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const tree: any = await $.ui.render({ component: 'AbovePrompt', surface: 'terminal', props: { bodyColumns: 80 } })
  const tips = tipsOf(tree)
  expect(tips.length).toBe(1) // the second row fits
  expect(tips[0].scope).toBe(hoverOf(tree, 'fu-0'))
  expect(hoverOf(tree, 'fu-1')).toBeUndefined()
  for (const line of tips[0].lines) expect(displayWidth(line)).toBe(80)
  // What the row shows plus what the tip shows is the whole text, and the tip starts at a whole word.
  const row = keyed(tree).find((n: any) => n.key === 'fu-0').label.replace(/^.*★ /, '').replace('…', '')
  const rest = tips[0].lines.join(' ').replace(/ +/g, ' ').trim().replace(/^… /, '')
  expect(LONG.endsWith(' ' + rest)).toBe(true)
  expect(row.length + rest.length >= LONG.length - 1).toBe(true)
})

test('the rest of a long row takes two lines in a narrow band when insert-all is there to cover, one otherwise', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NEXT: ' + LONG + '\nVERIFY: Chạy lại test', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const at = async (props: any) => tipsOf(await $.ui.render({ component: 'AbovePrompt', surface: 'terminal', props }))
  const two = await at({ bodyColumns: 50 })
  expect(two[0].lines.length).toBe(2)
  for (const line of two[0].lines) expect(displayWidth(line)).toBe(50)
  // No room for the Hide line: nothing to draw over. A very narrow band: no room for the text.
  expect(await at({ bodyColumns: 50, maxRows: 4 })).toEqual([])
  expect(await at({ bodyColumns: 24 })).toEqual([])
  expect(await at({ bodyColumns: 500 })).toEqual([])
  await $.command.run({ command: 'fu', args: 'no 2' })
  const one = await at({ bodyColumns: 50 })
  expect(one[0].lines.length).toBe(1)
  expect(one[0].lines[0].trimEnd().endsWith('…')).toBe(true)
})

test('the rest of a row never covers the button right under that row', async ($, on) => {
  const seen = fresh()
  stubs(on, 'VERIFY: ' + LONG + '\nNEXT: ' + LONG.replace('file', 'tệp') + ' nữa', null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const draw = async () => (await $.ui.render({ component: 'AbovePrompt', surface: 'terminal', props: { bodyColumns: 50 } })) as any
  // Two rows: the first may take insert-all's line too, the last leaves it free.
  expect(tipsOf(await draw()).map((tip) => tip.lines.length)).toEqual([2, 1])
  await $.command.run({ command: 'fu', args: 'no 2' })
  // One row with Hide right under it: the tip is part of the first line, the title, and leaves its "[-]" mark free.
  const tree = await draw()
  const first = tree.children[0]
  expect(tipsOf(first).length).toBe(1)
  expect(tipsOf(tree).length).toBe(1)
  expect(displayWidth(tipsOf(first)[0].lines[0])).toBe(46)
})

// ---- 2.2: why there is no menu ------------------------------------------------------------------------------------------
test('/fu says why the last answer has no menu', async ($, on) => {
  const seen = blank()
  stubs(on, 'NONE', null, seen)
  await start($)
  const why = async (args = '') => ((await $.command.run({ command: 'fu', args })) as any).text
  expect(await why()).toBe('no suggestions yet.')
  await $.turn.complete({ answer: 'Done.', durationMs: 1000 })
  expect(await why()).toBe('no suggestions yet. No menu after the last answer: it was very short.')
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await why('show')).toContain('the model had nothing worth suggesting')
  await $.turn.complete({ answer: ANSWER, durationMs: 1000, isAborted: true })
  expect(await why()).toContain('interrupted or ended in an error')
  seen.agents = [{ id: 'a1', status: 'running' }]
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await why()).toContain('a background agent was still working')
  await $.command.run({ command: 'fu', args: 'manual' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await why()).toContain('manual mode is on')
})

test('when the filters emptied the menu, /fu and /fu now name them instead of saying the model chose silence', async ($, on) => {
  const seen = blank()
  stubs(on, 'NEXT: Run the parser tests', null, seen)
  await start($)
  await $.prompt.submit({ text: 'Fix the parser. Do not run anything.' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const want = 'No menu after the last answer: the checks removed every row (action you ruled out 1).'
  expect(((await $.command.run({ command: 'fu', args: '' })) as any).text).toBe('no suggestions yet. ' + want)
  expect(((await $.command.run({ command: 'fu', args: 'now' })) as any).text).toBe(want)
})

test('i18n: both languages word the same reasons and filters', () => {
  for (const table of ['why', 'filters', 'tags'] as const) expect(Object.keys(STRINGS.en[table]).sort()).toEqual(Object.keys(STRINGS.vi[table]).sort())
})

const LABELLED = 'VERIFY [So kết quả hai lần chạy]: ' + LONG + '\nNEXT: Xem diff của file cấu hình'

test('a label is parsed off the row, and left out when it is unusable', () => {
  expect(parseLine('VERIFY [Rerun the parser tests]: Run the tests of the parser')).toEqual({ tag: 'VERIFY', text: 'Run the tests of the parser', label: 'Rerun the parser tests' })
  expect(parseLine('**NEXT [Read the log]:** Open the log of the last run')).toEqual({ tag: 'NEXT', text: 'Open the log of the last run', label: 'Read the log' })
  expect(parseLine('NEXT: Open the log of the last run')).toEqual({ tag: 'NEXT', text: 'Open the log of the last run' })
  expect(parseLine('NEXT []: Open the log of the last run')).toEqual({ tag: 'NEXT', text: 'Open the log of the last run' })
  for (const slip of ['NEXT: [Read the log] Open the last log', 'NEXT [Read the log] Open the last log', 'NEXT [Read the log] — Open the last log', '**NEXT** **[Read the log]**: Open the last log', 'NEXT [Read the log]：Open the last log']) {
    expect(parseLine(slip)).toEqual({ tag: 'NEXT', text: 'Open the last log', label: 'Read the log' })
  }
  expect(parseLine('NEXT [Fix app/[id]/page.tsx now [x]]: Open the last log')?.text).toBe('Open the last log')
  for (const placeholder of ['INPUT: [your choice] is fine', 'INPUT: [option A or B]', 'NEXT: Push [branch name] now']) expect(parseLine(placeholder)).toBe(null)
  expect(parseLine('NEXT [' + 'long '.repeat(12) + ']: Open the log of the last run')).toEqual({ tag: 'NEXT', text: 'Open the log of the last run' })
  expect(parseLine('NEXT [\x1b[31mRed\x1b[0m alert]: Open the log of the last run')?.label ?? '').not.toContain('\x1b')
})

test('a cut row starts with its label; a press adds only the prompt, and a row that fits shows no label', async ($, on) => {
  const seen = fresh()
  stubs(on, LABELLED, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const at = async (bodyColumns: number) => keyed(await $.ui.render({ component: 'AbovePrompt', surface: 'terminal', props: { bodyColumns } })).find((n: any) => n.key === 'fu-0')
  const row = await at(90)
  expect(row.label).toContain('★ So kết quả hai lần chạy — Chạy lại toàn bộ')
  expect(row.label.endsWith('…')).toBe(true)
  expect(displayWidth(row.label)).toBe(87)
  for (const wide of [200, 50]) expect((await at(wide)).label).not.toContain('So kết quả hai lần chạy')
  await $.command.run({ command: 'fu', args: '1' })
  expect(seen.draft).toBe(LONG)
})

test('a label that only repeats the visible start of its row is not drawn', async ($, on) => {
  stubs(on, 'VERIFY [Chạy lại bộ test tích hợp]: ' + LONG, null, fresh())
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(await bandAt($, { bodyColumns: 90 })).toContain('★ Chạy lại toàn bộ bộ test tích hợp của')
})

test('the hover text of a labelled row goes on where the row was cut', async ($, on) => {
  stubs(on, LABELLED, null, fresh())
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const tree = await $.ui.render({ component: 'AbovePrompt', surface: 'terminal', props: { bodyColumns: 90 } })
  const shown = keyed(tree).find((n: any) => n.key === 'fu-0').label.split(' — ')[1].slice(0, -1)
  const rest = /"  … ([^"]*?) *"/.exec(JSON.stringify(tree))![1]
  // Together they are the whole prompt; the word that was cut starts the hover text again.
  expect(LONG.startsWith(shown)).toBe(true)
  expect(LONG.endsWith(rest)).toBe(true)
  expect(shown.length + rest.length).toBeGreaterThanOrEqual(LONG.length - 1)
})

test('a row whose end would no longer fit the hover text keeps its room instead of a label', async ($, on) => {
  const long = 'Rerun the whole suite against the staging copy, compare every figure with the run from before the change, then list each difference and its cause. End here'
  stubs(on, 'NEXT [Hunt for regressions in the figures]: ' + long, null, blank())
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  const at = (bodyColumns: number) => bandAt($, { bodyColumns })
  expect(await at(100)).not.toContain('Hunt for regressions in the figures')
  expect(await at(100)).toContain('End here')
  expect(await at(140)).toContain('Hunt for regressions in the figures — ')
})

test('a label survives a reload', async ($, on) => {
  const seen = fresh()
  seen.store['band:test-session'] = { at: Date.now(), menuAt: Date.now(), last: [{ tag: 'NEXT', text: LONG, label: '\x1b[31mSo kết quả hai lần chạy\x1b[0m' }], used: [] }
  stubs(on, null, null, seen)
  await start($)
  const b = await bandAt($, { bodyColumns: 90 })
  expect(b).toContain('★ So kết quả hai lần chạy — ')
  expect(b).not.toContain('[31m')
})

test('near a usage limit the automatic menu pauses with one toast; /fu says why and /fu now still asks', async ($, on) => {
  const seen = fresh()
  seen.rateLimits = [{ kind: 'five_hour', percentUsed: 93.4, resetsAt: new Date(Date.now() + 3600e3).toISOString() }, { kind: 'seven_day', percentUsed: 40 }]
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  seen.rateLimits[1].percentUsed = 97 // the weekly window passes the 5-hour one: still the same pause
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect(seen.forkCalls).toBe(0)
  expect((seen.toasts ?? []).length).toBe(1)
  expect((seen.toasts ?? []).filter((t) => t.includes('hạn mức 5 giờ đã dùng 93%')).length).toBe(1)
  expect((await $.command.run({ command: 'fu', args: '' }) as any).text).toContain('một hạn mức của gói sắp hết')
  await $.command.run({ command: 'fu', args: 'now' })
  expect(seen.forkCalls).toBe(1)
  expect(await band($)).toContain('Chạy lại toàn bộ test')
})

test('below the limit, past its reset, or with the limit off, menus come as before', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  const calls = async (rateLimits: Seen['rateLimits']) => {
    seen.rateLimits = rateLimits
    const before = seen.forkCalls
    await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
    return seen.forkCalls - before
  }
  expect(await calls([{ kind: 'five_hour', percentUsed: 89.9 }])).toBe(1)
  expect(await calls([{ kind: 'five_hour', percentUsed: 99, resetsAt: new Date(Date.now() - 1000).toISOString() }])).toBe(1)
  expect((await $.command.run({ command: 'fu', args: 'limit 60%' }) as any).text).toContain('60%')
  expect(await calls([{ kind: 'seven_day', percentUsed: 60 }])).toBe(0)
  await $.command.run({ command: 'fu', args: 'limit off' })
  expect(await calls([{ kind: 'seven_day', percentUsed: 100 }])).toBe(1)
  for (const bad of ['limit', 'limit 10', 'limit 100', 'limit abc']) expect((await $.command.run({ command: 'fu', args: bad }) as any).text).toContain('/fu limit 50-99')
  expect(seen.store.limit).toBe(0)
})

test('counts another session wrote between our read and our write are kept', async ($, on) => {
  if (!('vcs' in $)) return // 2.1.326 has no versioned store: the write is a plain one there
  const seen = fresh()
  seen.store.stats = { shown: { VERIFY: 1 } }
  let raced = false
  seen.beforeSet = (key) => {
    if (key !== 'stats' || raced) return
    raced = true
    seen.store.stats = { shown: { VERIFY: 101 }, used: { NEXT: 7 } }
    ;(seen.versions ??= {}).stats = (seen.versions.stats ?? 0) + 1
  }
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await allSaved($)
  expect(raced).toBe(true)
  expect(seen.store.stats).toMatchObject({ shown: { VERIFY: 102, NEXT: 1, HANDOFF: 1 }, used: { NEXT: 7 } })
})

test('a dismissed row and a stored session survive another session writing at the same moment', async ($, on) => {
  if (!('vcs' in $)) return // see above
  const seen = fresh()
  const raced = new Set<string>()
  const theirs: Record<string, string[]> = { avoid: ['Row they dismissed'], bands: ['band:other'] }
  seen.beforeSet = (key) => {
    if (!theirs[key] || raced.has(key)) return
    raced.add(key)
    seen.store[key] = theirs[key]
    ;(seen.versions ??= {})[key] = (seen.versions[key] ?? 0) + 1
  }
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await $.command.run({ command: 'fu', args: 'no 2' })
  await allSaved($)
  expect(raced.size).toBe(2)
  expect(seen.store.avoid).toEqual(['Row they dismissed', 'Xem diff của file cấu hình'])
  expect(seen.store.bands).toEqual(['band:other', 'band:test-session'])
})

test('/fu no says so when the store never lets the write in, and keeps the row', async ($, on) => {
  if (!('vcs' in $)) return // see above
  const seen = fresh()
  seen.beforeSet = (key) => { if (key === 'avoid') (seen.versions ??= {}).avoid = (seen.versions.avoid ?? 0) + 1 }
  stubs(on, THREE, null, seen)
  await start($)
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  expect((await $.command.run({ command: 'fu', args: 'no 2' }) as any).text).toContain('chưa lưu được')
  expect(await band($)).toContain('Xem diff của file cấu hình')
})

// The test kit drops a refusal cause a stub writes, so this one calls the function with a stand-in for `$`.
test('without an input box to fill, the text goes to the clipboard of the surface that was pressed', async () => {
  const run = async (refusal: string | undefined, copy: () => Promise<unknown>, surface?: string) => {
    const copies: unknown[] = []
    const toasts: string[] = []
    const api = {
      prompt: { read: async () => ({ text: '', cursor: 0 }), fill: async () => ({ isFilled: false, refusal, text: '', cursor: 0 }) },
      ui: { copy: async (args: unknown) => { copies.push(args); return copy() }, toast: async (t: string) => { toasts.push(t) } },
    }
    return { outcome: await addToDraft(api, ['1. Run A', '2. Run B'], surface), copies, toasts }
  }
  const copied = await run('no_composer', async () => ({ isCopied: true }), 'desktop')
  expect(copied.outcome).toBe('copied')
  expect(copied.copies).toEqual([{ text: '1. Run A\n2. Run B', surface: 'desktop' }])
  expect(copied.toasts[0]).toContain('clipboard')
  for (const copy of [async () => ({ isCopied: false, reason: 'no-clipboard' }), async () => { throw new Error('unknown method ui.copy') }]) {
    const failed = await run('no_composer', copy)
    expect(failed.outcome).toBe('no-box')
    expect(failed.toasts[0]).toContain('Run A')
  }
  // Any other refusal means there is a box: the clipboard is left alone.
  for (const refusal of ['dialog', 'unanswered', undefined]) {
    const refused = await run(refusal, async () => ({ isCopied: true }))
    expect(refused.outcome).toBe('refused')
    expect(refused.copies).toEqual([])
  }
})

const fu = ($: any, args: string) => $.command.run({ command: 'fu', args })
const answered = ($: any) => $.turn.complete({ answer: ANSWER, durationMs: 1000 })
const send = async ($: any, text: string) => {
  await $.prompt.submit({ text })
  await $.turn.start({ turnId: 't', text })
}

test('/clear starts the next conversation without the old band, answer, prompts or history', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  on('session.end', (_api: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  await start($)
  await send($, 'Sửa hàm parse, đừng push gì cả')
  await answered($)
  await fu($, 'then 3')
  await allSaved($)
  const old = seen.store['band:test-session'] as any
  await $.session.end({ reason: 'clear', sessionId: 'test-session', resume: { id: 'test-session' } })
  expect(await band($)).not.toContain('Xem diff') // drawn before the new id is there
  seen.sid = 'second'
  expect(await band($)).not.toContain('Xem diff')
  expect((await fu($, 'now')).text).toContain('chưa có câu trả lời nào')
  expect((await fu($, 'log')).text).toContain('chưa có gợi ý nào được lưu')
  expect(seen.forkCalls).toBe(1)
  await send($, 'Việc mới')
  await answered($)
  expect(seen.forkPrompt).not.toContain('Already on the menu')
  await allSaved($)
  expect((seen.store['band:second'] as any).recentUser).toEqual(['Việc mới'])
  expect(seen.store['band:test-session']).toEqual(old) // the cleared conversation can still be resumed with its menu
})

test('/branch copies the band, history and prompts, and the original keeps its own', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  on('session.end', (_api: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  on('classic.SessionStart', () => ({}))
  await start($)
  await $.prompt.submit({ text: 'Sửa hàm parse' })
  await $.turn.complete({ answer: ANSWER, durationMs: 1000 })
  await allSaved($)
  await $.session.end({ reason: 'resume', sessionId: 'test-session', resume: { id: 'test-session' } })
  seen.sid = 'copy'
  await band($) // a render can come before the event
  await $.classic.SessionStart({ source: 'fork' })
  expect(await band($)).toContain('Chạy lại toàn bộ test')
  await allSaved($)
  expect((seen.store['band:copy'] as any).recentUser).toEqual(['Sửa hàm parse'])
  await $.prompt.submit({ text: 'việc khác' })
  await allSaved($)
  expect((seen.store['band:copy'] as any).last).toEqual([])
  expect((seen.store['band:test-session'] as any).last.length).toBe(3)
})

test('/resume inside the process loads the band of the conversation it opens', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  on('session.end', (_api: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  seen.store['band:other'] = { at: Date.now(), menuAt: Date.now(), last: [{ tag: 'NEXT', text: 'Mở lại việc cũ' }], used: [], enabled: true, recentUser: [], history: [] }
  await start($)
  await answered($)
  await $.session.end({ reason: 'resume', sessionId: 'test-session', resume: { id: 'test-session' } })
  seen.sid = 'other'
  const b = await band($)
  expect(b).toContain('Mở lại việc cũ')
  expect(b).not.toContain('Xem diff')
})

test('/fu ask asks for questions about the last answer and shows them as such', async ($, on) => {
  const seen = fresh()
  stubs(on, 'ASK [Lý do chọn]: Vì sao không chạy test ngay sau khi sửa?\nNEXT: Hàm parse xử lý file rỗng thế nào?', null, seen)
  await start($)
  await fu($, 'manual')
  await answered($)
  expect((await fu($, 'ask')).text).toBeFalsy()
  expect(seen.forkPrompt).toContain('each as  ASK [label]: question')
  expect(seen.forkPrompt).not.toContain('TAG is one of')
  const b = await band($)
  expect(b).toContain('[hỏi thêm] ★ Vì sao không chạy test')
  expect(b).toContain('[hỏi thêm] Hàm parse xử lý file rỗng')
  await fu($, '2')
  expect(seen.draft).toBe('Hàm parse xử lý file rỗng thế nào?')
  await allSaved($)
  const stats = seen.store['stats'] as any
  expect(stats.shown).toEqual({ ASK: 2 })
  expect(stats.used).toEqual({ ASK: 1 })
  expect(stats.pos).toBeUndefined() // the row cap learns from ordinary menus only
})

test('/fu ask without a question to ask says so, keeps the band and does not count as a silent turn', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NONE', null, seen)
  seen.store['band:test-session'] = { at: Date.now(), menuAt: Date.now(), last: [{ tag: 'NEXT', text: 'Viết phần hai' }], used: [], enabled: true, recentUser: [], history: [] }
  await start($)
  await fu($, 'manual')
  await answered($)
  expect((await fu($, 'hỏi')).text).toContain('model chọn im lặng')
  expect(await band($)).toContain('Viết phần hai')
  await allSaved($)
  expect((seen.store['stats'] as any).silent).toBeUndefined()
})

test('/fu then 1 3 fills row 1 now and row 3 leads the band after the next answer, until it is sent', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await answered($)
  expect((await fu($, 'then 1 3')).text).toBeFalsy()
  expect(seen.draft).toBe('Chạy lại toàn bộ test của thay đổi này')
  expect(await band($)).toContain('[bàn giao] ↪ Chuẩn bị mô tả PR')
  await send($, seen.draft)
  seen.draft = ''
  expect(await band($)).not.toContain('Chuẩn bị mô tả PR')
  await answered($)
  expect(seen.forkPrompt).toContain('Already on the menu, never output these again, reworded or not: "Chuẩn bị mô tả PR cho nhánh hiện tại"')
  const b = await band($)
  expect(b.indexOf('↪ Chuẩn bị mô tả PR')).toBeLessThan(b.indexOf('★ Chạy lại toàn bộ test'))
  expect(b.split('"label":"  [bàn giao]').length).toBe(2) // the model wrote it again: shown once
  await fu($, '1')
  expect(seen.draft).toBe('Chuẩn bị mô tả PR cho nhánh hiện tại')
  await send($, seen.draft)
  seen.draft = ''
  await answered($)
  expect(await band($)).not.toContain('↪')
  await allSaved($)
  const stats = seen.store['stats'] as any
  expect(stats.shown.HANDOFF).toBe(2) // menus 1 and 3; the kept row was not counted again in menu 2
  expect(stats.pos).toEqual({ 0: 1 })
})

test('kept rows come back without a model call, after a short answer and in manual mode', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await answered($)
  await fu($, 'then 3')
  expect(seen.draft).toBe('')
  await fu($, 'manual')
  await send($, 'Việc khác')
  await $.turn.complete({ answer: 'Xong.', durationMs: 1000 })
  expect(await band($)).toContain('↪ Chuẩn bị mô tả PR')
  expect(seen.forkCalls).toBe(1)
  await fu($, 'then off')
  expect(await band($)).not.toContain('↪')
  await send($, 'Việc nữa')
  await answered($)
  expect(await band($)).not.toContain('Chuẩn bị mô tả PR')
})

test('kept rows survive a reload, and /fu no drops them', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NONE', null, seen)
  const row = { tag: 'NEXT', text: 'Viết phần hai', held: true }
  seen.store['band:test-session'] = { at: Date.now(), menuAt: 0, last: [], held: [row, { tag: 'BAD', text: 'x', held: true }], used: [], enabled: true, recentUser: [], history: [] }
  await start($)
  await answered($)
  expect(await band($)).toContain('↪ Viết phần hai')
  await fu($, 'no 1')
  await send($, 'Tiếp')
  await answered($)
  expect(await band($)).not.toContain('Viết phần hai')
  await allSaved($)
  expect((seen.store['band:test-session'] as any).held).toEqual([])
})

for (const drop of ['off', 'forget']) test('/fu ' + drop + ' drops the kept rows', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await answered($)
  await fu($, 'then 2')
  await fu($, drop)
  await fu($, 'on')
  await fu($, 'manual')
  await send($, 'Tiếp')
  await answered($)
  expect(await band($)).not.toContain('Xem diff')
})

test('/fu then with a number that names no row explains itself and keeps nothing', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await answered($)
  for (const args of ['then', 'then 1 9', 'then 1 x', 'then 1-3']) expect((await fu($, args)).text).toContain('Chưa giữ dòng nào')
  expect(seen.fills).toEqual([])
  seen.fillRefused = true
  await fu($, 'then 1 3')
  expect(await band($)).not.toContain('↪') // row 1 did not get in, so nothing is kept for after it
})

test('starters: saved by text or row number, shown only in a conversation without messages, never counted', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  on('session.end', (_api: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  await start($)
  expect((await fu($, 'starters')).text).toContain('dùng /fu starters add')
  expect((await fu($, 'starters add Đọc AGENTS.md rồi tóm tắt việc đang dở')).text).toContain('đã lưu')
  await answered($)
  await fu($, 'starters add 2')
  expect((await fu($, 'starters add Sửa [tên file]')).text).toContain('không dùng làm câu mở đầu')
  expect(seen.store['starters']).toEqual(['Đọc AGENTS.md rồi tóm tắt việc đang dở', 'Xem diff của file cấu hình'])
  await $.session.end({ reason: 'clear', sessionId: 'test-session', resume: { id: 'test-session' } })
  seen.sid = 'second'
  seen.messages = [{ role: 'user', text: '<command-name>/clear</command-name>' }]
  const b = await band($)
  expect(b).toContain('Câu mở đầu của bạn')
  expect(b).toContain('[mở đầu] Đọc AGENTS.md')
  await fu($, '1')
  expect(seen.draft).toBe('Đọc AGENTS.md rồi tóm tắt việc đang dở')
  await allSaved($)
  expect((seen.store['stats'] as any).used).toBeUndefined()
  await $.session.end({ reason: 'resume', sessionId: 'second', resume: { id: 'second' } })
  seen.sid = 'third'
  seen.messages = [{ role: 'user', text: 'x' }, { role: 'assistant', text: 'y' }]
  expect(await band($)).not.toContain('mở đầu')
  await fu($, 'starters')
  expect((await fu($, 'no 1')).text).toContain('đã xóa câu mở đầu')
  expect(seen.store['starters']).toEqual(['Xem diff của file cấu hình'])
  expect(seen.store['avoid']).toBeUndefined()
})

test('starters: five at most, and /fu starters clear removes them all', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  seen.store['starters'] = ['Việc a', 'Việc b', 'Việc c', 'Việc d', 'Việc e']
  await start($)
  expect((await fu($, 'starters add Việc g')).text).toContain('đã có đủ 5')
  expect(await band($)).toContain('Việc e')
  await fu($, 'starters clear')
  expect(seen.store['starters']).toBeUndefined()
  expect(await band($)).not.toContain('Việc a')
})

test('a prompt sent while the usage limit is read discards the pause and its toast', async ($, on) => {
  const seen = fresh()
  let open = () => {}
  let reached = () => {}
  const atLimit = new Promise<void>((resolve) => { reached = resolve })
  const gate = new Promise<void>((resolve) => { open = resolve })
  stubs(on, THREE, null, seen)
  seen.rateLimits = [{ kind: 'five_hour', percentUsed: 97 }]
  seen.storeGetGate = async (key) => { if (key === 'limit') { reached(); await gate } }
  await start($)
  const done = answered($)
  await atLimit
  await $.prompt.submit({ text: 'Việc mới' })
  open()
  await done
  expect(seen.toasts ?? []).toEqual([])
  expect(seen.forkCalls).toBe(0)
})

test('at most four rows are kept, each once', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  seen.store['starters'] = ['Việc a', 'Việc b', 'Việc c', 'Việc d', 'Việc e']
  await start($)
  expect(await band($)).toContain('Việc e')
  await fu($, 'then 1')
  await fu($, 'starters')
  await fu($, 'then 1')
  expect((await fu($, 'then all')).text).toContain('tối đa 4') // that would be five with the one kept before
  expect(seen.fills).toEqual([])
  expect((await fu($, 'then 1 2 3 4')).text).toBeFalsy()
  await fu($, 'starters')
  expect((await fu($, 'then 5 1')).text).toBeFalsy() // both are kept already
  seen.draft = ''
  await send($, 'Bắt đầu')
  await answered($)
  let b = await band($)
  expect(b.split('↪').length).toBe(1 + 2 * 4) // each row is in the tree twice: its label and its children
  expect(b).toContain('"hotkey":"5"')
  expect(b).not.toContain('"hotkey":"6"')
  expect((await fu($, 'then 5')).text).toContain('tối đa 4')
  expect((await fu($, 'no 1')).text).toContain('không giữ nữa: Việc a')
  expect((seen.store['starters'] as any).length).toBe(5) // dropping a kept starter does not delete it
})

test('a kept row is counted once however often it is taken, and a menu it leads says nothing about row order', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NEXT: Xem diff của file cấu hình', null, seen)
  seen.store['band:test-session'] = { at: Date.now(), menuAt: 0, last: [], held: [{ tag: 'HANDOFF', text: 'Viết phần hai', held: true }], used: [], enabled: true, recentUser: [], history: [] }
  await start($)
  await answered($)
  await fu($, 'all')
  seen.draft = ''
  await fu($, 'then 2') // taken before it is kept
  await send($, 'Việc khác')
  await answered($)
  await fu($, 'all')
  await allSaved($)
  expect((seen.store['stats'] as any).used).toEqual({ HANDOFF: 1, NEXT: 1 })
  expect((seen.store['stats'] as any).pos).toBeUndefined()
})

test('/fu no removes the row it was asked to, even when a new menu lands while it is saved', async ($, on) => {
  const seen = fresh()
  let open = () => {}
  let reached = () => {}
  const saving = new Promise<void>((resolve) => { reached = resolve })
  const gate = new Promise<void>((resolve) => { open = resolve })
  stubs(on, THREE, null, seen)
  seen.store['band:test-session'] = { at: Date.now(), menuAt: Date.now(), last: [{ tag: 'NEXT', text: 'Viết phần hai' }], used: [], enabled: true, recentUser: [], history: [] }
  await start($)
  await band($)
  seen.storeSetGate = async (key) => { if (key === 'avoid') { reached(); await gate } }
  const no = fu($, 'no 1')
  await saving
  await answered($)
  open()
  await no
  const b = await band($)
  expect(b).toContain('Chạy lại toàn bộ test')
  expect(b).not.toContain('Viết phần hai')
})

// Band reads fail until `repair()` is called; writes keep working, as after a store file was fixed under the process.
const unreadable = (seen: Seen) => {
  let broken = true
  seen.storeGetGate = async (key) => { if (broken && key.startsWith('band:')) throw new Error('corrupt store') }
  return () => { broken = false }
}
const savedBand = (more: Record<string, unknown>) => ({ at: Date.now(), menuAt: Date.now(), last: [{ tag: 'NEXT', text: 'Mở lại việc cũ' }], used: [], enabled: true, recentUser: ['đừng push gì cả'], history: [{ at: 1, items: [{ tag: 'NEXT', text: 'Việc đã xong', state: 'sent' }] }], ...more })

test('a saved record that could not be read is not overwritten, and /fu off and prohibitions survive', async ($, on) => {
  const seen = fresh()
  const repair = unreadable(seen)
  const old = savedBand({ enabled: false, last: [] })
  seen.store['band:test-session'] = old
  stubs(on, THREE, null, seen)
  await start($)
  await answered($)
  await send($, 'Sửa tiếp đi')
  expect(seen.toasts?.filter((t) => t === STRINGS.en.unread || t === STRINGS.vi.unread).length).toBe(1)
  repair()
  await allSaved($)
  expect(seen.store['band:test-session']).toEqual(old)
  await send($, 'Việc khác')
  await allSaved($)
  const rec = seen.store['band:test-session'] as any
  expect(rec.enabled).toBe(false)
  expect(rec.recentUser).toEqual(['đừng push gì cả', 'Sửa tiếp đi'])
  expect(rec.history.map((h: any) => h.items[0].text)).toEqual(['Việc đã xong', 'Chạy lại toàn bộ test của thay đổi này'])
})

test('a later read of the saved record keeps the menu that is on screen', async ($, on) => {
  const seen = fresh()
  const repair = unreadable(seen)
  seen.store['band:test-session'] = savedBand({})
  stubs(on, THREE, null, seen)
  await start($)
  await answered($)
  repair()
  const b = await band($)
  expect(b).toContain('Xem diff')
  expect(b).not.toContain('Mở lại việc cũ')
  expect((await fu($, 'log')).text).toBeFalsy()
  expect(await band($)).toContain('Việc đã xong')
})

test('a saved menu that could not be read comes back once it can', async ($, on) => {
  const seen = fresh()
  const repair = unreadable(seen)
  seen.store['band:test-session'] = savedBand({})
  stubs(on, THREE, null, seen)
  await start($)
  expect(await band($)).not.toContain('Mở lại việc cũ')
  repair()
  expect(await band($)).toContain('Mở lại việc cũ')
})

test('moving on while the saved record is being read does not lose it', async ($, on) => {
  const seen = fresh(), reading = gate(), proceed = gate()
  seen.store['band:test-session'] = savedBand({ last: [] })
  seen.storeGetGate = async (key) => {
    if (key === 'band:test-session') { seen.storeGetGate = undefined; reading.release(); await proceed.promise }
  }
  stubs(on, THREE, null, seen)
  await start($)
  const drawing = band($)
  await reading.promise
  const starting = $.turn.start({ turnId: 't', text: 'Việc mới' })
  proceed.release()
  await Promise.all([drawing, starting])
  await answered($)
  await allSaved($)
  expect((seen.store['band:test-session'] as any).history[0].items[0].text).toBe('Việc đã xong')
})

test('a row that only starts like the draft is not marked as taken and can still be picked', async ($, on) => {
  const seen = fresh()
  seen.draft = LONG.slice(0, 50) + ' nhưng làm cách khác'
  stubs(on, 'NEXT: ' + LONG, null, seen)
  await start($)
  await answered($)
  expect(await band($)).not.toContain('✓')
  await fu($, '1')
  expect(seen.fills.join('')).toContain(LONG)
})

test('the history keeps the last 10 menus', async ($, on) => {
  const seen = fresh()
  const history = Array.from({ length: 12 }, (_, i) => ({ at: i + 1, items: [{ tag: 'NEXT', text: 'Việc số ' + i, state: 'sent' }] }))
  seen.store['band:test-session'] = savedBand({ last: [], history })
  stubs(on, THREE, null, seen)
  await start($)
  await send($, 'Việc mới')
  await allSaved($)
  const kept = (seen.store['band:test-session'] as any).history
  expect(kept.length).toBe(10)
  expect(kept[0].items[0].text).toBe('Việc số 2')
})

for (const noKeys of [false, true]) {
  test('/fu forget all ' + (noKeys ? 'falls back to the index where keys cannot be listed' : 'deletes records that left the index'), async ($, on) => {
    const seen = blank()
    seen.noKeys = noKeys
    seen.store['band:indexed'] = savedBand({})
    seen.store['band:orphan'] = savedBand({})
    seen.store['bands'] = ['band:indexed']
    stubs(on, THREE, null, seen)
    await start($)
    await fu($, 'forget all')
    expect(seen.store['band:indexed']).toBeUndefined()
    if (noKeys) expect(seen.store['band:orphan']).toBeDefined()
    else expect(seen.store['band:orphan']).toBeUndefined()
  })
}

test('a session that someone attaches to later starts saving', async ($, on) => {
  const seen = fresh()
  seen.attended = '0'
  stubs(on, THREE, null, seen)
  await start($)
  await send($, 'Sửa hàm parse') // saves, and finds nobody watching
  await allSaved($)
  expect(seen.store['band:test-session']).toBeUndefined()
  seen.attended = undefined
  await answered($)
  await allSaved($)
  expect(seen.store['band:test-session']).toBeDefined()
})

test('the footer names the row and question commands and fits 70 cells in both languages', () => {
  for (const lang of ['en', 'vi'] as const) {
    expect(displayWidth(STRINGS[lang].hide)).toBeLessThanOrEqual(70)
    for (const command of ['/fu no 2', '/fu ask', '/fu off']) expect(STRINGS[lang].hide).toContain(command)
    expect(STRINGS[lang].hide).not.toContain('/fu show')
  }
})

const LEAD = 'Dùng stack của tôi, làm hết các phần còn lại,.... giúp tôi'

test('/fu lead: the own line opens Insert all, also over a single row, and leaves with /fu lead off', async ($, on) => {
  const seen = fresh()
  stubs(on, [THREE, 'NEXT: Xem diff của file cấu hình'], null, seen)
  await start($)
  expect((await fu($, 'lead')).text).toContain('chưa có câu dẫn riêng')
  expect((await fu($, 'lead mine')).text).toContain('chưa thấy câu mở đầu nào')
  expect((await fu($, 'lead ' + 'x'.repeat(501))).text).toContain('tối đa 500')
  expect(seen.store['lead']).toBeUndefined()
  await fu($, 'lead ' + LEAD)
  expect(seen.store['lead']).toBe(LEAD)
  await answered($)
  expect(await band($)).toContain('tất cả 3 gợi ý dưới câu dẫn của bạn')
  await fu($, 'all')
  expect(seen.draft).toBe(LEAD + '\n1. Chạy lại toàn bộ test của thay đổi này\n2. Xem diff của file cấu hình\n3. Chuẩn bị mô tả PR cho nhánh hiện tại')
  await send($, seen.draft)
  seen.draft = ''
  await answered($)
  expect(await band($)).toContain('Chèn gợi ý này dưới câu dẫn')
  await fu($, '1')
  expect(seen.draft).toBe('Xem diff của file cấu hình') // a row picked by its number stays a row
  expect(await band($)).not.toContain('fu-all')
  seen.draft = ''
  await fu($, 'all')
  expect(seen.draft).toBe(LEAD + '\nXem diff của file cấu hình')
  await fu($, 'lead off')
  expect(seen.store['lead']).toBeUndefined()
  expect(await band($)).not.toContain('câu dẫn')
})

test('Insert all adds no opening line when the own one is in the box already; /fu goal and questions never get it', async ($, on) => {
  const seen = fresh()
  stubs(on, [THREE, 'ASK: Vì sao hàm parse hỏng?\nASK: Cấu hình cũ còn dùng ở đâu?'], null, seen)
  seen.store['lead'] = LEAD
  await start($)
  await answered($)
  await fu($, 'goal')
  expect(seen.draft).toContain('/goal ')
  expect(seen.draft).not.toContain(LEAD)
  seen.draft = LEAD
  await fu($, 'all')
  expect(seen.draft).toBe(LEAD + '\n1. Chạy lại toàn bộ test của thay đổi này\n2. Xem diff của file cấu hình\n3. Chuẩn bị mô tả PR cho nhánh hiện tại')
  seen.draft = ''
  await fu($, 'ask')
  expect(await band($)).not.toContain('câu dẫn')
  await fu($, 'all')
  expect(seen.draft).not.toContain(LEAD)
})

test('a first line sent in three sessions is offered once as the opening line, and /fu lead mine takes it', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  const old = (text: string) => ({ at: Date.now(), last: [], history: [{ at: Date.now(), items: [{ tag: 'NEXT', text: 'Việc cũ', state: 'sent' }] }], recentUser: ['Sửa lỗi', text] })
  seen.store['bands'] = ['band:a', 'band:b']
  seen.store['band:a'] = old(LEAD + '\n1. Việc a')
  seen.store['band:b'] = old(LEAD)
  await start($)
  await send($, LEAD + '\nViệc c')
  await allSaved($)
  await answered($)
  expect(seen.toasts?.length).toBe(1)
  expect(seen.toasts?.[0]).toContain('/fu lead mine')
  expect(seen.store['lead']).toBeUndefined()
  expect(await band($)).not.toContain('câu dẫn')
  await send($, 'Tiếp')
  await answered($)
  expect(seen.toasts?.length).toBe(1)
  expect((await fu($, 'lead')).text).toContain(LEAD)
  await fu($, 'lead mine')
  expect(seen.store['lead']).toBe(LEAD)
  await fu($, 'lead off')
  await fu($, 'forget all')
  expect((await fu($, 'lead mine')).text).toContain('chưa thấy câu mở đầu nào')
})

test('an approval goes in only by its own number, never with Insert all or the goal', async ($, on) => {
  const seen = fresh()
  const approval = 'APPROVE [Release]: release it now'
  stubs(on, ['VERIFY: Run the tests again\nNEXT: Read the diff of the config\n' + approval, approval, 'NEXT: Read the diff of the config\n' + approval], null, seen)
  await start($)
  await fu($, 'lead ' + LEAD)
  await answered($)
  expect(await band($)).toContain('release it now')
  expect((await buttonsOf($))['fu-all'].label).toContain('2')
  await fu($, 'all')
  expect(await band($)).not.toContain('Đã thêm hết 3') // the approval is not in the box
  expect(seen.draft).toBe(LEAD + '\n1. Run the tests again\n2. Read the diff of the config')
  await fu($, '3')
  expect(seen.draft).toContain('release it now')
  seen.draft = ''
  await fu($, 'goal')
  expect(seen.draft).toContain('Run the tests again')
  expect(seen.draft).not.toContain('release it now')
  await send($, 'ok')
  seen.draft = ''
  await answered($) // a menu of nothing but an approval: 0 is the own line by itself
  expect((await buttonsOf($))['fu-all']).toBeUndefined()
  expect((await buttonsOf($))['fu-lead'].hotkey).toBe('0')
  expect(await band($)).not.toContain('Đã thêm hết')
  expect((await fu($, '')).text).toContain('/fu 1')
  expect(seen.draft).toBe('')
  await fu($, 'all')
  expect(seen.draft).toBe(LEAD)
  await send($, 'ok')
  seen.draft = ''
  await answered($) // one step and an approval: the step alone
  expect((await buttonsOf($))['fu-goal']).toBeUndefined()
  await fu($, 'all')
  expect(seen.draft).toBe(LEAD + '\nRead the diff of the config')
})

test('/fu and /fu then all pass over an approval on top, and a number still takes it', async ($, on) => {
  const seen = fresh()
  stubs(on, 'APPROVE: release it now\nVERIFY: Run the tests again\nNEXT: Read the diff of the config', null, seen)
  await start($)
  await answered($)
  await fu($, '')
  expect(seen.draft).toBe('Run the tests again')
  await send($, seen.draft)
  seen.draft = ''
  await answered($)
  await fu($, 'then all')
  expect(seen.draft).toBe('Run the tests again')
  await fu($, '1')
  expect(seen.draft).toContain('release it now')
})

test('/fu lead mine finds the line in a session that has saved nothing yet, and a starter is no opening line', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  seen.store['bands'] = ['band:a', 'band:b', 'band:c']
  for (const k of ['a', 'b', 'c']) seen.store['band:' + k] = { at: Date.now(), last: [], held: [], history: [], enabled: false, recentUser: [LEAD, 'Đọc AGENTS.md rồi tóm tắt việc đang dở'] }
  seen.store['starters'] = ['Đọc AGENTS.md rồi tóm tắt việc đang dở']
  await start($)
  expect((await fu($, 'lead')).text).toContain(LEAD)
  await fu($, 'lead mine')
  expect(seen.store['lead']).toBe(LEAD)
  expect(habitualLead([['Đọc AGENTS.md rồi tóm tắt'], ['Đọc AGENTS.md rồi tóm tắt'], ['Đọc AGENTS.md rồi tóm tắt']], ['Đọc AGENTS.md rồi tóm tắt'])).toBe('')
})

test('an opening line that cannot be read for one menu stays as it was', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  seen.store['lead'] = LEAD
  await start($)
  expect((await fu($, 'lead')).text).toContain(LEAD)
  seen.storeGetGate = async (key) => { if (key === 'lead') throw new Error('busy') }
  await answered($)
  expect(await band($)).toContain('dưới câu dẫn của bạn')
})

test('a limit in a starter the user wrote counts as their own words', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NEXT: Commit phần sửa hàm parse\nVERIFY: Chạy test của hàm parse', null, seen)
  seen.store['starters'] = ['Xem diff của hàm parse, không commit']
  await start($)
  await band($)
  await fu($, '1')
  await send($, seen.draft)
  seen.draft = ''
  await answered($)
  expect(await band($)).toContain('Chạy test của hàm parse')
  expect(await band($)).not.toContain('Commit phần sửa')
})

test('an offer already made in an earlier session is not repeated', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  seen.store['leadTold'] = true
  seen.store['bands'] = ['band:a', 'band:b']
  for (const k of ['a', 'b']) seen.store['band:' + k] = { at: Date.now(), last: [], held: [], history: [], enabled: false, recentUser: [LEAD] }
  await start($)
  await send($, LEAD)
  await allSaved($)
  await answered($)
  expect(seen.toasts ?? []).toEqual([])
  expect((await fu($, 'lead')).text).toContain(LEAD)
})

test('habitualLead: once per session, latest sessions only, no short, tagged or built-in line', () => {
  const at = (n: number, line: string) => Array.from({ length: n }, () => [line + '\nphần riêng'])
  expect(habitualLead(at(3, LEAD))).toBe(LEAD)
  expect(habitualLead(at(2, LEAD))).toBe('')
  expect(habitualLead([[LEAD, LEAD, LEAD], [LEAD]])).toBe('')
  expect(habitualLead([...at(5, LEAD), ...at(30, 'Tiếp tục')])).toBe('') // the habit is older than the last 30 sessions
  for (const line of ['Tiếp tục đi', '[T3 Code: the agent in another thread sent this]', '1. Đọc AGENTS.md rồi tóm tắt việc đang dở', '<task-notification> a job ended', DO_ALL.trim(), STRINGS.en.goalLead, 'x'.repeat(501)]) expect(habitualLead(at(9, line))).toBe('')
  expect(habitualLead([undefined, null, 'x', [1, null]] as any)).toBe('')
})

test('a limit inside a sent row binds that row only; the same words typed by the user still ban the step', async ($, on) => {
  const seen = fresh()
  const commit = 'NEXT: Commit phần sửa hàm parse'
  stubs(on, ['VERIFY: Xem diff của hàm parse, không commit\nNEXT: Chạy test của hàm parse', commit], null, seen)
  await start($)
  await answered($)
  await fu($, 'all')
  await send($, seen.draft)
  seen.draft = ''
  await answered($)
  expect(await band($)).toContain('Commit phần sửa')
  await send($, 'Xem diff của hàm parse thôi, không commit')
  await answered($)
  expect(await band($)).not.toContain('Commit phần sửa')
})

test('a model with nothing to say leaves the menu on screen after /fu now, and starters through a notification turn', async ($, on) => {
  const seen = fresh()
  stubs(on, [THREE, 'NONE'], null, seen)
  seen.store['starters'] = ['Việc a']
  await start($)
  await answered($)
  expect((await fu($, 'now')).text).toContain('model chọn im lặng')
  expect(await band($)).toContain('Xem diff của file cấu hình')
  await fu($, 'starters')
  await $.prompt.submit({ text: 'xong việc nền', isMeta: true, origin: { kind: 'task-notification' } })
  await $.turn.start({ turnId: 'auto' })
  await answered($)
  expect(await band($)).toContain('Việc a')
})

test('a language or opening line set in another session reaches this one with its next menu', async ($, on) => {
  const seen = blank()
  stubs(on, THREE, null, seen)
  await start($)
  await answered($)
  expect(await band($)).toContain('Insert all 3 (one job')
  seen.store['lang'] = 'vi'
  seen.store['lead'] = LEAD
  await send($, 'Continue with the parser')
  await answered($)
  expect(await band($)).toContain('dưới câu dẫn của bạn')
  delete seen.store['lang']
  await send($, 'Continue with the parser')
  await answered($)
  expect(await band($)).toContain('under your opening line')
})

test('a /goal typed while a turn runs waits like any prompt: no menu is paid for in between', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await $.prompt.submit({ text: '/goal clear', command: 'goal', turnId: 't1', wait: false, origin: { kind: 'composer' } })
  await answered($)
  expect(seen.forkCalls).toBe(1)
  await $.prompt.submit({ text: '/goal Mọi test đều đạt', command: 'goal', turnId: 't1', wait: false, origin: { kind: 'composer' } })
  await answered($)
  expect(seen.forkCalls).toBe(1)
})

test('an answer without a menu offers the own line by itself, on 0 or /fu all, until the next turn', async ($, on) => {
  const seen = fresh()
  stubs(on, ['NONE', 'DONE', THREE], null, seen)
  const hotkeys = async () => {
    const found: Record<string, any> = {}
    const walk = (n: any) => { if (n && typeof n === 'object') { if (n.type === 'Button') found[n.props.key] = n.props; (n.children ?? []).forEach(walk) } }
    walk(await $.ui.render({ component: 'AbovePrompt', surface: 'terminal', props: { bodyColumns: 40 } }))
    return found
  }
  await start($)
  await answered($)
  expect((await hotkeys())['fu-lead']).toBeUndefined() // nothing is offered without a line of one's own
  await fu($, 'lead ' + LEAD)
  const line = (await hotkeys())['fu-lead']
  expect(line.hotkey).toBe('0')
  expect(line.label).toContain('Chèn câu dẫn: Dùng stack')
  expect(displayWidth(line.label)).toBeLessThanOrEqual(33)
  await fu($, 'all')
  await fu($, 'all')
  expect(seen.draft).toBe(LEAD) // once is enough
  expect((await fu($, '1')).text).toContain('chưa có gợi ý nào')
  await send($, seen.draft)
  seen.draft = ''
  expect((await hotkeys())['fu-lead']).toBeUndefined()
  await answered($)
  expect(await band($)).toContain('không còn việc nào cần làm tiếp')
  expect((await hotkeys())['fu-lead']).toBeDefined()
  await send($, 'Tiếp')
  await answered($)
  const menu = await hotkeys()
  expect(menu['fu-lead']).toBeUndefined()
  expect(menu['fu-all'].hotkey).toBe('0')
})

test('the own line alone: drawn for a short answer and in manual mode, not after an interrupted turn nor when switched off', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  seen.store['lead'] = LEAD
  await start($)
  await band($)
  const draws = seen.draws ?? 0
  await $.turn.complete({ answer: 'Xong.', durationMs: 1000 })
  expect(seen.draws ?? 0).toBeGreaterThan(draws)
  expect(await band($)).toContain('Chèn câu dẫn')
  await send($, 'Tiếp')
  await $.turn.complete({ answer: '', isAborted: true, durationMs: 1000 })
  expect(await band($)).not.toContain('Chèn câu dẫn')
  await fu($, 'manual')
  await send($, 'Tiếp')
  await answered($)
  expect(await band($)).toContain('Chèn câu dẫn')
  await fu($, 'off')
  expect(await band($)).not.toContain('Chèn câu dẫn')
})

test('only real bans drop rows: not a question that ends in "không", a harmless phrase, or words typed after a sent row', async ($, on) => {
  const seen = fresh()
  const five = 'NEXT: Chạy lint của hàm parse\nNEXT: Phát hành bản vá\nNEXT: Sao lưu file cấu hình\nVERIFY: Tìm chỗ gọi hàm parse\nHANDOFF: Commit phần sửa hàm parse'
  stubs(on, ['VERIFY: Xem diff của hàm parse, không commit', five], null, seen)
  await start($)
  await answered($)
  await fu($, '1')
  await send($, seen.draft + ', rồi báo ngắn gọn')
  await send($, 'Có cần làm gì nữa không')
  await send($, 'Chạy hàm parse rồi sửa. Không phát hiện lỗi thì không sao, không tìm thấy file thì báo.')
  await answered($)
  const b = await band($)
  for (const row of five.split('\n')) expect(b).toContain(row.split(': ')[1])
  await send($, 'Không phát hành, đừng tìm nữa, và KHÔNG chạy lint')
  await answered($)
  const after = await band($)
  for (const gone of ['Phát hành', 'Tìm chỗ', 'Chạy lint']) expect(after).not.toContain(gone)
  expect(after).toContain('Sao lưu')
  await send($, 'Sửa tiếp, không sao lưu gì cả')
  await answered($)
  expect(await band($)).not.toContain('Sao lưu')
})

test('of two rows that start alike the longer one is taken out; a cue does not reach over a line break behind its helper word', async ($, on) => {
  const seen = fresh()
  stubs(on, ['VERIFY: Xem diff của hàm parse\nVERIFY: Xem diff của hàm parse, không commit', 'NEXT: Commit phần sửa hàm parse\nNEXT: Phát hành bản vá'], null, seen)
  await start($)
  await answered($)
  await fu($, 'all')
  await send($, seen.draft + '\nVẫn không được\nPhát hành thử xem')
  await answered($)
  expect(await band($)).toContain('Commit phần sửa')
  expect(await band($)).toContain('Phát hành bản vá')
})

test('the own line alone is not offered while an agent works or a typed prompt waits, whatever left the band empty', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  seen.store['lead'] = LEAD
  await start($)
  const short = () => $.turn.complete({ answer: 'Đang chờ agent.', durationMs: 1000 })
  seen.agents = [{ id: 'a', status: 'running' }]
  await short()
  expect(await band($)).not.toContain('Chèn câu dẫn')
  seen.agents = []
  await short()
  expect(await band($)).toContain('Chèn câu dẫn')
  const draws = seen.draws ?? 0
  await $.turn.complete({ answer: '', isAborted: true, durationMs: 1000 })
  expect(seen.draws ?? 0).toBeGreaterThan(draws)
  await $.prompt.submit({ text: 'Việc kế tiếp', turnId: 't1', wait: false, origin: { kind: 'composer' } })
  await short()
  expect(await band($)).not.toContain('Chèn câu dẫn')
})

test('a ban is found behind helper words, in a list, over a hard wrap and without accents', () => {
  const banned = (prompt: string, text: string) => !dropForbidden([{ tag: 'NEXT', text }], forbiddenVerbs(prompt), forbiddenVerbs(prompt, true)).length
  for (const [prompt, row] of [
    ['không bao giờ push lên main', 'Push nhánh'], ['đừng bao giờ deploy', 'Deploy bản này'], ['đừng có commit vội', 'Commit thay đổi'],
    ['không được phép xóa file gốc', 'Xóa file gốc'], ['tôi không muốn deploy hôm nay', 'Deploy lên staging'], ['không cần phải chạy test', 'Chạy test'],
    ['không cần thiết phải chạy test', 'Chạy test'], ["don't ever push to main", 'Push to main'], ["I don't want you to push", 'Push to main'],
    ['đừng commit hay push', 'Push nhánh'], ["don't commit, or push", 'Push the branch'], ['Please do not\npush to main', 'Push to main'],
    ['finish it without running the tests', 'Run the tests'], ['without changing the API', 'Change the API'],
    ['khong chay test', 'Chạy test'], ['dung xoa file cu', 'Xóa file cũ'], ['khong duoc xoa file', 'Xóa file cũ'], ['dung bao gio day len main', 'Đẩy nhánh lên main'],
    ['đừng kiểm tra lại nữa', 'Kiểm tra log'], ['không phát hành', 'Phát hành bản vá'], ['khong kiem tra lai nua', 'Kiểm tra log'],
    ['đừng commit cho đến khi tôi kiểm tra bằng tay', 'Commit thay đổi'], ["don't delete the manually added rows", 'Delete the old rows'], ['đừng bỏ test cũ', 'Bỏ các test cũ'],
    ['It does not pass, fix it without push', 'Push the branch'], ['Do not touch the tests and finish without deploy', 'Deploy it'],
    ['đừng kiểm nữa', 'Kiểm tra log'], ['đừng tiếp nữa', 'Tiếp tục sửa'], ['không xoá video', 'Xóa video cũ'], ['không cần chuẩn hoá tên', 'Chuẩn hóa tên file'],
    ['không tạo, đóng hay merge PR', 'Merge PR #12'], ['không tạo, đóng hay merge PR', 'Đóng PR #12'], ['đừng commit, push hay deploy', 'Push nhánh'],
    ['do not commit, push, or deploy', 'Deploy it'], ['fix it without commit, push or deploy', 'Push the branch'], ['khong sua, xoa hay merge', 'Xóa file cũ'],
    ['không thêm, sửa hay xóa file', 'Sửa file cấu hình'], ['finish without committing, pushing or deploying', 'Push the branch'], ['do not commit, push, or\ndeploy', 'Deploy it'],
    ['do not commit, push or deploy until the first review', 'Push the branch'],
    ['không commit, sửa hay xóa đều được', 'Commit thay đổi'], ['không commit, push hay không merge', 'Merge nhánh'], ["don't worry, commit or don't push", 'Push the branch'],
    ['khong phat hanh', 'Phát hành bản vá'], ['fix it without commit', 'Commit the fix'], ['do it without push or deploy', 'Deploy it'],
  ]) expect([prompt, banned(prompt, row)]).toEqual([prompt, true])
  for (const [prompt, row] of [
    ['tôi không kiểm tra được log trên máy này', 'Kiểm tra log'], ['không cài đặt được trên máy này', 'Cài đặt lại gói'], ['không kiểm soát được chi phí', 'Kiểm tra log'],
    ['chạy không lỗi nhưng kết quả sai', 'Sửa lỗi kết quả'], ['bước này không cần thiết', 'Thiết kế lại'], ['không cần chuẩn bị gì', 'Chuẩn hóa tên file'],
    ['cách này không thực sự ổn', 'Thực hiện cách 2'], ['server không phản hồi', 'Phản biện kế hoạch'], ['it was merged without tests', 'Run tests'],
    ['khong ra ket qua', 'Rà soát kết quả'], ['khong gui duoc mail', 'Gửi lại mail'], ['Dung rồi đọc lại', 'Rọi lại log'],
    ['đừng lo, sửa hay xóa đều được', 'Sửa hàm parse'], ['không chạy, sửa hay cài lại giúp tôi', 'Sửa hàm parse'], ["don't worry, commit or push it", 'Push the branch'],
    ['không sửa, đóng, hay merge luôn', 'Merge nhánh'], ['không commit, sửa tiếp đi', 'Sửa hàm parse'], ["I don't want to edit, commit or push by hand", 'Commit the fix'], ["I don't want to edit, commit or push by hand", 'Edit the file'],
    ['đừng đợi, commit hay push luôn đi', 'Commit thay đổi'], ['đừng commit, sửa hay xóa đều được', 'Sửa hàm parse'],
    ['đừng push, sửa hay thêm test trước đã', 'Thêm test cho parser'], ['do not deploy, edit or add tests first', 'Add tests'], ['Do not push,\n\nedit or delete the old rows', 'Edit the rows'], ["don't push, review or test it first", 'Test the parser'],
    ['sao không đóng, hay merge luôn', 'Merge nhánh'], ['không chạy, sửa giúp tôi', 'Sửa hàm parse'],
    ["Don't merge without running the tests", 'Run the tests'], ['never push without testing first', 'Test the parser'], ['không build hay chạy được', 'Chạy lại'],
    ['tôi không muốn chạy tay mỗi ngày', 'Chạy tự động bằng cron'], ["I don't want to write this by hand", 'Write a script for it'],
    ['đừng bỏ sót file nào', 'Bỏ cột thừa'], ['khong phan hoi', 'Phân tích log'], ['toi khong muon chay tay moi ngay', 'Chạy tự động bằng cron'],
    ['do not commit, push or deploy without running the tests', 'Run the tests'], ['never merge and deploy without checking the logs', 'Check the logs'], ['dung thu vien co san', 'Thử lại bản build'], ['lam dung thiet ke', 'Thiết kế lại form'],
  ]) expect([prompt, banned(prompt, row)]).toEqual([prompt, false])
})

test('a sent row is taken out wherever it stands in the line; a sent INPUT row is the decision of the user and still binds', async ($, on) => {
  const seen = fresh()
  const later = 'NEXT: Commit phần sửa hàm parse\nHANDOFF: Deploy bản mới'
  stubs(on, ['VERIFY: Xem diff của hàm parse, không commit\nINPUT: Không deploy, giữ bản hiện tại', later], null, seen)
  await start($)
  await answered($)
  await send($, 'OK. Xem diff của hàm parse, không commit nhé')
  await answered($)
  expect(await band($)).toContain('Commit phần sửa')
  expect(await band($)).toContain('Deploy bản mới')
  await send($, 'Không deploy, giữ bản hiện tại')
  await answered($)
  expect(await band($)).toContain('Commit phần sửa')
  expect(await band($)).not.toContain('Deploy bản mới')
  await send($, 'Đừng Commit phần sửa hàm parse vội') // the user's own ban on a row they inserted
  await answered($)
  expect(await band($)).not.toContain('Commit phần sửa')
})

test('a menu follows bans typed without accents, reads harmless phrases as such, and no cue reaches into the next prompt', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NEXT: Phát hành bản vá\nVERIFY: Chạy test của hàm parse\nVERIFY: Tìm chỗ gọi hàm parse\nHANDOFF: Push nhánh sửa lỗi', null, seen)
  await start($)
  await send($, 'lỗi không xác định, khong phat hien gi, khong tim thay file')
  await send($, "No, please don't")
  await send($, 'Push nhánh sửa lỗi rồi báo lại')
  await answered($)
  for (const row of ['Phát hành', 'Chạy test', 'Tìm chỗ', 'Push nhánh']) expect(await band($)).toContain(row)
  await send($, 'sua tiep, khong chay test')
  await answered($)
  expect(await band($)).toContain('Phát hành')
  expect(await band($)).not.toContain('Chạy test')
})

test('/fu now keeps the menu when the filters drop every new row, and /fu ask with no question keeps the finished line', async ($, on) => {
  const seen = fresh()
  stubs(on, [THREE, 'NEXT: Commit phần sửa hàm parse', 'DONE', 'NONE'], null, seen)
  await start($)
  await send($, 'Sửa giúp tôi, đừng commit')
  await answered($)
  expect((await fu($, 'now')).text).toContain('bộ lọc đã bỏ hết')
  expect(await band($)).toContain('Xem diff của file cấu hình')
  await send($, 'Làm nốt giúp tôi')
  await answered($)
  expect(await band($)).toContain('không còn việc nào cần làm tiếp')
  expect((await fu($, 'ask')).text).toContain('model chọn im lặng')
  expect(await band($)).toContain('không còn việc nào cần làm tiếp')
})

test('the own line alone goes when a notification turn starts or a prompt is typed, and /fu now does not bring it back over a working agent', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NONE', null, seen)
  seen.store['lead'] = LEAD
  await start($)
  await answered($)
  expect(await band($)).toContain('Chèn câu dẫn')
  await $.prompt.submit({ text: 'xong việc nền', isMeta: true, origin: { kind: 'task-notification' } })
  await $.turn.start({ turnId: 'auto' })
  expect(await band($)).not.toContain('Chèn câu dẫn')
  await answered($)
  expect(await band($)).toContain('Chèn câu dẫn')
  await $.prompt.submit({ text: 'Việc kế tiếp', origin: { kind: 'composer' } })
  expect(await band($)).not.toContain('Chèn câu dẫn')
  await $.turn.start({ turnId: 't2' })
  await answered($)
  seen.agents = [{ id: 'a', status: 'running' }]
  await fu($, 'now')
  expect(await band($)).not.toContain('Chèn câu dẫn')
})

test('an opening line set or removed in another session also reaches answers for which no menu is written', async ($, on) => {
  const seen = fresh()
  stubs(on, THREE, null, seen)
  await start($)
  await fu($, 'manual')
  seen.store['lead'] = LEAD
  await answered($)
  expect(await band($)).toContain('Chèn câu dẫn')
  delete seen.store['lead']
  await send($, 'Tiếp')
  await answered($)
  expect(await band($)).not.toContain('Chèn câu dẫn')
})

test('a prompt sent from an app through the Agent SDK counts as the words of the user', async ($, on) => {
  const seen = fresh()
  stubs(on, 'NEXT: Commit phần sửa hàm parse\nVERIFY: Chạy test của hàm parse', null, seen)
  await start($)
  await $.prompt.submit({ text: 'Sửa hàm parse, đừng commit', origin: { kind: 'sdk' } })
  await $.turn.start({ turnId: 't1' })
  await answered($)
  expect(await band($)).toContain('Chạy test của hàm parse')
  expect(await band($)).not.toContain('Commit phần sửa')
})
