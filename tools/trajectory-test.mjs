import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createTranslationEngine } from '../lib/engine.js'
import { DEFAULT_CONFIG } from '../lib/config.js'

class Element {
  attributes = new Map()
  children = []
  parentElement = null
  events = new Map()
  className = ''

  getAttribute(name) { return this.attributes.get(name) ?? null }
  setAttribute(name, value) { this.attributes.set(name, value) }
  removeAttribute(name) { this.attributes.delete(name) }
  hasAttribute(name) { return this.attributes.has(name) }
  addEventListener(name, listener) { this.events.set(name, listener) }
  click() { this.events.get('click')?.() }
  append(...elements) {
    for (const element of elements) {
      this.children.push(element)
      element.parentElement = this
    }
  }
  insertSibling(element, offset) {
    const parent = this.parentElement
    parent.children.splice(parent.children.indexOf(this) + offset, 0, element)
    element.parentElement = parent
  }
  before(element) { this.insertSibling(element, 0) }
  after(element) { this.insertSibling(element, 1) }
  remove() {
    const parent = this.parentElement
    parent.children.splice(parent.children.indexOf(this), 1)
    this.parentElement = null
  }
}

const client = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8').replace(
  '    return module.exports\n',
  '    return { createTrajectoryTranslation, trajectoryContextParts, translator, requestTranslation, beginErrorTranslation, errorTranslationTarget }\n',
)
const pending = []
const document = { createElement: () => new Element(), panels: [], querySelectorAll() { return this.panels } }
let api
runInNewContext(client, {
  window: { __ModuleLoader__: { load({ factory }) {
    api = factory(() => ({ createElement: (type, props) => ({ type, props }) }))
  } } },
  document,
  fetch(url, options) {
    assert.equal(url, '/dsh-session-translator/translate')
    return new Promise(resolve => pending.push({
      body: JSON.parse(options.body),
      finish: (payload) => resolve({ ok: true, json: () => Promise.resolve({ ok: true, ...payload }) }),
    }))
  },
})
api.translator.config = { ...DEFAULT_CONFIG, enabled: true, targetLanguage: 'zh-CN' }
const text = [
  '<system-reminder>', 'Available skills:', '- `workspace-search`: Search project files.',
  '```powershell', 'Get-Item C:\\files', '```', '</system-reminder>',
].join('\n')
const parts = api.trajectoryContextParts(text, 500)
assert.equal(parts.map(part => part.original).join(''), text)
assert.deepEqual(Array.from(parts.filter(part => part.core), part => part.core), ['Available skills:', ': Search project files.'])
assert.equal(api.trajectoryContextParts('```js\nrunner.run()', 500).some(part => part.core !== ''), false)
const longerClosingFence = '```js\nrunner.run()\n````\nContinue reading here.'
assert.deepEqual(Array.from(api.trajectoryContextParts(longerClosingFence, 500).filter(part => part.core), part => part.core),
  ['Continue reading here.'])
assert.equal(api.trajectoryContextParts('é'.repeat(1100), 500).every(part => part.core.length <= 500), true)

const records = new Map([
  ['session-A', [
    { kind: 'context', seq: 7, content: [{ type: 'text', text: 'First fixture text.' }, { type: 'file', name: 'private.txt' }] },
    { kind: 'context', seq: 8, content: [{ type: 'text', text: 'Second fixture text.' }] },
  ]],
  ['session-B', [{ kind: 'context', seq: 7, content: [{ type: 'text', text: 'First fixture text.' }] }]],
])
const schemas = new Map([
  ['glob-call', { name: 'glob', description: 'Find files by path pattern.', parameters: { properties: { pattern: { description: 'An actual glob pattern.' } } } }],
  ['nested-call', { name: 'read', description: 'Read a file.', parameters: {} }],
])
const session = new Element()
const split = new Element()
const aside = new Element()
const panel = new Element()
const original = new Element()
const row = new Element()
document.panels = [panel]
session.append(split)
split.append(aside)
aside.append(panel)
panel.append(original)
panel.setAttribute('aria-labelledby', 'trajectory-detail-overview')
panel.closest = () => session
panel.querySelectorAll = () => panel.children
split.querySelector = () => row
function select(sessionId, identity, kind = 'context', keyType = 'seq') {
  session.setAttribute('data-conversation-session', sessionId)
  row.setAttribute('data-kind', kind)
  row.setAttribute('data-trajectory-row-key', encodeURIComponent([kind, keyType, identity].join('\x00')))
}
function toolbar() { return aside.children.find(element => element.hasAttribute('data-dsh-context-translation-toolbar')) }
function translated() { return panel.children.find(element => element.hasAttribute('data-dsh-context-translation')) }
const adapter = api.createTrajectoryTranslation(() => ({
  binding(id) { return { target: () => ({ getSnapshot: () => ({ eventNodes: records.get(id), callSchemas: schemas }) }) } },
}), { $$typeof: Symbol.for('react.memo'), type: () => {} }, (element) => ({
  render(node) { element.props = node.props },
  unmount() { delete element.props },
}))
const nextTurn = () => new Promise(resolve => setImmediate(resolve))
select('session-A', 7)
adapter.sync()
assert.equal(toolbar().children[0].textContent, '翻译')
assert.equal(pending.length, 0)
toolbar().children[0].click()
assert.deepEqual(pending[0].body, { text: 'First fixture text.', sessionKey: 'session-A', mode: 'context' })
assert.equal(toolbar().children[0].disabled, true)
select('session-B', 7)
adapter.sync()
toolbar().children[0].click()
assert.equal(pending[1].body.sessionKey, 'session-B')
pending[0].finish({ translation: '甲会话译文' })
await nextTurn()
assert.equal(translated(), undefined, 'late translation must not reach a second session')
pending[1].finish({ translation: '乙会话译文' })
await nextTurn()
assert.equal(translated().props.text, '乙会话译文')
assert.equal(original.hasAttribute('data-dsh-session-translator-context-original'), true)
toolbar().children[0].click()
assert.equal(translated(), undefined)
assert.equal(original.hasAttribute('data-dsh-session-translator-context-original'), false)
assert.equal(toolbar().children[0].textContent, '查看译文')
panel.setAttribute('aria-labelledby', 'trajectory-detail-rendered')
toolbar().children[0].click()
assert.equal(translated().props.text, '乙会话译文')
assert.equal(pending.length, 2)
panel.setAttribute('aria-labelledby', 'trajectory-detail-raw')
adapter.sync()
assert.equal(toolbar(), undefined)
assert.equal(translated(), undefined)
panel.setAttribute('aria-labelledby', 'trajectory-detail-overview')
select('session-A', 8)
adapter.sync()
toolbar().children[0].click()
pending[2].finish({ translation: '残缺译文', failedChunks: 1 })
await nextTurn()
assert.equal(translated(), undefined)
assert.equal(toolbar().children[0].textContent, '重试')
toolbar().children[0].click()
assert.equal(pending[3].body.force, true)
pending[3].finish({ translation: '完整译文' })
await nextTurn()
assert.equal(translated().props.text, '完整译文')
select('session-A', 8, 'tool')
adapter.sync()
assert.equal(toolbar(), undefined)
assert.equal(original.hasAttribute('data-dsh-session-translator-context-original'), false)

const description = new Element()
description.textContent = schemas.get('glob-call').description
const parameterTree = new Element()
parameterTree.textContent = schemas.get('glob-call').parameters.properties.pattern.description
panel.append(description, parameterTree)
panel.querySelectorAll = (selector) => selector.includes('_schemaDescription') ? [description] : [original]
select('session-A', 'glob-call', 'tool', 'call')
adapter.sync()
assert.equal(toolbar().children[0].textContent, '翻译说明')
assert.equal(pending.length, 4)
toolbar().children[0].click()
assert.deepEqual(pending[4].body, { text: description.textContent, sessionKey: 'session-A', mode: 'context' })
panel.setAttribute('aria-labelledby', 'trajectory-detail-schema')
adapter.sync()
pending[4].finish({ translation: '按路径模式查找文件。' })
await nextTurn()
assert.equal(translated().textContent, '按路径模式查找文件。')
assert.equal(parameterTree.textContent, 'An actual glob pattern.')
assert.equal(parameterTree.hasAttribute('data-dsh-session-translator-context-original'), false)
toolbar().children[0].click()
assert.equal(description.hasAttribute('data-dsh-session-translator-context-original'), false)
assert.equal(translated(), undefined)
panel.setAttribute('aria-labelledby', 'trajectory-detail-overview')
adapter.sync()
assert.equal(toolbar().children[0].textContent, '查看译文')
toolbar().children[0].click()
assert.equal(translated().textContent, '按路径模式查找文件。')
assert.equal(pending.length, 5, 'overview and Schema share the completed translation')
select('session-A', 'nested-call', 'subtool', 'call')
adapter.sync()
assert.equal(toolbar(), undefined, 'a stale description does not match the selected tool call')
description.textContent = 'Read a file.'
adapter.sync()
assert.equal(toolbar().children[0].textContent, '翻译说明')
panel.setAttribute('aria-labelledby', 'trajectory-detail-output')
adapter.sync()
assert.equal(toolbar(), undefined)
panel.setAttribute('aria-labelledby', 'trajectory-detail-overview')
select('session-A', 7)
adapter.sync()
assert.equal(translated().props.text, '甲会话译文')
adapter.dispose()
assert.equal(toolbar(), undefined)
assert.equal(translated(), undefined)

const entry = pending.length
const requestText = 'Shared translation request fixture.'
const normal = api.requestTranslation(requestText, { sessionKey: 'session-A' })
const duplicate = api.requestTranslation(requestText, { sessionKey: 'session-A' })
const otherSession = api.requestTranslation(requestText, { sessionKey: 'session-B' })
const retry = api.requestTranslation(requestText, { sessionKey: 'session-A', force: true })
const context = api.requestTranslation(requestText, { sessionKey: 'session-A', mode: 'context' })
const draft = { provider: 'mock', model: 'draft-fixture', targetLanguage: 'ja' }
const trial = api.requestTranslation(requestText, { sessionKey: 'session-A', force: true, config: draft })
assert.equal(normal, duplicate)
assert.deepEqual(pending.slice(entry).map(request => request.body), [
  { text: requestText, sessionKey: 'session-A' },
  { text: requestText, sessionKey: 'session-B' },
  { text: requestText, sessionKey: 'session-A', force: true },
  { text: requestText, sessionKey: 'session-A', mode: 'context' },
  { text: requestText, sessionKey: '', force: true, config: draft },
])
pending.slice(entry).forEach(request => request.finish({ translation: '测试译文' }))
await Promise.all([normal, otherSession, retry, context, trial])

const errorRow = new Element()
errorRow.closest = () => session
const errorMessage = { textContent: 'The first provider failed.' }
errorRow.querySelector = () => errorMessage
const errorPanel = { dataset: {}, isConnected: true, previousElementSibling: errorRow }
const errorParts = new Map(['body', 'meta', 'status', 'error'].map(role => [role, new Element()]))
errorPanel.querySelector = selector => errorParts.get(/\[data-role="([^"]+)"\]/.exec(selector)?.[1]) ?? null
const errorEntry = pending.length
const originalError = errorMessage.textContent
api.beginErrorTranslation(errorPanel, originalError, api.errorTranslationTarget(errorRow, originalError))
assert.equal(pending[errorEntry].body.sessionKey, 'session-A')
errorMessage.textContent = 'The second provider failed.'
pending[errorEntry].finish({ translation: '过期的报错翻译' })
await nextTurn()
assert.equal(errorParts.get('body').hidden, true, 'a reused row must reject a stale response before reconciliation')
const nextError = errorMessage.textContent
api.beginErrorTranslation(errorPanel, nextError, api.errorTranslationTarget(errorRow, nextError))
pending[errorEntry + 1].finish({ translation: '当前的报错翻译' })
await nextTurn()
assert.equal(errorParts.get('body').textContent, '当前的报错翻译')
assert.equal(errorParts.get('body').hidden, false)

const calls = []
const engine = createTranslationEngine({
  getConfig: () => DEFAULT_CONFIG,
  getRoute: () => ({ provider: 'mock', model: 'fixture', source: 'override' }),
  getLlm: () => ({ async *stream(request) {
    calls.push(request)
    yield { type: 'text-delta', text: '译文' }
  } }),
  log: () => {},
})
const engineText = 'Synthetic context record written in English.'
await engine.translate(engineText)
await engine.translate(engineText, { contextMode: true })
await engine.translate(engineText, { contextMode: true })
assert.equal(calls.length, 2, 'context and reasoning must have distinct engine cache entries')
assert.match(calls[1].system, /待翻译的原文/)
console.log('Trajectory, unified requests, stale error results, lifecycle, and cache checks passed')
