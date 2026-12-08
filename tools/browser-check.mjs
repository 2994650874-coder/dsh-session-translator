/**
 * dsh-session-translator — browser check.
 *
 * Loads the real `lib/client.js` in headless Chrome against fixture pages, with
 * a stub of the plugin's own routes. It asserts on the DOM Chrome prints back:
 *
 *   - the reasoning body slot is registered (replaces the official default)
 *   - its inject face exposes a `translate` callback bound to the session
 *   - rendering the slot component shows the original first, then the
 *     translation, and the "view original / view translation" toggle switches
 *     between them
 *   - the host content factory receives the display text (translation or
 *     original) with a localized markdown label set
 *   - the settings section mounts and renders its controls
 *   - the model dropdown still lists every candidate without squashing rows
 *
 * Run: node tools/browser-check.mjs [--chrome <path>]
 */
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

const chromeFlag = process.argv.indexOf('--chrome')
const CHROME_CANDIDATES = [
  chromeFlag === -1 ? undefined : process.argv[chromeFlag + 1],
  'D:\\百分\\CentBrowser\\Application\\chrome.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter((value) => typeof value === 'string' && value !== '')

const chrome = CHROME_CANDIDATES.find((candidate) => existsSync(candidate))
if (chrome === undefined) {
  process.stdout.write('no Chrome/Edge found; skipping the browser check\n')
  process.exit(0)
}

// [PATCH 2026-10-19 portable-react-umd] 按优先级解析 React UMD：显式参数 →
// 本机 DSH profile → 常见全局路径 → 临时目录缓存 → 联网拉取，全失败才跳过。
const firstExisting = (candidates) => candidates.find((candidate) => existsSync(candidate))

function dshProfileReactCandidates() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const react = []
  const reactDom = []
  for (const profile of ['desktop', 'web']) {
    const nm = join(home, 'profiles', profile, 'node_modules')
    for (const file of ['react.development.js', 'react.production.min.js']) {
      react.push(join(nm, 'react', 'umd', file))
    }
    for (const file of ['react-dom.development.js', 'react-dom.production.min.js']) {
      reactDom.push(join(nm, 'react-dom', 'umd', file))
    }
  }
  return { react, reactDom }
}

const profileUmd = dshProfileReactCandidates()

const REACT_UMD = [
  ...(process.env.COT_EN2CN_REACT ? [process.env.COT_EN2CN_REACT] : []),
  ...profileUmd.react,
  '/usr/lib/node_modules/react/umd/react.development.js',
  '/usr/local/lib/node_modules/react/umd/react.development.js',
]
const REACT_DOM_UMD = [
  ...(process.env.COT_EN2CN_REACT_DOM ? [process.env.COT_EN2CN_REACT_DOM] : []),
  ...profileUmd.reactDom,
  '/usr/lib/node_modules/react-dom/umd/react-dom.development.js',
  '/usr/local/lib/node_modules/react-dom/umd/react-dom.development.js',
]

async function fetchUmd(dir, name, url) {
  const target = join(dir, name)
  if (existsSync(target)) return target
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) })
    if (!res.ok) return undefined
    writeFileSync(target, await res.text(), 'utf8')
    return target
  } catch {
    return undefined
  }
}

let reactFile = firstExisting(REACT_UMD)
let reactDomFile = firstExisting(REACT_DOM_UMD)
if (reactFile === undefined || reactDomFile === undefined) {
  const umdCache = mkdtempSync(join(tmpdir(), 'session-translator-react-'))
  if (reactFile === undefined) {
    reactFile = await fetchUmd(umdCache, 'react.development.js', 'https://unpkg.com/react@18/umd/react.development.js')
  }
  if (reactDomFile === undefined) {
    reactDomFile = await fetchUmd(umdCache, 'react-dom.development.js', 'https://unpkg.com/react-dom@18/umd/react-dom.development.js')
  }
  if (reactFile !== undefined && reactDomFile !== undefined) {
    process.stdout.write(`react UMD: fetched to ${umdCache}\n`)
  } else {
    process.stdout.write('react UMD: not found locally and the CDN fetch failed\n')
  }
}

// ------------------------------------------------------------------ stub host

const REASONING_A = 'I should check whether the settings service is even mounted before calling register on it.'

// [PATCH 2026-10-19 dropdown-row-squash] 模型下拉的回归样本：真机上
// workbuddy-ai 注册了 12 个模型，正是"候选总高超过 maxHeight 260px → flex
// 压缩每一行 → overflow:hidden 裁掉下半截"的触发条件。
const SQUASH_MODELS = [
  'claude-sonnet-4-5-20250929',
  'claude-opus-4-1-20250805',
  'claude-haiku-4-5-20251001',
  'gpt-5-2025-08-07',
  'gpt-5-mini-2025-08-07',
  'gemini-2-5-pro',
  'gemini-2-5-flash',
  'deepseek-v3-1',
  'deepseek-r1-0528',
  'qwen3-max',
  'kimi-k2-0905',
  'glm-4-6',
].map((id) => ({ id, name: id }))

const CATALOG = [
  { id: 'workbuddy-ai', name: 'WorkBuddy AI', models: SQUASH_MODELS },
  { id: 'ollama', name: 'Ollama', models: [{ id: 'qwen2.5', name: 'qwen2.5' }] },
]

const server = {
  config: {
    enabled: true,
    targetLanguage: 'zh-CN',
    provider: 'workbuddy-ai',
    model: SQUASH_MODELS[0].id,
    disableThinking: true,
    skipMostlyChinese: true,
    translateErrors: true,
    maxChunkChars: 3000,
    maxInputChars: 24000,
    concurrency: 2,
    fallbackProvider: '',
    fallbackModel: '',
    fallbackIdleMs: 5000,
    fallbackChunkChars: 0,
  },
  translateCalls: [],
  configWrites: [],
  cacheClears: 0,
}

function jsonResponse(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
}

async function readBody(req) {
  let text = ''
  for await (const chunk of req) text += chunk
  return text === '' ? {} : JSON.parse(text)
}

const httpServer = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const path = url.pathname

  if (path === '/dsh-session-translator/state') {
    jsonResponse(res, 200, {
      ok: true,
      version: '0.1.0-test',
      config: server.config,
      defaults: { ...server.config, enabled: true, provider: '', model: '' },
      configPath: 'C:\\temp\\session-translator\\config.json',
      configSource: 'file',
      route: { provider: server.config.provider, model: server.config.model, source: 'override' },
      stats: { requests: server.translateCalls.length, hits: 0, cacheSize: 0, lastMs: 12, lastError: null, lastRoute: `${server.config.provider}/${server.config.model}` },
      languages: [
        { id: 'zh-CN', label: '简体中文' },
        { id: 'zh-TW', label: '繁體中文' },
        { id: 'en', label: 'English' },
        { id: 'ja', label: '日本語' },
      ],
    })
    return
  }

  if (path === '/dsh-session-translator/catalog') {
    jsonResponse(res, 200, { ok: true, providers: CATALOG })
    return
  }

  if (path === '/dsh-session-translator/models') {
    jsonResponse(res, 200, { ok: true, providers: [], ollama: { found: false, endpoint: '', models: [], probed: [], error: null } })
    return
  }

  if (path === '/dsh-session-translator/translate') {
    const body = await readBody(req)
    server.translateCalls.push(String(body.text ?? ''))
    await new Promise((resolve) => setTimeout(resolve, 40))
    jsonResponse(res, 200, {
      ok: true,
      translation: `【中】${String(body.text ?? '')}`,
      skipped: null,
      chunks: 1,
      cached: false,
      route: { provider: 'fake', model: 'fake-1', source: 'override' },
      ms: 40,
    })
    return
  }

  if (path === '/dsh-session-translator/config') {
    const body = await readBody(req)
    server.configWrites.push(body)
    if (body !== null && typeof body.section === 'object' && body.section !== null) {
      Object.assign(server.config, body.section)
    }
    jsonResponse(res, 200, {
      ok: true,
      version: '0.1.0-test',
      config: server.config,
      defaults: { ...server.config, enabled: true, provider: '', model: '' },
      configPath: 'C:\\temp\\session-translator\\config.json',
      configSource: 'file',
      route: { provider: server.config.provider, model: server.config.model, source: 'override' },
      stats: { requests: server.translateCalls.length, hits: 0, cacheSize: 0, lastMs: 12, lastError: null, lastRoute: `${server.config.provider}/${server.config.model}` },
      languages: [{ id: 'zh-CN', label: '简体中文' }],
    })
    return
  }

  if (path === '/dsh-session-translator/cache/clear') {
    server.cacheClears += 1
    jsonResponse(res, 200, { ok: true, cleared: 3, stats: { requests: 1, hits: 3, cacheSize: 0, lastMs: 5, lastError: null, lastRoute: 'fake/fake-1' } })
    return
  }

  if (path === '/__stats') {
    jsonResponse(res, 200, { translateCalls: server.translateCalls, configWrites: server.configWrites.length, cacheClears: server.cacheClears })
    return
  }

  if (path === '/plugins/dsh-session-translator/client.js') {
    const body = readFileSync(join(root, 'lib', 'client.js'))
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' })
    res.end(body)
    return
  }

  if (path === '/react.js' && reactFile !== undefined) {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' })
    res.end(readFileSync(reactFile))
    return
  }

  if (path === '/react-dom.js' && reactDomFile !== undefined) {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' })
    res.end(readFileSync(reactDomFile))
    return
  }

  if (path === '/fixture.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(fixtureHtml())
    return
  }

  if (path === '/settings.html' && reactFile !== undefined && reactDomFile !== undefined) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(settingsHtml())
    return
  }

  res.writeHead(404, { 'content-type': 'text/plain' })
  res.end('not found')
})

// --------------------------------------------------------------- reasoning slot

function fixtureHtml() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>session-translator fixture</title></head>
<body>
<pre id="report"></pre>
<script>
  window.__report = []
  function log(name, ok, detail) { window.__report.push({ name: name, ok: ok === true, detail: detail === undefined ? '' : String(detail) }) }
  window.onerror = function (message) { log('window.onerror', false, message) }
  window.addEventListener('unhandledrejection', function (event) { log('unhandledrejection', false, String(event.reason)) })
  window.__ModuleLoader__ = { load: function (record) { window.__pluginRecord = record } }
</script>
<script src="/react.js"></script>
<script src="/react-dom.js"></script>
<script src="/plugins/dsh-session-translator/client.js"></script>
<script>
  ;(async function () {
    function waitFor(predicate, timeoutMs) {
      var deadline = Date.now() + timeoutMs
      return new Promise(function (resolve) {
        ;(function tick() {
          var value = null
          try { value = predicate() } catch (error) { value = null }
          if (value) { resolve(value); return }
          if (Date.now() > deadline) { resolve(null); return }
          setTimeout(tick, 60)
        })()
      })
    }

    try {
      var record = window.__pluginRecord
      log('bundle registered', record !== undefined && record.id === 'dsh-session-translator', record && record.id)
      var React = window.React
      var ReactDOM = window.ReactDOM
      var plugin = record.factory(function (name) {
        if (name === 'react') return React
        throw new Error('unexpected require: ' + name)
      })
      log('apply exported', typeof plugin.apply === 'function')

      // Collect registrations from a stub slots service. The reasoning body
      // slot's inject face is what the real renderer calls with the Session id.
      var registrations = []
      var slots = {
        inject: function (name, callback) { callback() },
        register: function (options, component) { registrations.push({ options: options, component: component }); return function () {} },
      }
      plugin.apply({ get: function (name) { return name === 'slots' ? slots : undefined }, effect: function (fn) { return fn() } })

      var reasoning = registrations.filter(function (r) { return r.options.name === 'conversation.chat.reasoning.body' })
      var settings = registrations.filter(function (r) { return r.options.name === 'plugins.bundle.config' })
      log('reasoning body slot registered', reasoning.length === 1, String(reasoning.length))
      log('settings section registered',
        settings.length === 1 && settings[0].options.key === 'dsh-session-translator',
        settings.length === 1 ? String(settings[0].options.key) : String(settings.length))

      // The inject face must expose a translate callback and accept a session id.
      var injected = reasoning.length === 1 ? reasoning[0].options.inject('session-test-1') : null
      log('reasoning inject exposes translate', injected !== null && typeof injected.translate === 'function')

      // Render the reasoning component with the framework-provided faces.
      var host = document.createElement('div')
      host.id = 'reasoning-host'
      document.body.appendChild(host)
      var root = ReactDOM.createRoot(host)

      var factoryCalls = []
      function renderFactorySlot(name, props) {
        factoryCalls.push({ name: name, text: props.text, running: props.running, labels: props.labels })
        return React.createElement('pre', { 'data-factory': String(factoryCalls.length) }, props.text)
      }

      var Comp = reasoning[0].component
      root.render(React.createElement(Comp, {
        text: ${JSON.stringify(REASONING_A)},
        running: false,
        renderFactorySlot: renderFactorySlot,
        t: function (key) { return 't:' + key },
        translate: injected.translate,
      }))

      // React 18's createRoot renders asynchronously: wait for the first commit
      // before reading the DOM or the factory-call log.
      var rootEl = document.getElementById('reasoning-host')
      var firstCommit = await waitFor(function () {
        return rootEl.textContent.indexOf('t:original') !== -1 && factoryCalls.length > 0 ? rootEl : null
      }, 8000)
      log('renders the view toggle', firstCommit !== null, rootEl.textContent.slice(0, 60))
      log('host content factory receives text',
        factoryCalls.length > 0 && factoryCalls.every(function (c) { return c.name === 'conversation.chat.reasoning.content' }),
        String(factoryCalls.length))
      log('factory receives the markdown label set',
        factoryCalls.length > 0 && factoryCalls[factoryCalls.length - 1].labels !== undefined
          && factoryCalls[factoryCalls.length - 1].labels.code !== undefined,
        factoryCalls.length === 0 ? 'no call' : JSON.stringify(Object.keys(factoryCalls[factoryCalls.length - 1].labels || {})))

      // Wait for the translation to land and replace the original in the factory.
      var translated = await waitFor(function () {
        var last = factoryCalls[factoryCalls.length - 1]
        return last !== undefined && last.text === '【中】${REASONING_A}' ? last : null
      }, 8000)
      log('the translation replaces the original', translated !== null,
        factoryCalls.length === 0 ? 'no call' : String(factoryCalls[factoryCalls.length - 1].text).slice(0, 40))

      // The view toggle switches back and forth between original and translation.
      var toggle = rootEl.querySelector('button')
      toggle.click()
      await new Promise(function (resolve) { setTimeout(resolve, 60) })
      var afterOrig = factoryCalls[factoryCalls.length - 1].text === ${JSON.stringify(REASONING_A)}
      log('the toggle switches back to the original', afterOrig,
        String(factoryCalls[factoryCalls.length - 1].text).slice(0, 40))
      toggle.click()
      await new Promise(function (resolve) { setTimeout(resolve, 60) })
      log('the toggle returns to the translation',
        factoryCalls[factoryCalls.length - 1].text === '【中】${REASONING_A}',
        String(factoryCalls[factoryCalls.length - 1].text).slice(0, 40))

      // The reasoning request must carry the Session id supplied by the renderer.
      var stats = await (await fetch('/__stats', { cache: 'no-store' })).json()
      log('one translate request was made', stats.translateCalls.length >= 1, String(stats.translateCalls.length))
      log('the reasoning text reached the host', stats.translateCalls.indexOf(${JSON.stringify(REASONING_A)}) !== -1)

      document.getElementById('report').textContent = JSON.stringify(window.__report)
    } catch (error) {
      log('harness crashed', false, (error && error.stack) || String(error))
      document.getElementById('report').textContent = JSON.stringify(window.__report)
    }
  })()
</script>
</body></html>`
}

function settingsHtml() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>session-translator settings</title></head>
<body>
<div id="root"></div>
<pre id="report"></pre>
<script src="/react.js"></script>
<script src="/react-dom.js"></script>
<script>window.__ModuleLoader__ = { load: function (record) { window.__pluginRecord = record } }</script>
<script src="/plugins/dsh-session-translator/client.js"></script>
<script>
  var SQUASH_IDS = ${JSON.stringify(SQUASH_MODELS.map((model) => model.id))}
  var SQUASH_FIRST_ID = ${JSON.stringify(SQUASH_MODELS[0].id)}
</script>
<script>
  ;(async function () {
    var report = []
    function log(name, ok, detail) { report.push({ name: name, ok: ok === true, detail: detail === undefined ? '' : String(detail) }) }
    window.onerror = function (message) { log('window.onerror', false, message) }
    try {
      var plugin = window.__pluginRecord.factory(function (name) {
        if (name === 'react') return window.React
        throw new Error('unexpected require: ' + name)
      })
      var sections = []
      var slots = {
        inject: function (name, callback) { callback() },
        register: function (options, component) { sections.push({ options: options, component: component }); return function () {} },
      }
      plugin.apply({ get: function (name) { return name === 'slots' ? slots : undefined }, effect: function (fn) { return fn() } })
      // The apply also registers the reasoning body slot; filter to the settings section.
      var settingsSections = sections.filter(function (s) { return s.options.name === 'plugins.bundle.config' })
      log('section registered', settingsSections.length === 1, String(sections.length) + ' total')
      log('section key matches the bare package name',
        settingsSections.length === 1 && settingsSections[0].options.key === 'dsh-session-translator',
        settingsSections.length === 1 ? String(settingsSections[0].options.key) : '')

      var root = window.ReactDOM.createRoot(document.getElementById('root'))
      root.render(window.React.createElement(settingsSections[0].component))

      var deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        var text = document.getElementById('root').textContent
        if (text.indexOf('翻译模型') !== -1 && text.indexOf(SQUASH_FIRST_ID) !== -1) break
        await new Promise(function (resolve) { setTimeout(resolve, 80) })
      }
      var rendered = document.getElementById('root').textContent
      log('renders the status card', rendered.indexOf('workbuddy-ai') !== -1, rendered.slice(0, 60))
      // [PATCH 2026-12-08 cot-slot] 翻译模式卡片随 CoT DOM 面板一起移除：
      // 现在只剩 基础 / 翻译模型 / 静默超时 / 备用路由 / 高级 / 试译 六张。
      log('renders the group cards',
        ['基础', '翻译模型', '备用路由', '高级', '试译'].every(function (name) {
          return rendered.indexOf(name) !== -1
        }))
      log('renders basic switches', rendered.indexOf('启用 CoT 中文翻译') !== -1 && rendered.indexOf('翻译运行失败的提示') !== -1)
      log('renders model fields', rendered.indexOf('翻译模型') !== -1 && rendered.indexOf('拉取模型列表') !== -1)
      log('renders advanced knobs', rendered.indexOf('目标语言') !== -1 && rendered.indexOf('单次请求上限') !== -1 && rendered.indexOf('并发请求数') !== -1)
      log('renders the save bar', rendered.indexOf('保存') !== -1 && rendered.indexOf('放弃改动') !== -1)
      log('renders the test box', rendered.indexOf('试译') !== -1)
      log('renders no crash text', rendered.indexOf('Something went wrong') === -1)

      var buttons = Array.prototype.slice.call(document.querySelectorAll('#root button'))
      log('has buttons', buttons.length >= 3, buttons.length)
      var clearButton = buttons.filter(function (button) { return button.textContent.indexOf('清空服务端缓存') !== -1 })[0]
      if (clearButton !== undefined) {
        clearButton.click()
        await new Promise(function (resolve) { setTimeout(resolve, 300) })
      }
      var stats = await (await fetch('/__stats', { cache: 'no-store' })).json()
      log('clear cache button hits the host', stats.cacheClears === 1, stats.cacheClears)

      // [PATCH 2026-10-19 dropdown-row-squash] 模型多的渠道下，下拉每一行必须
      // 保持完整高度（不能被 flex 压缩、被 overflow:hidden 裁掉下半截）。
      var trigger = Array.prototype.slice.call(document.querySelectorAll('#root button'))
        .filter(function (b) { return b.textContent.indexOf(SQUASH_FIRST_ID) !== -1 })[0]
      if (trigger === undefined) {
        log('model dropdown trigger found', false, 'no button showing ' + SQUASH_FIRST_ID)
      } else {
        // [PATCH 2026-12-08 dropdown-float] 展开必须是浮层：不能撑高卡片/页面。
        var rootBefore = document.getElementById('root').offsetHeight
        var cardBefore = trigger.closest('section') === null ? 0 : trigger.closest('section').offsetHeight
        trigger.click()
        await new Promise(function (resolve) { setTimeout(resolve, 250) })
        var rootAfter = document.getElementById('root').offsetHeight
        var cardAfter = trigger.closest('section') === null ? 0 : trigger.closest('section').offsetHeight
        log('opening the dropdown does not grow the page', rootAfter === rootBefore,
          'root ' + rootBefore + ' -> ' + rootAfter)
        log('opening the dropdown does not grow its card', cardBefore === 0 || cardAfter === cardBefore,
          'card ' + cardBefore + ' -> ' + cardAfter)
        var menuFloat = Array.prototype.slice.call(document.querySelectorAll('#root [style]'))
          .filter(function (el) { return getComputedStyle(el).overflowY === 'auto' && getComputedStyle(el).position === 'absolute' })[0]
        log('the dropdown menu is an absolute overlay', menuFloat !== undefined,
          menuFloat === undefined ? 'no absolute scrollable menu found' : getComputedStyle(menuFloat).position)
        var optionButtons = Array.prototype.slice.call(document.querySelectorAll('#root button'))
          .filter(function (b) {
            var text = b.textContent.trim()
            if (/[▲▼]/.test(text)) return false
            return SQUASH_IDS.some(function (id) { return text.indexOf(id) !== -1 })
          })
        log('model dropdown lists every model', optionButtons.length === SQUASH_IDS.length,
          optionButtons.length + '/' + SQUASH_IDS.length)
        var squashed = optionButtons.filter(function (b) { return b.offsetHeight < b.scrollHeight })
        log('no model row is squashed', optionButtons.length > 0 && squashed.length === 0,
          squashed.length + '/' + optionButtons.length + ' rows clipped')
        var overlap = 0
        for (var i = 1; i < optionButtons.length; i += 1) {
          var prev = optionButtons[i - 1]
          var gap = optionButtons[i].getBoundingClientRect().top - prev.getBoundingClientRect().top
          if (gap + 0.5 < prev.scrollHeight) overlap += 1
        }
        log('no model row overlaps the one above', optionButtons.length > 1 && overlap === 0,
          overlap + ' overlapping rows')
        var menu = optionButtons.length === 0 ? null : optionButtons[0].parentElement
        log('dropdown scrolls instead of shrinking rows',
          menu !== null && menu.scrollHeight > menu.clientHeight &&
            getComputedStyle(menu).overflowY === 'auto',
          menu === null ? 'no menu' : menu.scrollHeight + ' > ' + menu.clientHeight)
        trigger.click()
      }

      document.getElementById('report').textContent = JSON.stringify(report)
    } catch (error) {
      log('harness crashed', false, (error && error.stack) || String(error))
      document.getElementById('report').textContent = JSON.stringify(report)
    }
  })()
</script>
</body></html>`
}

// ------------------------------------------------------------------- run it

let passed = 0
let failed = 0
let skipped = 0

function check(name, ok, detail) {
  if (ok === true) {
    passed += 1
    process.stdout.write(`  ok   ${name}\n`)
  } else {
    failed += 1
    process.stdout.write(`  FAIL ${name}${detail === undefined || detail === '' ? '' : ` — ${detail}`}\n`)
  }
}

function decodeEntities(value) {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

async function dumpDom(port, path) {
  const profileDir = mkdtempSync(join(tmpdir(), 'session-translator-chrome-'))
  try {
    const { stdout } = await run(
      chrome,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-sync',
        '--mute-audio',
        '--hide-scrollbars',
        `--user-data-dir=${profileDir}`,
        '--virtual-time-budget=30000',
        '--dump-dom',
        `http://127.0.0.1:${port}${path}`,
      ],
      { maxBuffer: 64 * 1024 * 1024, timeout: 180000, windowsHide: true },
    )
    return stdout
  } finally {
    rmSync(profileDir, { recursive: true, force: true })
  }
}

function readReport(dom) {
  const match = /<pre id="report">([\s\S]*?)<\/pre>/.exec(dom)
  if (match === null) return null
  const raw = decodeEntities(match[1]).trim()
  if (raw === '') return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
const port = httpServer.address().port

try {
  process.stdout.write(`browser check (chrome=${chrome}, port=${port})\n`)

  process.stdout.write('reasoning slot\n')
  const fixtureDom = await dumpDom(port, '/fixture.html')
  const fixtureReport = readReport(fixtureDom)
  if (fixtureReport === null) {
    check('fixture produced a report', false, 'no <pre id="report"> payload found')
    process.stdout.write(fixtureDom.slice(0, 2000))
  } else {
    for (const entry of fixtureReport) check(entry.name, entry.ok, entry.detail)
  }

  if (reactFile !== undefined && reactDomFile !== undefined) {
    process.stdout.write('settings section\n')
    const settingsDom = await dumpDom(port, '/settings.html')
    const settingsReport = readReport(settingsDom)
    if (settingsReport === null) {
      check('settings fixture produced a report', false, 'no <pre id="report"> payload found')
      process.stdout.write(settingsDom.slice(0, 2000))
    } else {
      for (const entry of settingsReport) check(entry.name, entry.ok, entry.detail)
    }
  } else {
    process.stdout.write(
      'settings section\n  SKIP no React UMD build found (settings panel NOT verified)\n' +
        '       fix: set COT_EN2CN_REACT / COT_EN2CN_REACT_DOM to the UMD files, or\n' +
        '            install react + react-dom into the DSH profile node_modules\n',
    )
    skipped += 1
  }
} finally {
  httpServer.close()
}

process.stdout.write(`\n${passed} passed, ${failed} failed${skipped > 0 ? `, ${skipped} skipped` : ''}\n`)
if (skipped > 0) {
  process.stdout.write('note: skipped sections were NOT verified — do not treat this run as a full pass\n')
}
if (failed > 0) process.exitCode = 1
