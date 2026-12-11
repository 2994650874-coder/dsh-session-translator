/**
 * dsh-session-translator — browser half (web platform).
 *
 * Reading translations for reasoning, trajectory records, and errors, with a
 * shared settings panel.
 *
 *  1. Reasoning translation. Instead of drawing our own panel next to the
 *     thinking row, we register into the official `conversation.chat.reasoning.body`
 *     single slot and render the translated text through the official
 *     `conversation.chat.reasoning.content` factory. The wrapper keeps only a
 *     "view original / view translation" toggle plus the streaming paragraph
 *     logic — exactly the shape of the official experimental cot-translation
 *     plugin. Typography, code blocks, fold preview and scrolling all come from
 *     the host renderer. The original reasoning is never edited; remove this
 *     plugin and the GUI is byte-identical to the stock one.
 *
 *  2. Error translation (err-i18n). The host has no slot for turn-failure rows,
 *     so this stays a small progressive-enhancement panel hung under each
 *     unlocalized error row. It is fully isolated from reasoning translation.
 *
 *  3. Settings section under Plugins → dsh-session-translator: master switch,
 *     translation model, target language, budget knobs, cache controls and a
 *     live test box.
 *
 *  4. Trajectory translation. A manual toggle renders the selected context or
 *     tool description using the snapshot for its session and record.
 *
 * Everything it needs from the host arrives over `/dsh-session-translator/*`.
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-translator',
  factory: (require) => {
    const module = { exports: {} }
    const React = require('react')
    const h = React.createElement

    /** Host routes, all same-origin. */
    const API = {
      // [PATCH 2026-10-19 model-catalog] 对话页可选模型清单（provider + models）。
      catalog: '/dsh-session-translator/catalog',
      // [PATCH 2026-10-19 route-test] 主路由/备用路由连通性自检。
      test: '/dsh-session-translator/test',
      state: '/dsh-session-translator/state',
      config: '/dsh-session-translator/config',
      translate: '/dsh-session-translator/translate',
      models: '/dsh-session-translator/models',
      cacheClear: '/dsh-session-translator/cache/clear',
    }

    const LOCALE_NS = 'session-translator'
    /** Throttle for the err-i18n DOM reconcile pass. */
    const SYNC_INTERVAL_MS = 220
    /** How often the translator re-reads the host config. */
    const CONFIG_POLL_MS = 15000
    /** Client-side translation cache entries (err-i18n only now). */
    const CLIENT_CACHE_LIMIT = 400
    /**
     * Front-end paragraph cap, mirrored from `DEFAULT_CONFIG.maxInputChars`.
     * The host engine already splits long blocks internally, so this only guards
     * the reasoning fragmenter against a pathological single paragraph.
     */
    const DEFAULT_MAX_INPUT_CHARS = 50000

    const MESSAGES = {
      zh: {
        section: 'dsh-session-translator',
        'status.label': '状态',
        'badge.on': '已开启',
        'badge.off': '已关闭',
        'badge.error': '连接失败',
        'row.version': '当前版本',
        'row.route': '翻译模型',
        'row.lastError': '最近一次错误',
        'setting.enabled': '启用 CoT 中文翻译',
        'setting.enabledHint': '展开思考后自动把英文思考翻译成中文，原文不改动，可随时切回原文。',
        'setting.disableThinking': '关闭思考（推荐）',
        'setting.disableThinkingHint': '借用辅助请求通道，让翻译请求不产生思考 token。',
        'setting.skipChinese': '跳过已是中文的思考',
        'setting.provider': '渠道 / 服务商',
        'setting.model': '模型',
        'setting.modelHint': '留空 = 不翻译：未设置时译文面板直接提示「翻译模型未设置」，绝不自动使用付费默认模型。翻译是纯体力活，建议选便宜快的小模型。',
        'button.fetchModels': '拉取模型列表',
        'button.clearRoute': '清空（不翻译）',
        'models.ollamaFound': '发现 Ollama',
        'models.viaDsh': '走 DSH 模型渠道',
        'models.viaDirect': '直连 Ollama',
        'models.unset': '未设置（不翻译）',
        'setting.language': '目标语言',
        'setting.chunk': '单次请求上限',
        'setting.chunkHint': '默认免费服务商存在限额（B站翻译模型为 3000 字符），如已更换，可拉高数值。',
        'setting.maxInput': '单次思考的翻译上限',
        'setting.maxInputHint': '单轮思考超过这个长度时，从末尾向前找第一个完整自然段处截断，超出长度只翻译前半部分，截断处往后丢弃。',
        'setting.concurrency': '并发请求数',
        'group.basic': '基础',
        'group.model': '翻译模型',
        'group.fallback': '备用路由',
        'group.watchdog': '静默超时',
        'watchdog.from': '主路由失败',
        'watchdog.wait': '等待',
        'watchdog.to': '备用路由启动',
        'catalog.probeFailed': '当前渠道的模型清单探测失败，下列为该渠道的历史型号（可能已下线）。',
        'catalog.probeFailedBody': '这是服务商侧的问题（接口不可达或返回异常），不是配置错误。可切换到自己的 LLM 渠道，或等插件作者更新上游。失败原因：',
        'group.advanced': '高级',
        'group.test': '试译',
        'setting.customEndpoint': '自定义端点',
        'setting.fallbackProvider': '备用渠道 / 服务商',
        'setting.fallbackModel': '备用模型',
        'setting.fallbackHint': '主路由失败（网关 504、卡死、超时）时自动切到这一对，成功即用。留空 = 不启用兜底。',
        'setting.fallbackChunk': '备用单次请求上限',
        'setting.fallbackChunkHint': '付费服务商通常无长度限制，拉高可减少请求次数（少付重复的系统提示词）。填 0 = 跟随主路由。',
        'setting.fallbackIdle': '静默超时',
        'setting.fallbackIdleHint': '连续这么多秒没有新 token 就判定卡死并切备用路由。0 = 关闭看门狗（只靠单次超时）。',
        'watchdog.hint': '超过指定时间没有新 token 就判定卡死并切备用路由。\n填 0 = 关闭看门狗。以120秒为单位计时，从请求发出起算，到点一律掐断。如果单次请求篇幅较长，导致翻译返回慢也会被误杀，所以不建议关。如不明白，可以让llm解读代码为你解释。',
        'row.fallback': '备用路由',
        'routeTest.primary': '主路由',
        'routeTest.fallback': '备用路由',
        'routeTest.ok': '通路正常',
        'routeTest.echo': '回声测试',
        'row.fallbackOff': '未设置',
        'stats.fallbackRuns': '备用路由执行次数',
        'test.placeholder': '粘贴一段英文思维链，点「试译」看看效果',
        'button.test': '试译',
        'button.clearCache': '清空服务端缓存',
        'button.save': '保存',
        'button.saveHint': '把当前所有改动写盘',
        'button.saveIdle': '没有未保存的改动',
        'button.discard': '放弃改动',
        'save.saving': '保存中…',
        'save.unsaved': '有未保存的改动',
        'save.nothing': '所有改动已保存',
        'button.reset': '恢复默认',
        'save.saved': '已保存',
        'save.failed': '保存失败',
        'test.running': '翻译中…',
        'test.failed': '翻译失败',
        'unit.chars': '字符',
        'unit.seconds': '秒',
        'unit.entries': '条',
        'panel.cached': '缓存',
        'panel.loading': '翻译中…',
        'panel.retry': '重新翻译',
        'panel.copy': '复制',
        'panel.copied': '已复制',
        'panel.failed': '翻译失败',
        'errpanel.title': 'dsh-session-translator · 翻译介入',
        'setting.translateErrors': '翻译运行失败的提示',
        'setting.translateErrorsHint':
          '某轮运行失败、且官方未提供该错误的中文文案时，在错误行下方补一个中文译文框（原文不动，框就挂在错误行下面）。',
        // Reasoning-slot copy, mirroring the official cot-translation wrapper.
        'translation': '查看译文',
        'original': '查看原文',
        'retry': '重试',
        'failed': '翻译暂不可用，已显示原文',
        'translating': '正在翻译思考内容',
        'copy': '复制',
        'copied': '已复制',
        'codeTitle': '代码块',
        'wrap': '自动换行',
        'unwrap': '不换行',
        'footnotes': '脚注',
        'trajectory.translate': '翻译',
        'trajectory.translateSchema': '翻译说明',
        'trajectory.pending': '翻译中…',
        'trajectory.unchanged': '无需翻译',
        'trajectory.translated': '译文',
        'trajectory.partial': '部分内容保留原文',
        'trajectory.failed': '翻译失败，已显示原文',
      },
      en: {
        section: 'dsh-session-translator',
        'status.label': 'Status',
        'badge.on': 'Enabled',
        'badge.off': 'Disabled',
        'badge.error': 'Connection error',
        'row.version': 'Version',
        'row.route': 'Translation model',
        'row.lastError': 'Last error',
        'setting.enabled': 'Enable CoT translation',
        'setting.enabledHint': 'Translate expanded reasoning into Chinese; the original is untouched and always reachable.',
        'setting.disableThinking': 'Disable thinking (recommended)',
        'setting.disableThinkingHint': 'Routes the call through the auxiliary channel so it spends no reasoning tokens.',
        'setting.skipChinese': 'Skip reasoning already in Chinese',
        'setting.provider': 'Channel / provider',
        'setting.model': 'Model',
        'setting.modelHint': 'Empty = no translation: the panel shows a "model not set" error instead of silently using the paid default model. A cheap fast model is usually enough.',
        'button.fetchModels': 'Fetch models',
        'button.clearRoute': 'Clear (no translation)',
        'models.ollamaFound': 'Ollama found',
        'models.viaDsh': 'via DSH model channel',
        'models.viaDirect': 'direct connection',
        'models.unset': 'Not set (no translation)',
        'setting.language': 'Target language',
        'setting.chunk': 'Max characters per request',
        'setting.chunkHint': 'The free provider has a limit (B站 translation model caps at 3000 characters). Raise this if you switched to another provider.',
        'setting.maxInput': 'Max reasoning length per translation',
        'setting.maxInputHint': 'When one reasoning block is longer, it is clipped at the last complete paragraph; only the front part is translated and everything past the cut is dropped.',
        'setting.concurrency': 'Concurrent requests',
        'group.basic': 'Basics',
        'group.model': 'Translation model',
        'group.fallback': 'Fallback route',
        'group.watchdog': 'Silence timeout',
        'watchdog.from': 'Primary failed',
        'watchdog.wait': 'wait',
        'watchdog.to': 'fallback starts',
        'watchdog.hint': 'If no new token arrives within this window the route is treated as stalled and the fallback takes over.\nSet 0 to disable the watchdog. It then counts from the request start in units of 120 seconds and cuts off unconditionally — a long chunk that is merely slow to translate also gets killed, so leaving it off is not recommended. Ask an LLM to read the code if this is unclear.',
        'catalog.probeFailed': 'Could not probe this channel model list; the entries below are historical ids and may be retired.',
        'catalog.probeFailedBody': 'This is a provider-side problem (endpoint unreachable or returning an error), not a misconfiguration. Switch to your own LLM channel, or wait for the plugin author to update the upstream. Reason: ',
        'group.advanced': 'Advanced',
        'group.test': 'Try it',
        'setting.customEndpoint': 'Custom endpoint',
        'setting.fallbackProvider': 'Fallback channel',
        'setting.fallbackModel': 'Fallback model',
        'setting.fallbackHint': 'Used once when the primary route fails (gateway 504, stall, timeout). Empty = no fallback.',
        'setting.fallbackChunk': 'Fallback max characters per request',
        'setting.fallbackChunkHint': 'Paid providers usually have no length cap; a larger chunk means fewer requests (less repeated system prompt). 0 follows the primary route.',
        'setting.fallbackIdle': 'Silence timeout',
        'setting.fallbackIdleHint': 'Switch to the fallback after this many seconds without a new token. 0 disables the watchdog (only the request timeout applies).',
        'row.fallback': 'Fallback route',
        'routeTest.primary': 'Primary route',
        'routeTest.fallback': 'Fallback route',
        'routeTest.ok': 'Route OK',
        'routeTest.echo': 'echo',
        'row.fallbackOff': 'not set',
        'stats.fallbackRuns': 'Fallback runs',
        'test.placeholder': 'Paste an English chain of thought and press Translate',
        'button.test': 'Translate',
        'button.clearCache': 'Clear host cache',
        'button.save': 'Save',
        'button.saveHint': 'Write every pending change to disk',
        'button.saveIdle': 'No unsaved changes',
        'button.discard': 'Discard',
        'save.saving': 'Saving…',
        'save.unsaved': 'Unsaved changes',
        'save.nothing': 'All changes saved',
        'button.reset': 'Reset to defaults',
        'save.saved': 'Saved',
        'save.failed': 'Save failed',
        'test.running': 'Translating…',
        'test.failed': 'Translation failed',
        'unit.chars': 'chars',
        'unit.seconds': 's',
        'unit.entries': 'entries',
        'panel.cached': 'cached',
        'panel.loading': 'Translating…',
        'panel.retry': 'Retranslate',
        'panel.copy': 'Copy',
        'panel.copied': 'Copied',
        'panel.failed': 'Translation failed',
        'errpanel.title': 'dsh-session-translator · translation',
        'setting.translateErrors': 'Translate turn failures',
        'setting.translateErrorsHint':
          'When a turn fails and the host ships no localized copy for that error, show a Chinese translation under the error row.',
        'translation': 'View translation',
        'original': 'View original',
        'retry': 'Retry',
        'failed': 'Translation failed. Showing the original.',
        'translating': 'Translating reasoning',
        'copy': 'Copy',
        'copied': 'Copied',
        'codeTitle': 'Code block',
        'wrap': 'Wrap lines',
        'unwrap': 'Unwrap lines',
        'footnotes': 'Footnotes',
        'trajectory.translate': 'Translate',
        'trajectory.translateSchema': 'Translate description',
        'trajectory.pending': 'Translating…',
        'trajectory.unchanged': 'No translation needed',
        'trajectory.translated': 'Translated',
        'trajectory.partial': 'Some content remains in the original',
        'trajectory.failed': 'Translation failed. Showing the original.',
      },
    }

    let t = (key) => MESSAGES.zh[key] ?? key

    // [PATCH 2026-10-01 session-cache] 当前会话 id 来源（apply 里绑 sessions 服务）。
    // 翻译请求带上它，宿主把译文缓存写进该会话自己的文件夹（会话删除随之删除）。
    let sessionKeySource = () => ''
    function currentSessionKey() {
      try {
        const key = sessionKeySource()
        if (typeof key === 'string' && key !== '') return key
      } catch {
        /* fall through to the URL fallback */
      }
      // 兜底：从页面 URL 提取会话 id（服务缺席或形状不符时仍可归属）。
      try {
        const href = String(window.location?.href ?? '')
        const prefixed = href.match(
          /session-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/,
        )
        if (prefixed !== null) return prefixed[0]
        const bare = href.match(
          /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/,
        )
        return bare === null ? '' : bare[0]
      } catch {
        return ''
      }
    }

    // ---------------------------------------------------------------- utilities

    function readJson(response) {
      return response.json().then(
        (value) => {
          if (!response.ok) {
            const message = value !== null && typeof value === 'object' && typeof value.error === 'string'
              ? value.error
              : `HTTP ${response.status}`
            throw new Error(message)
          }
          return value
        },
        () => {
          throw new Error(`HTTP ${response.status}`)
        },
      )
    }

    function postJson(url, body) {
      return fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify(body),
      }).then(readJson)
    }

    function putJson(url, body) {
      return fetch(url, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify(body),
      }).then(readJson)
    }

    function translationRequestKey(body) {
      return JSON.stringify([body.text, body.sessionKey, body.mode, body.force === true, body.config ?? translator.config])
    }

    /** Shared browser entry for content translation and settings trials. */
    function requestTranslation(text, { force = false, sessionKey, mode, config } = {}) {
      const body = { text, sessionKey: config === undefined ? sessionKey ?? currentSessionKey() : '' }
      if (force) body.force = true
      if (mode === 'context') body.mode = mode
      if (config !== undefined) body.config = config
      const key = translationRequestKey(body)
      const running = translator.inflight.get(key)
      if (running !== undefined) return running
      const task = postJson(API.translate, body).then((payload) => {
        if (payload.ok !== true) throw new Error(String(payload.error ?? 'translation failed'))
        return payload
      })
      translator.inflight.set(key, task)
      const settle = () => {
        if (translator.inflight.get(key) === task) translator.inflight.delete(key)
      }
      task.then(settle, settle)
      return task
    }

    function fetchState() {
      return fetch(API.state, { cache: 'no-store' }).then(readJson)
    }

    // ---------------------------------------------------- shared runtime state

    const translator = {
      /** Live host config; `null` until the first successful fetch. */
      config: null,
      /** request identity -> payload for the err-i18n path. */
      cache: new Map(),
      /** request identity -> in-flight promise. */
      inflight: new Map(),
      observer: null,
      syncTimer: null,
      pollTimer: null,
      /** visibilitychange handler, kept removable. */
      onVisibilityChange: null,
      /** locale.subscribe unsubscribe, if it returned one. */
      localeUnsubscribe: null,
      /** Set once `apply` has run; the router may call apply only once. */
      started: false,
      /** Monotonic id of the run that currently owns the resources. */
      runId: 0,
    }

    let translatorRunSeq = 0
    let trajectoryTranslation = null

    /** Reasoning components subscribe here for config changes (enabled/caps). */
    const configListeners = new Set()
    function subscribeConfig(listener) {
      configListeners.add(listener)
      return () => configListeners.delete(listener)
    }
    function notifyConfig() {
      for (const listener of configListeners) {
        try {
          listener()
        } catch {
          /* a dead listener must not break the notify loop */
        }
      }
    }

    function clientCacheGet(key) {
      const value = translator.cache.get(key)
      if (value === undefined) return undefined
      translator.cache.delete(key)
      translator.cache.set(key, value)
      return value
    }

    function clientCacheSet(key, value) {
      translator.cache.delete(key)
      translator.cache.set(key, value)
      while (translator.cache.size > CLIENT_CACHE_LIMIT) {
        translator.cache.delete(translator.cache.keys().next().value)
      }
    }

    // ----------------------------------------------------- reasoning translation

    /**
     * Split reasoning into completed paragraphs and oversized fragments. Mirrors
     * the official `reasoningFragments`: streaming tails keep the incomplete
     * final paragraph in the source language; only completed fragments are sent.
     */
    function reasoningFragments(text, running, maxTextChars) {
      const result = []
      const separator = /\r?\n(?:[\t ]*\r?\n)+/g
      let start = 0
      while (true) {
        const match = separator.exec(text)
        let remaining = text.slice(start, match?.index ?? text.length)
        while (remaining.length > maxTextChars) {
          let cut = maxTextChars
          if (/[\uD800-\uDBFF]/.test(remaining.charAt(cut - 1))) cut -= 1
          const whitespace = remaining.slice(0, cut).search(/\s+\S*$/)
          if (whitespace > 0) cut = whitespace
          const source = remaining.slice(0, cut)
          remaining = remaining.slice(cut)
          const suffix = remaining.match(/^\s+/)?.[0] ?? ''
          remaining = remaining.slice(suffix.length)
          result.push({ text: source, suffix, complete: true })
        }
        result.push({ text: remaining, suffix: match?.[0] ?? '', complete: match !== null || !running })
        if (match === null) return result
        start = match.index + match[0].length
      }
    }

    /**
     * One lifecycle controller owns cancellation, request ordering, and
     * stale-result exclusion for a single reasoning disclosure.
     */
    class ReasoningTranslation {
      constructor(translate, maxTextChars, publish) {
        this.translate = translate
        this.maxTextChars = maxTextChars
        this.publish = publish
        this.controller = new AbortController()
        this.cache = new Map()
        this.fragments = []
        this.pending = false
        this.failed = false
      }

      update(text, running) {
        this.fragments = reasoningFragments(text, running, this.maxTextChars)
        this.emit()
        void this.run()
      }

      retry() {
        this.failed = false
        void this.run()
      }

      dispose() {
        this.controller.abort()
      }

      isDisposed() {
        return this.controller.signal.aborted
      }

      emit() {
        if (this.isDisposed()) return
        const text = this.fragments.map((fragment) => {
          const content = fragment.complete ? this.cache.get(fragment.text) ?? fragment.text : fragment.text
          return content + fragment.suffix
        }).join('')
        this.publish({ text, pending: this.pending, failed: this.failed })
      }

      async run() {
        if (this.pending || this.failed || this.isDisposed()) return
        let next = this.fragments.find((fragment) => fragment.complete && fragment.text.trim() !== '' && !this.cache.has(fragment.text))
        if (next === undefined) return
        this.pending = true
        this.emit()
        try {
          while (next !== undefined) {
            const translated = await this.translate(next.text)
            if (this.isDisposed()) return
            this.cache.set(next.text, translated)
            this.emit()
            next = this.fragments.find((fragment) => fragment.complete && fragment.text.trim() !== '' && !this.cache.has(fragment.text))
          }
        } catch (_error) {
          if (!this.isDisposed()) this.failed = true
        } finally {
          this.pending = false
          this.emit()
        }
      }
    }

    const reasoningCss = `
.dsh-session-translator-rtoolbar{display:flex;align-items:center;flex-wrap:wrap;gap:4px;min-height:28px;margin-bottom:4px}
.dsh-session-translator-rtoggle{margin-inline-start:-10px;color:var(--dsw-alias-label-tertiary);background:transparent;border:0;cursor:pointer;font:inherit;font-size:13px;padding:0 10px}
.dsh-session-translator-rtoggle:active:not(:disabled),.dsh-session-translator-rtoggle:focus-visible:not(:disabled){color:var(--dsw-alias-label-secondary)}
@media (hover:hover){.dsh-session-translator-rtoggle:hover:not(:disabled){color:var(--dsw-alias-label-secondary)}}
.dsh-session-translator-rfailure{color:var(--dsw-alias-label-primary);font-size:var(--dsh-content-font-size-secondary,13px)}
`

    /** Subscribe one reasoning component to the live host config. */
    function useConfig() {
      const [cfg, setCfg] = React.useState(() => translator.config)
      React.useEffect(() => subscribeConfig(() => setCfg(translator.config)), [])
      return cfg
    }

    /**
     * Render translated reasoning inside the official reasoning body slot,
     * delegating typography/code/fold to the host content factory.
     */
    function TranslationBody(props) {
      const { text, running, renderFactorySlot, t } = props
      const cfg = useConfig()
      const enabled = cfg === null || cfg.enabled !== false
      const maxTextChars = cfg !== null && typeof cfg.maxInputChars === 'number' ? cfg.maxInputChars : DEFAULT_MAX_INPUT_CHARS
      const [state, setState] = React.useState({ text, pending: false, failed: false })
      const [original, setOriginal] = React.useState(false)
      const translation = React.useRef(null)
      React.useEffect(() => {
        const controller = new ReasoningTranslation(props.translate, maxTextChars, setState)
        translation.current = controller
        return () => {
          controller.dispose()
          translation.current = null
        }
      }, [props.translate, maxTextChars])
      React.useEffect(() => {
        translation.current?.update(text, running)
      }, [text, running, props.translate, maxTextChars])
      const labels = React.useMemo(() => ({
        code: {
          copyLabel: t('copy'),
          copiedLabel: t('copied'),
          toolbarLabels: { codeLabel: t('codeTitle'), wrapLabel: t('wrap'), unwrapLabel: t('unwrap') },
        },
        footnotes: t('footnotes'),
      }), [t])

      if (!enabled) {
        return renderFactorySlot('conversation.chat.reasoning.content', { text, running })
      }

      const showOriginal = original || state.failed
      const actionLabel = t(showOriginal ? 'translation' : 'original')
      return h(
        'div',
        {
          'data-cot-translation': 'true',
          'data-translation-state': state.failed ? 'failed' : state.pending ? 'pending' : 'ready',
          'data-translation-view': showOriginal ? 'original' : 'translated',
        },
        h(
          'div',
          { className: 'dsh-session-translator-rtoolbar' },
          h(
            'button',
            {
              className: 'dsh-session-translator-rtoggle',
              type: 'button',
              disabled: state.failed,
              onClick: () => setOriginal(!showOriginal),
            },
            actionLabel,
          ),
          state.pending ? h('span', { role: 'status', 'aria-label': t('translating') }, '…') : null,
          state.failed
            ? [
                h('span', { className: 'dsh-session-translator-rfailure', role: 'status' }, t('failed')),
                h(
                  'button',
                  { className: 'dsh-session-translator-rtoggle', type: 'button', onClick: () => translation.current?.retry() },
                  t('retry'),
                ),
              ]
            : null,
        ),
        renderFactorySlot('conversation.chat.reasoning.content', { text: showOriginal ? text : state.text, running, labels }),
      )
    }

    // --------------------------------------------------------- trajectory

    const TRAJECTORY_SOURCE = 'data-dsh-session-translator-context-original'
    const TRAJECTORY_TRANSLATED = 'data-dsh-context-translation'
    const TRAJECTORY_PANELS = 'aside > [id="trajectory-detail-panel"][role="tabpanel"]'
    const TRAJECTORY_ROW = ':scope > [data-trajectory-scroll] tr[data-trajectory-row-key][aria-selected="true"]'
    // Preserve source delimiters, links, paths, code, and identifier-only skill
    // labels before sending prose. Fenced code with no closing fence owns the tail.
    const CONTEXT_MARKUP = /(^[ \t]*(?<fence>(?<marker>`|~)\k<marker>{2,})[^\r\n]*(?:\r?\n[\s\S]*?(?:^[ \t]*\k<fence>\k<marker>*[ \t]*(?=\r?$)|(?![\s\S])))?|`+[^`\r\n]+`+|<\/?[A-Za-z][A-Za-z0-9_.:-]*(?:[ \t][^<>\r\n]*)?\/?>|https?:\/\/[^\s<>()]+|\]\([^\r\n)]+\)|\b[A-Za-z]:[\\/][^\s<>"`]+|(?:\.\.?\/|~\/|\/(?=[A-Za-z]))[A-Za-z0-9._/-]+|^[ \t]*(?:#{1,6}[ \t]+|(?:[-+*]|\d+[.)])[ \t]+|>[ \t]*)|\*\*|__|\r?\n)/gm

    function trajectoryContextParts(text, maxChars) {
      const parts = []
      let start = 0
      function prose(value) {
        for (const { text: part, suffix } of reasoningFragments(value, false, maxChars)) {
          const core = part.trim()
          const canTranslate = /\p{L}/u.test(core) && !/^[\w.-]+(?:[-_.][\w.-]+)+[ \t]*:?$/.test(core)
          const original = part + suffix
          if (canTranslate) {
            const offset = part.indexOf(core)
            parts.push({ original, core, prefix: part.slice(0, offset), suffix: part.slice(offset + core.length) + suffix })
          } else {
            parts.push({ original, core: '' })
          }
        }
      }
      for (const match of text.matchAll(CONTEXT_MARKUP)) {
        prose(text.slice(start, match.index))
        parts.push({ original: match[0], core: '' })
        start = match.index + match[0].length
      }
      prose(text.slice(start))
      return parts
    }

    function findTrajectoryText(panel, getConversation) {
      const tab = panel.getAttribute('aria-labelledby')
      const overview = tab === 'trajectory-detail-overview'
      if (!overview && tab !== 'trajectory-detail-rendered' && tab !== 'trajectory-detail-schema') return null
      const session = panel.closest('[data-conversation-session]')
      const sessionId = session?.getAttribute('data-conversation-session')
      const row = panel.parentElement?.parentElement?.querySelector(TRAJECTORY_ROW)
      if (!sessionId || !row) return null
      const kind = row.getAttribute('data-kind')
      const schema = kind === 'tool' || kind === 'subtool'
      if (schema ? !overview && tab !== 'trajectory-detail-schema'
        : kind !== 'context' || (!overview && tab !== 'trajectory-detail-rendered')) return null

      let rowKey
      let text
      try {
        rowKey = decodeURIComponent(row.getAttribute('data-trajectory-row-key') ?? '')
        const snapshot = getConversation()?.binding(sessionId).target('trajectory').getSnapshot()
        if (schema) {
          const match = /^(tool|subtool)\x00call\x00([^\x00]+)$/.exec(rowKey)
          if (match?.[1] !== kind) return null
          text = snapshot?.callSchemas?.get(match[2])?.description
        } else {
          const seq = /^context\x00seq\x00(\d+)$/.exec(rowKey)?.[1]
          if (seq === undefined) return null
          const record = snapshot?.eventNodes.find((node) => node.kind === 'context' && node.seq === Number(seq))
          text = record?.content
            .filter((block) => block.type === 'text' && typeof block.text === 'string')
            .map((block) => block.text).join('\n')
        }
      } catch {
        // A disposed session or a changed host layout should restore its own view.
        return null
      }
      if (typeof text !== 'string' || text.trim() === '') return null

      const selector = schema ? 'p[class*="_schemaDescription"]'
        : overview ? '[data-summary-scroll-region] div[class*="_markdownPreview"]'
        : 'div[class*="_markdownPayload"]'
      const originals = [...panel.querySelectorAll(selector)]
        .filter((element) => !element.hasAttribute(TRAJECTORY_TRANSLATED))
      if (originals.length !== 1) return null
      const [original] = originals
      if (schema && original.textContent !== text) return null
      return { sessionId, rowKey, text, original, schema }
    }

    function trajectoryConfigKey(config) {
      return JSON.stringify([config.targetLanguage, config.provider, config.model,
        config.fallbackProvider, config.fallbackModel, config.maxInputChars, config.skipMostlyChinese])
    }

    function createTrajectoryTranslation(getConversation, MarkdownText, createRoot) {
      const views = new Map()
      const records = new Map()
      let disposed = false

      function removeTranslation(view) {
        if (!view.translated) return
        view.original.removeAttribute(TRAJECTORY_SOURCE)
        view.root?.unmount()
        view.translated.remove()
        view.translated = null
        view.root = null
      }

      function removeView(panel, view) {
        removeTranslation(view)
        view.toolbar.remove()
        views.delete(panel)
      }

      function render(view) {
        const { state, original, button, status } = view
        const hasTranslation = state.translation !== undefined
        const showTranslation = hasTranslation && state.show
        const action = state.pending ? 'trajectory.pending'
          : showTranslation ? 'original'
          : hasTranslation ? 'translation'
          : state.failure ? 'retry'
          : state.schema ? 'trajectory.translateSchema' : 'trajectory.translate'
        const caption = state.failure === 'partial' ? 'trajectory.partial'
          : state.failure ? 'trajectory.failed'
          : state.unchanged ? 'trajectory.unchanged'
          : showTranslation ? 'trajectory.translated' : ''
        const label = t(action)
        const detail = caption === '' ? '' : t(caption)
        if (button.textContent !== label) button.textContent = label
        if (status.textContent !== detail) status.textContent = detail
        button.disabled = state.pending || state.unchanged
        status.title = state.error ?? ''
        view.retry.hidden = state.pending || state.failure !== 'partial'
        const retryLabel = t('retry')
        if (view.retry.textContent !== retryLabel) view.retry.textContent = retryLabel

        if (!showTranslation) {
          removeTranslation(view)
        } else if (view.translated === null || view.displayed !== state.translation) {
          removeTranslation(view)
          const translated = document.createElement(state.schema ? 'p' : 'div')
          translated.setAttribute(TRAJECTORY_TRANSLATED, '')
          translated.className = original.className
          original.after(translated)
          view.translated = translated
          if (state.schema) {
            translated.textContent = state.translation
          } else {
            view.root = createRoot(translated)
            view.root.render(h(MarkdownText, {
              text: state.translation,
              labels: { code: { copyLabel: t('copy'), copiedLabel: t('copied') }, footnotes: t('footnotes') },
            }))
          }
          original.setAttribute(TRAJECTORY_SOURCE, '')
          view.displayed = state.translation
        }
      }

      async function translate(state, config, retryFailed) {
        state.pending = true
        state.error = undefined
        sync()
        const maxChars = Math.min(100000, config.maxInputChars ?? DEFAULT_MAX_INPUT_CHARS)
        const parts = trajectoryContextParts(state.text, maxChars)
        const work = [...new Set(parts.map(({ core }) => core).filter(core => core !== '' && !state.parts.has(core)))]
        let index = 0
        const workers = Math.min(work.length, Math.max(1, Math.min(4, config.concurrency ?? 1)))
        await Promise.all(Array.from({ length: workers }, async () => {
          while (!disposed && translator.config?.enabled === true
            && state.configKey === trajectoryConfigKey(translator.config) && index < work.length) {
            const core = work[index++]
            try {
              const result = await requestTranslation(core, { force: retryFailed, sessionKey: state.sessionId, mode: 'context' })
              if (result.skipped === 'truncated' || result.skipped === 'disabled' || result.failedChunks > 0
                || typeof result.translation !== 'string' || result.translation.trim() === '') {
                throw new Error(t('trajectory.partial'))
              }
              state.parts.set(core, result.translation.trim())
            } catch (error) {
              state.error ??= String(error.message ?? error)
            }
          }
        }))
        state.pending = false
        if (disposed || translator.config?.enabled !== true
          || state.configKey !== trajectoryConfigKey(translator.config)) return
        const incomplete = parts.some(({ core }) => core !== '' && !state.parts.has(core))
        const output = parts.map(({ original, core, prefix, suffix }) =>
          state.parts.has(core) ? prefix + state.parts.get(core) + suffix : original).join('')
        state.translation = output === state.text ? undefined : output
        state.failure = incomplete ? (state.translation === undefined ? 'failed' : 'partial') : null
        state.unchanged = !incomplete && state.translation === undefined
        state.show = state.translation !== undefined
        sync()
      }

      function newView(panel, original, state) {
        const toolbar = document.createElement('div')
        toolbar.setAttribute('data-dsh-context-translation-toolbar', '')
        const button = document.createElement('button')
        button.type = 'button'
        const retry = document.createElement('button')
        retry.type = 'button'
        const status = document.createElement('span')
        status.setAttribute('role', 'status')
        toolbar.append(button, status, retry)
        panel.before(toolbar)
        const view = { original, state, toolbar, button, retry, status, translated: null, root: null }
        function activate(retryOnly) {
          sync()
          if (views.get(panel) !== view || state.pending || state.unchanged) return
          if (!retryOnly && state.translation !== undefined) {
            state.show = !state.show
            sync()
          } else {
            void translate(state, translator.config, state.failure !== null)
          }
        }
        button.addEventListener('click', () => activate(false))
        retry.addEventListener('click', () => activate(true))
        return view
      }

      function sync() {
        const config = translator.config
        const live = new Set()
        if (!disposed && config?.enabled === true) {
          const configKey = trajectoryConfigKey(config)
          for (const panel of document.querySelectorAll(TRAJECTORY_PANELS)) {
            const target = findTrajectoryText(panel, getConversation)
            if (target === null) continue
            live.add(panel)
            const { sessionId, rowKey, text, original, schema } = target
            const key = JSON.stringify([sessionId, rowKey])
            let state = records.get(key)
            if (state?.text !== text || state.configKey !== configKey) {
              state = { sessionId, text, configKey, schema, parts: new Map(), pending: false, show: false, failure: null }
              records.set(key, state)
              if (records.size > 48) records.delete(records.keys().next().value)
            }
            let view = views.get(panel)
            if (view?.original !== original || view.state !== state) {
              if (view !== undefined) removeView(panel, view)
              view = newView(panel, original, state)
              views.set(panel, view)
            }
            render(view)
          }
        }
        for (const [panel, view] of views) {
          if (!live.has(panel)) removeView(panel, view)
        }
      }

      return { sync, dispose() {
        disposed = true
        sync()
        records.clear()
      } }
    }

    // ------------------------------------------------------------ err-i18n

    /** Error panels carry their own marker so reasoning translation never sees them. */
    const ERR_PANEL_ATTR = 'data-dsh-session-translator-err'

    /** Failure codes whose copy the host already localizes — never re-translated. */
    const LOCALE_ERROR_CODES = new Set([
      'AUTH',
      'QUOTA',
      'ACCOUNT_QUOTA',
      'ACCOUNT_SIGNED_OUT',
      'ACCOUNT_SIGN_IN_REQUIRED',
      'INTERRUPTED',
    ])

    /** Whether a text carries CJK: the host already localized this failure. */
    function hasCJK(text) {
      return /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/u.test(text)
    }

    /** One part of an error row, trimmed; '' when the row's shape changed. */
    function errorPart(row, name) {
      const el = row.querySelector(`[class*="${name}"]`)
      return el === null ? '' : (el.textContent ?? '').trim()
    }

    /**
     * Every terminal turn-failure row whose message is a raw provider string.
     * Anchored on structure (`role=status` + `turnErrorRow`), never on wording,
     * and only on rows the host has not already localized.
     */
    function findErrorRows() {
      const found = []
      for (const row of document.querySelectorAll('[role="status"][class*="turnErrorRow"]')) {
        const text = errorPart(row, 'turnErrorMessage')
        if (text.length < 4) continue
        if (LOCALE_ERROR_CODES.has(errorPart(row, 'turnErrorCode'))) continue
        if (hasCJK(text)) continue
        found.push({ row, text })
      }
      return found
    }

    function panelButton(action, label) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'dsh-session-translator-btn'
      button.setAttribute('data-act', action)
      button.textContent = label
      return button
    }

    function panelPart(panel, role) {
      return panel.querySelector(`[data-role="${role}"]`)
    }

    /** The error panel a row owns, when one is already hung directly under it. */
    function findErrorPanel(row) {
      const next = row.nextElementSibling
      if (next !== null && next.getAttribute(ERR_PANEL_ATTR) === 'panel') return next
      return null
    }

    /** Create the (still empty) panel that hangs under one error row. */
    function createErrorPanel() {
      const panel = document.createElement('div')
      panel.className = 'dsh-session-translator-errpanel'
      panel.setAttribute(ERR_PANEL_ATTR, 'panel')

      const head = document.createElement('div')
      head.className = 'dsh-session-translator-errhead'
      head.setAttribute('data-role', 'head')

      const title = document.createElement('span')
      title.className = 'dsh-session-translator-errtitle'
      title.setAttribute('data-role', 'title')
      title.textContent = t('errpanel.title')

      const meta = document.createElement('span')
      meta.className = 'dsh-session-translator-errmeta'
      meta.setAttribute('data-role', 'meta')

      const actions = document.createElement('span')
      actions.className = 'dsh-session-translator-erractions'
      actions.setAttribute('data-role', 'actions')
      const retry = panelButton('retry', t('panel.retry'))
      const copy = panelButton('copy', t('panel.copy'))
      actions.append(retry, copy)
      head.append(title, meta, actions)

      const status = document.createElement('div')
      status.className = 'dsh-session-translator-errstatus'
      status.setAttribute('data-role', 'status')
      status.hidden = true

      const error = document.createElement('div')
      error.className = 'dsh-session-translator-errerror'
      error.setAttribute('data-role', 'error')
      error.hidden = true

      const body = document.createElement('div')
      body.className = 'dsh-session-translator-errbody'
      body.setAttribute('data-role', 'body')
      body.hidden = true

      panel.append(head, status, error, body)
      return panel
    }

    function setTextIfChanged(el, next) {
      if (el.textContent === next) return false
      el.textContent = next
      return true
    }

    function setStatus(panel, text) {
      const status = panelPart(panel, 'status')
      if (status === null) return
      setTextIfChanged(status, text ?? '')
      status.hidden = text === undefined || text === null || text === ''
    }

    function setError(panel, message) {
      const error = panelPart(panel, 'error')
      if (error === null) return
      setTextIfChanged(error, message ?? '')
      error.hidden = message === undefined || message === null || message === ''
    }

    function renderErrorTranslation(panel, payload) {
      const body = panelPart(panel, 'body')
      if (body === null) return
      const translation = String(payload.translation ?? '')
      if (translation === '') {
        // An empty translation is a failure, not a result: never render a blank box.
        panel.dataset.state = 'error'
        setStatus(panel, '')
        setError(panel, `${t('panel.failed')}：empty translation`)
        return
      }
      setTextIfChanged(body, translation)
      body.hidden = false
      const meta = panelPart(panel, 'meta')
      if (meta !== null) {
        const route = payload.route
        const model = route === undefined || route === null ? '' : `${route.provider}/${route.model}`
        const bits = []
        if (model !== '') bits.push(model)
        if (payload.cached === true) bits.push(t('panel.cached'))
        if (typeof payload.ms === 'number' && payload.cached !== true) bits.push(`${Math.round(payload.ms)}ms`)
        setTextIfChanged(meta, bits.join(' · '))
      }
      panel.dataset.state = 'done'
      setStatus(panel, '')
      setError(panel, '')
    }

    const errorPanelRequests = new WeakMap()

    function errorTranslationTarget(row, text) {
      const sessionKey = row.closest('[data-conversation-session]')?.getAttribute('data-conversation-session')
        || currentSessionKey()
      return { sessionKey, key: translationRequestKey({ text, sessionKey }) }
    }

    function beginErrorTranslation(panel, text, { sessionKey, key }, force = false) {
      const request = { key }
      errorPanelRequests.set(panel, request)
      panel.dataset.state = 'loading'
      const body = panelPart(panel, 'body')
      if (body !== null) {
        body.hidden = true
        setTextIfChanged(body, '')
      }
      const meta = panelPart(panel, 'meta')
      if (meta !== null) setTextIfChanged(meta, '')
      setError(panel, '')
      setStatus(panel, t('panel.loading'))
      function isCurrent() {
        if (panel.isConnected !== true || errorPanelRequests.get(panel) !== request) return false
        const row = panel.previousElementSibling
        return row !== null && errorTranslationTarget(row, errorPart(row, 'turnErrorMessage')).key === key
      }
      requestTranslation(text, { force, sessionKey })
        .then((payload) => {
          if (!isCurrent()) return
          if (payload.skipped !== 'disabled' && typeof payload.translation === 'string' && payload.translation !== '') {
            clientCacheSet(key, payload)
          }
          renderErrorTranslation(panel, payload)
        })
        .catch((error) => {
          if (!isCurrent()) return
          panel.dataset.state = 'error'
          setStatus(panel, '')
          setError(panel, `${t('panel.failed')}：${error instanceof Error ? error.message : String(error)}`)
        })
    }

    function removeAllErrorPanels() {
      for (const panel of document.querySelectorAll(`[${ERR_PANEL_ATTR}="panel"]`)) panel.remove()
    }

    /** Reconcile every error row with its panel; keeps its own orphan sweep. */
    function syncErrorPanels() {
      const keep = new Set()
      for (const { row, text } of findErrorRows()) {
        let panel = findErrorPanel(row)
        if (panel === null || panel.previousElementSibling !== row) {
          if (panel === null) panel = createErrorPanel()
          row.after(panel)
        }
        keep.add(panel)
        const target = errorTranslationTarget(row, text)
        const { key } = target
        if (errorPanelRequests.get(panel)?.key === key) continue
        const cached = clientCacheGet(key)
        if (cached !== undefined) {
          errorPanelRequests.set(panel, { key })
          renderErrorTranslation(panel, cached)
        } else {
          beginErrorTranslation(panel, text, target)
        }
      }
      for (const panel of document.querySelectorAll(`[${ERR_PANEL_ATTR}="panel"]`)) {
        if (!keep.has(panel)) panel.remove()
      }
    }

    /** Retry / copy for error panels. */
    function onErrorPanelClick(event) {
      const target = event.target
      if (!(target instanceof Element)) return
      const panel = target.closest(`[${ERR_PANEL_ATTR}="panel"]`)
      if (panel === null) return
      const button = target.closest(`[${ERR_PANEL_ATTR}="panel"] [data-act]`)
      if (button === null) return
      const action = button.getAttribute('data-act')
      event.preventDefault()
      event.stopPropagation()
      if (action === 'copy') {
        const body = panelPart(panel, 'body')
        const text = body === null ? '' : (body.textContent ?? '')
        if (text !== '' && navigator.clipboard !== undefined) {
          navigator.clipboard.writeText(text).then(
            () => {
              button.textContent = t('panel.copied')
              setTimeout(() => {
                button.textContent = t('panel.copy')
              }, 1200)
            },
            () => {},
          )
        }
        return
      }
      if (action === 'retry') {
        const row = panel.previousElementSibling
        if (row === null) return
        const text = errorPart(row, 'turnErrorMessage')
        if (text === '') return
        beginErrorTranslation(panel, text, errorTranslationTarget(row, text), true)
      }
    }

    const CSS = `
[data-dsh-context-translation-toolbar]{display:flex;align-items:center;flex-wrap:wrap;gap:8px;flex:none;padding:5px 12px;border-bottom:1px solid var(--dsw-alias-border-l2)}
[data-dsh-context-translation-toolbar] button{font:inherit;font-size:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:5px;background:transparent;color:var(--dsw-alias-label-primary);padding:3px 8px;cursor:pointer}
[data-dsh-context-translation-toolbar] button:hover:not(:disabled){background:var(--dsw-alias-fill-hover,rgba(128,128,128,.13))}
[data-dsh-context-translation-toolbar] button:disabled{opacity:.7;cursor:default}
[data-dsh-context-translation-toolbar] span{color:var(--dsw-alias-label-secondary);font-size:12px}
[data-dsh-session-translator-context-original]{display:none!important}
.dsh-session-translator-errpanel{box-sizing:border-box;margin:4px 0 6px;padding:5px 10px 7px;border-left:2px solid var(--dsw-alias-state-warn-primary,#e08c00);background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.06));border-radius:0 6px 6px 0;color:var(--dsw-alias-label-secondary);font-size:var(--dsh-content-font-size-secondary,13px);line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px));overflow-wrap:anywhere}
.dsh-session-translator-errhead{display:flex;align-items:center;gap:8px;margin-bottom:2px;font-size:11px;color:var(--dsw-alias-label-caption,var(--dsw-alias-label-tertiary));user-select:none}
.dsh-session-translator-errtitle{font-weight:600;letter-spacing:.02em}
.dsh-session-translator-errmeta{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.8}
.dsh-session-translator-erractions{display:flex;gap:6px;flex:none}
.dsh-session-translator-btn{border:0;background:transparent;color:inherit;cursor:pointer;padding:0 2px;font:inherit;opacity:.75;text-decoration:underline;text-underline-offset:2px}
.dsh-session-translator-btn:hover{opacity:1}
.dsh-session-translator-errstatus{opacity:.7;font-style:italic}
.dsh-session-translator-errerror{color:var(--dsw-state-error-primary,#d94b4b);white-space:pre-wrap;word-break:break-word}
.dsh-session-translator-errbody{white-space:pre-wrap;word-break:break-word}
${reasoningCss}
`
    let styleInjected = false

    function injectStyle() {
      if (styleInjected) return
      styleInjected = true
      const style = document.createElement('style')
      style.setAttribute('data-dsh-session-translator-style', '1')
      style.textContent = CSS
      document.head.appendChild(style)
    }

    /** One reconcile pass over the error rows only. */
    function sync() {
      const config = translator.config
      if (config === null) return
      if (config.enabled === true && config.translateErrors === true) syncErrorPanels()
      else removeAllErrorPanels()
    }

    function safeSync() {
      try {
        sync()
      } catch (error) {
        console.warn('session-translator: reconcile failed', error)
      }
    }

    function syncTrajectory() {
      try {
        trajectoryTranslation?.sync()
      } catch (error) {
        console.warn('session-translator: trajectory reconcile failed', error)
      }
    }

    function scheduleSync() {
      if (translator.syncTimer !== null) return
      translator.syncTimer = setTimeout(() => {
        translator.syncTimer = null
        safeSync()
      }, SYNC_INTERVAL_MS)
    }

    /**
     * Start the error and trajectory observers. A hot reload may call apply again
     * with a fresh closure, so tear down first. The owner stamp keeps a late
     * disposer from killing resources a newer run just rebuilt.
     */
    function startTranslator(locale, makeTrajectory) {
      stopTranslator()
      if (typeof document === 'undefined') return 0
      translator.runId = ++translatorRunSeq
      const runId = translator.runId
      translator.started = true
      injectStyle()
      trajectoryTranslation = makeTrajectory?.() ?? null

      translator.observer = new MutationObserver(() => {
        syncTrajectory()
        scheduleSync()
      })
      translator.observer.observe(document.body, {
        childList: true,
        subtree: true,
        ...(trajectoryTranslation === null ? {} : {
          attributes: true,
          attributeFilter: ['aria-selected', 'aria-labelledby', 'data-conversation-session', 'data-trajectory-row-key'],
        }),
      })
      document.addEventListener('click', onErrorPanelClick, true)

      const refresh = () => {
        fetchState()
          .then((payload) => {
            if (translator.runId !== runId) return
            translator.config = payload.config ?? null
            notifyConfig()
            safeSync()
            syncTrajectory()
          })
          .catch((error) => {
            console.warn('session-translator: state fetch failed', error)
          })
      }
      refresh()
      translator.pollTimer = setInterval(refresh, CONFIG_POLL_MS)
      translator.onVisibilityChange = () => {
        if (document.visibilityState === 'visible') refresh()
      }
      document.addEventListener('visibilitychange', translator.onVisibilityChange)
      if (locale !== undefined && typeof locale.subscribe === 'function') {
        try {
          const unsubscribe = locale.subscribe(() => {
            syncTrajectory()
            scheduleSync()
          })
          if (typeof unsubscribe === 'function') translator.localeUnsubscribe = unsubscribe
        } catch {
          /* locale is best-effort */
        }
      }
      safeSync()
      syncTrajectory()
      return translator.runId
    }

    /**
     * Drop everything startTranslator created. Idempotent and safe to call
     * before any start.
     */
    function stopTranslator(owner) {
      if (owner !== undefined && translator.runId !== 0 && owner !== translator.runId) return false
      if (translator.syncTimer !== null) {
        clearTimeout(translator.syncTimer)
        translator.syncTimer = null
      }
      if (translator.pollTimer !== null) {
        clearInterval(translator.pollTimer)
        translator.pollTimer = null
      }
      if (translator.observer !== null) {
        translator.observer.disconnect()
        translator.observer = null
      }
      trajectoryTranslation?.dispose()
      trajectoryTranslation = null
      document.removeEventListener('click', onErrorPanelClick, true)
      if (translator.onVisibilityChange !== null) {
        document.removeEventListener('visibilitychange', translator.onVisibilityChange)
        translator.onVisibilityChange = null
      }
      if (translator.localeUnsubscribe !== null) {
        translator.localeUnsubscribe()
        translator.localeUnsubscribe = null
      }
      translator.started = false
      translator.runId = 0
      return true
    }

    // ------------------------------------------------------------ settings UI

    const styles = {
      panel: { display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, lineHeight: 1.6, color: 'var(--dsw-alias-label-primary)' },
      row: { display: 'flex', alignItems: 'center', gap: 8 },
      column: { display: 'flex', flexDirection: 'column', gap: 6 },
      label: { flex: 1, color: 'var(--dsw-alias-label-secondary)' },
      hint: { fontSize: 12, opacity: 0.65, marginTop: -2 },
      hintMultiline: { fontSize: 12, opacity: 0.65, marginTop: -2, whiteSpace: 'pre-line' },
      card: { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 8, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 4 },
      group: { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 10, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 },
      groupTitle: { fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--dsw-alias-label-tertiary)', margin: 0 },
      field: { display: 'flex', flexDirection: 'column', gap: 5 },
      fieldLabel: { fontSize: 12, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
      chip: { minHeight: 26, padding: '0 10px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 13, background: 'transparent', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer', font: 'inherit', fontSize: 12 },
      chipActive: { borderColor: 'var(--dsw-alias-state-business-primary, #3964fe)', color: 'var(--dsw-alias-state-business-primary, #3964fe)' },
      watchdogRow: {
        display: 'grid',
        gridTemplateColumns: '1fr auto 1fr auto 1fr',
        alignItems: 'center',
        columnGap: 8,
        padding: '2px 0',
      },
      watchdogSide: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' },
      watchdogSideRight: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap', textAlign: 'right' },
      watchdogMid: { display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap', justifySelf: 'center' },
      watchdogArrow: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 13, lineHeight: 1, justifySelf: 'center' },
      buttonMuted: { opacity: 0.45, cursor: 'default' },
      saveBar: {
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '8px 12px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 10,
        background: 'var(--dsw-alias-bg-layer-1, transparent)',
      },
      unsavedBadge: { fontSize: 11, color: 'var(--dsw-alias-state-warning-primary, #e08c00)' },
      badgeBase: { display: 'inline-block', padding: '2px 10px', borderRadius: 999, fontSize: 12, border: '1px solid var(--dsw-alias-border-l2)', whiteSpace: 'nowrap' },
      badgeOn: { color: 'var(--dsw-state-success-primary, #2f9e44)' },
      badgeOff: { color: 'var(--dsw-alias-label-tertiary)' },
      badgeErr: { color: 'var(--dsw-state-error-primary, #d94b4b)' },
      error: { color: 'var(--dsw-state-error-primary, #d94b4b)', fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-all' },
      input: { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 6, background: 'transparent', color: 'var(--dsw-alias-label-primary)', padding: '4px 8px', font: 'inherit', minWidth: 0 },
      number: { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 6, background: 'transparent', color: 'var(--dsw-alias-label-primary)', padding: '4px 8px', font: 'inherit', width: 92 },
      textarea: { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 6, background: 'transparent', color: 'var(--dsw-alias-label-primary)', padding: '6px 8px', font: 'inherit', minHeight: 72, resize: 'vertical' },
      button: { minHeight: 30, padding: '0 12px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 15, background: 'transparent', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer', font: 'inherit' },
      checkbox: { width: 16, height: 16, accentColor: 'var(--dsw-alias-label-primary)', cursor: 'pointer' },
      result: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 6, padding: '8px 10px', maxHeight: 260, overflow: 'auto', background: 'var(--dsw-alias-bg-layer-1, transparent)' },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12, opacity: 0.8 },
      dropdownRoot: { position: 'relative', display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 },
      dropdownButton: {
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        width: '100%',
        minHeight: 30,
        padding: '4px 10px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 6,
        background: 'var(--dsw-alias-bg-layer-3, transparent)',
        color: 'var(--dsw-alias-label-primary)',
        font: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
        boxSizing: 'border-box',
      },
      dropdownButtonOpen: { borderColor: 'var(--dsw-alias-state-business-primary, #3964fe)' },
      dropdownLabel: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      dropdownChevron: { flex: '0 0 auto', fontSize: 10, opacity: 0.6, lineHeight: 1 },
      // [PATCH 2026-12-08 dropdown-float] 菜单必须是脱离文档流的浮层：
      // 内联展开会把整个卡片撑高、导致整页位移（用户报的 bug）。
      // absolute 锚在 dropdownRoot（position:relative）下方，覆盖后续内容而非推挤。
      dropdownMenu: {
        position: 'absolute',
        top: 'calc(100% - 2px)',
        left: 0,
        right: 0,
        zIndex: 20,
        display: 'flex',
        flexDirection: 'column',
        maxHeight: 260,
        boxSizing: 'border-box',
        flex: '0 0 auto',
        overflowY: 'auto',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 6,
        background: 'var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-base, #fff))',
        boxShadow: '0 6px 20px rgba(0,0,0,.16)',
        padding: 4,
        gap: 2,
      },
      dropdownOption: {
        display: 'block',
        width: '100%',
        flex: '0 0 auto',
        boxSizing: 'border-box',
        padding: '5px 8px',
        border: 'none',
        borderRadius: 4,
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        font: 'inherit',
        fontSize: 12,
        lineHeight: '20px',
        textAlign: 'left',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      },
      dropdownOptionActive: { background: 'var(--dsw-alias-interactive-bg-hover-solid, rgba(127,127,127,.16))', fontWeight: 600 },
      dropdownOptionEmpty: { opacity: 0.55, cursor: 'default' },
    }

    function NumberInput(props) {
      const factor = props.factor ?? 1
      const toText = (value) => String(Math.round((value ?? 0) / factor))
      const [buffer, setBuffer] = React.useState(null)
      const [pending, setPending] = React.useState(null)
      const effective = pending !== null && Math.round((props.value ?? 0)) === pending ? null : pending
      const shown = buffer !== null ? buffer : effective !== null ? toText(effective) : toText(props.value)
      const commit = () => {
        if (buffer === null) return
        const raw = Number(buffer)
        setBuffer(null)
        if (!Number.isFinite(raw)) return
        const next = Math.round(raw * factor)
        if (next === Math.round((props.value ?? 0))) return
        setPending(next)
        props.onCommit(next)
      }
      return h('input', {
        type: 'number',
        style: styles.number,
        value: shown,
        onChange: (event) => setBuffer(event.target.value),
        onBlur: commit,
        onKeyDown: (event) => {
          if (event.key === 'Enter') {
            event.currentTarget?.blur?.()
          } else if (event.key === 'Escape') {
            setBuffer(null)
          }
        },
      })
    }

    function Dropdown(props) {
      const [open, setOpen] = React.useState(false)
      const rootRef = React.useRef(null)
      React.useEffect(() => {
        if (!open) return undefined
        const onDown = (event) => {
          const root = rootRef.current
          if (root !== null && typeof root.contains === 'function' && root.contains(event.target)) return
          setOpen(false)
        }
        document.addEventListener('mousedown', onDown, true)
        return () => document.removeEventListener('mousedown', onDown, true)
      }, [open])
      const current = props.value == null ? '' : String(props.value)
      const options = Array.isArray(props.options) ? props.options : []
      const selected = options.find((entry) => entry.id === current)
      const label = selected === undefined ? (current === '' ? props.emptyLabel ?? '' : current) : selected.label
      return h(
        'div',
        { style: { ...styles.dropdownRoot, ...(open ? { zIndex: 20 } : {}) }, ref: rootRef },
        h(
          'button',
          {
            type: 'button',
            style: { ...styles.dropdownButton, ...(open ? styles.dropdownButtonOpen : {}) },
            onClick: () => setOpen((value) => !value),
          },
          h('span', { style: styles.dropdownLabel }, label === '' ? (props.placeholder ?? '—') : label),
          h('span', { style: styles.dropdownChevron }, open ? '▲' : '▼'),
        ),
        open
          ? h(
              'div',
              { style: styles.dropdownMenu },
              options.length === 0
                ? h('span', { style: { ...styles.dropdownOption, ...styles.dropdownOptionEmpty } }, props.placeholder ?? '—')
                : options.map((entry) =>
                    h(
                      'button',
                      {
                        type: 'button',
                        key: entry.id === '' ? '__empty__' : entry.id,
                        style: { ...styles.dropdownOption, ...(entry.id === current ? styles.dropdownOptionActive : {}) },
                        onClick: () => {
                          setOpen(false)
                          props.onChange(entry.id)
                        },
                      },
                      entry.label,
                    ),
                  ),
            )
          : null,
      )
    }

    const BOOLEAN_FIELDS = [
      { key: 'enabled', label: 'setting.enabled', hint: 'setting.enabledHint' },
      { key: 'disableThinking', label: 'setting.disableThinking', hint: 'setting.disableThinkingHint' },
      { key: 'skipMostlyChinese', label: 'setting.skipChinese', hint: null },
      // [PATCH 2026-10-19 err-i18n] 错误提示翻译开关。
      { key: 'translateErrors', label: 'setting.translateErrors', hint: 'setting.translateErrorsHint' },
    ]

    function createSection(translate, locale) {
      function Section() {
        const [state, setState] = React.useState(null)
        const [draft, setDraft] = React.useState(null)
        const [error, setError] = React.useState('')
        const [notice, setNotice] = React.useState('')
        const [testInput, setTestInput] = React.useState('')
        const [testResult, setTestResult] = React.useState(null)
        const [testing, setTesting] = React.useState(false)
        const [saving, setSaving] = React.useState(false)
        const [models, setModels] = React.useState(null)
        const [probeFailedChannels, setProbeFailedChannels] = React.useState([])
        const [catalogWarning, setCatalogWarning] = React.useState('')
        const panelRef = React.useRef(null)
        const [testingRoute, setTestingRoute] = React.useState(null)
        const [routeTestResult, setRouteTestResult] = React.useState(null)
        const dirty = React.useRef(false)
        const [dirtyFlag, setDirtyFlag] = React.useState(false)
        const markDirty = (value) => {
          dirty.current = value
          setDirtyFlag(value)
        }

        const lastPayload = React.useRef('')
        const interacting = React.useRef(false)

        const apply = React.useCallback((payload) => {
          let signature
          try {
            signature = JSON.stringify(payload)
          } catch {
            signature = ''
          }
          if (signature !== '' && signature === lastPayload.current) return
          lastPayload.current = signature
          setState(payload)
          if (!dirty.current) setDraft(payload.config)
        }, [])

        const refresh = React.useCallback(() => {
          if (interacting.current) return
          fetchState()
            .then((payload) => {
              apply(payload)
              setError('')
            })
            .catch((reason) => setError(String(reason && reason.message ? reason.message : reason)))
        }, [apply])

        React.useEffect(() => {
          const onKey = (event) => {
            if (!(event.ctrlKey || event.metaKey) || event.key !== 's') return
            if (!dirty.current) return
            event.preventDefault()
            saveAllRef.current?.()
          }
          document.addEventListener('keydown', onKey)
          return () => document.removeEventListener('keydown', onKey)
        }, [])

        React.useEffect(() => {
          refresh()
          fetchModels()
          const timer = setInterval(refresh, 5000)
          return () => clearInterval(timer)
        }, [refresh])

        const edit = (patch) => {
          const next = { ...(draft ?? {}), ...patch }
          markDirty(true)
          setDraft(next)
        }

        const saveAllRef = React.useRef(null)

        const saveAll = () => {
          if (draft === null) return
          setSaving(true)
          putJson(API.config, { section: draft })
            .then((payload) => {
              markDirty(false)
              setSaving(false)
              if (payload !== null && payload.config !== undefined) setDraft(payload.config)
              apply(payload)
              setNotice(translate('save.saved'))
              setError('')
              setTimeout(() => setNotice(''), 1800)
            })
            .catch((reason) => {
              setError(`${translate('save.failed')}：${reason && reason.message ? reason.message : reason}`)
              setSaving(false)
            })
        }
        saveAllRef.current = saveAll

        const discardDraft = () => {
          if (state === null) return
          markDirty(false)
          setDraft(state.config)
          setNotice('')
          setError('')
        }

        const runTest = () => {
          const text = testInput.trim()
          if (text === '' || draft === null) return
          setTesting(true)
          setTestResult(null)
          requestTranslation(text, { force: true, config: draft })
            .then((payload) => {
              setTestResult({ ok: true, text: String(payload.translation ?? ''), meta: payload })
            })
            .catch((reason) => {
              setTestResult({ ok: false, text: String(reason && reason.message ? reason.message : reason) })
            })
            .then(() => setTesting(false))
        }

        const runRouteTest = (target) => {
          if (testingRoute !== null) return
          setTestingRoute(target)
          setRouteTestResult(null)
          postJson(API.test, { target, config: draft ?? undefined })
            .then((payload) => {
              setRouteTestResult(
                payload.ok
                  ? { ok: true, target, translation: String(payload.translation ?? ''), ms: payload.ms ?? 0 }
                  : { ok: false, target, error: String(payload.error ?? '测试失败') },
              )
            })
            .catch((reason) => {
              setRouteTestResult({ ok: false, target, error: String(reason && reason.message ? reason.message : reason) })
            })
            .then(() => setTestingRoute(null))
        }

        const clearCache = () => {
          postJson(API.cacheClear, {})
            .then((payload) => {
              if (state !== null) setState({ ...state, stats: payload.stats })
              setNotice(translate('button.clearCache'))
              setTimeout(() => setNotice(''), 1500)
            })
            .catch((reason) => setError(String(reason && reason.message ? reason.message : reason)))
        }

        const fetchModels = () => {
          Promise.all([
            fetch(API.models, { cache: 'no-store' }).then(readJson),
            fetch(API.catalog, { cache: 'no-store' }).then(readJson).catch(() => ({ ok: false, providers: [] })),
          ])
            .then(([modelsPayload, catalogPayload]) => {
              setModels({ ...modelsPayload, catalog: catalogPayload.ok ? catalogPayload.providers : [] })
              setProbeFailedChannels(Array.isArray(catalogPayload.probeFailed) ? catalogPayload.probeFailed : [])
              setCatalogWarning(typeof catalogPayload.warning === 'string' ? catalogPayload.warning : '')
              setError('')
            })
            .catch((reason) => setError(String(reason && reason.message ? reason.message : reason)))
        }

        let badge = [translate('badge.off'), styles.badgeOff]
        if (error !== '') badge = [translate('badge.error'), styles.badgeErr]
        else if (state !== null) {
          badge = state.config.enabled ? [translate('badge.on'), styles.badgeOn] : [translate('badge.off'), styles.badgeOff]
        }

        const stats = state === null ? null : state.stats
        const route = state === null ? null : state.route

        const flattenChildren = (list) => {
          const out = []
          for (const item of list) {
            if (item === null || item === undefined || item === false || item === true) continue
            if (Array.isArray(item)) {
              out.push(...flattenChildren(item))
              continue
            }
            out.push(item)
          }
          return out
        }

        const group = (titleKey, children) => {
          const kids = flattenChildren(Array.isArray(children) ? children : [children])
          if (kids.length === 0) return null
          return h(
            'section',
            { style: styles.group, key: titleKey },
            h('h3', { style: styles.groupTitle }, translate(titleKey)),
            ...kids.map((node, index) =>
              node !== null && typeof node === 'object' && !Array.isArray(node) && node.key === undefined
                ? { ...node, key: `${titleKey}-${index}` }
                : node,
            ),
          )
        }

        const catalog = models !== null && Array.isArray(models.catalog) ? models.catalog : []
        const catalogProvider = catalog.find((entry) => entry.id === (draft === null ? '' : draft.provider)) ?? null
        const catalogModels = catalogProvider === null ? [] : (catalogProvider.models ?? [])

        const isEndpointValue = (value) => /^https?:\/\//i.test(String(value ?? ''))

        const isLocalProvider = (value) => {
          const v = String(value ?? '').trim()
          return v === 'ollama' || /^https?:\/\//i.test(v)
        }

        const draftProvider = draft === null ? '' : (draft.provider ?? '')
        const isOllamaRoute = isLocalProvider(draftProvider)
        const endpointModels = isOllamaRoute
          ? (models?.ollama?.models ?? []).map((entry) => ({ id: entry.id, name: entry.id }))
          : []
        const modelCandidates = endpointModels.length > 0 ? endpointModels : catalogModels

        const providerOptions = () => {
          const seen = new Set()
          const out = [{ id: '', label: translate('models.unset') }]
          const push = (entry) => {
            if (entry === null || entry === undefined) return
            const id = String(entry.id ?? '')
            if (id === '' || seen.has(id)) return
            seen.add(id)
            out.push({ id, label: entry.label })
          }
          if (models?.ollama?.found === true) {
            const endpoint = models.ollama.endpoint ?? ''
            push({ id: 'ollama', label: `${translate('models.ollamaFound')}${endpoint === '' ? '' : `（${endpoint}）`}` })
          }
          for (const entry of catalog) {
            push({
              id: entry.id,
              label: entry.builtin === true ? `${entry.name}` : `${entry.name}（${entry.id}）`,
            })
          }
          return out
        }

        const providerSelect = () => {
          const current = draft === null ? '' : (draft.provider ?? '')
          const inCatalog = catalog.some((entry) => entry.id === current)
          const isKnownOllama = models?.ollama?.found === true && current !== '' && current === models.ollama.endpoint
          const custom = current !== '' && !inCatalog && !isKnownOllama
          return h(
            'div',
            { style: styles.field },
            h(
              'div',
              { style: styles.row },
              h('label', { style: styles.fieldLabel }, translate('setting.provider')),
              h(
                'button',
                {
                  type: 'button',
                  style: { ...styles.chip, ...(custom ? styles.chipActive : {}) },
                  onClick: () => {
                    if (custom) return
                    edit({ provider: isEndpointValue(current) ? current : '', model: '' })
                  },
                },
                translate('setting.customEndpoint'),
              ),
            ),
            custom
              ? h('input', {
                  style: styles.input,
                  value: current,
                  placeholder: 'https://index-translate.bilibili.com',
                  onChange: (event) => {
                    markDirty(true)
                    setDraft({ ...draft, provider: event.target.value })
                  },
                  onBlur: (event) => edit({ provider: event.target.value }),
                })
              : h(Dropdown, {
                  key: 'session-translator-provider',
                  value: current,
                  emptyLabel: translate('models.unset'),
                  placeholder: translate('models.unset'),
                  options: providerOptions(),
                  onChange: (value) => {
                    edit({ provider: value, model: '' })
                  },
                }),
          )
        }

        const modelSelect = () =>
          h(
            'div',
            { style: styles.field },
            h('label', { style: styles.fieldLabel }, translate('setting.model')),
            modelCandidates.length === 0
              ? h('input', {
                  style: styles.input,
                  value: draft === null ? '' : draft.model,
                  placeholder: translate('setting.modelHint'),
                  onChange: (event) => {
                    markDirty(true)
                    setDraft({ ...draft, model: event.target.value })
                  },
                  onBlur: (event) => edit({ model: event.target.value }),
                })
              : h(Dropdown, {
                  key: 'session-translator-model',
                  value: draft === null ? '' : draft.model,
                  emptyLabel: translate('models.unset'),
                  placeholder: translate('models.unset'),
                  options: [
                    { id: '', label: translate('models.unset') },
                    ...modelCandidates.map((model) => ({ id: model.id, label: `${model.name}（${model.id}）` })),
                    ...(draft !== null && draft.model !== '' && modelCandidates.every((model) => model.id !== draft.model)
                      ? [{ id: draft.model, label: draft.model }]
                      : []),
                  ],
                  onChange: (value) => {
                    if (endpointModels.length > 0 && models?.ollama?.endpoint) {
                      edit({ provider: models.ollama.endpoint, model: value })
                      return
                    }
                    edit({ model: value })
                  },
                }),
          )

        const fallbackProviderSelect = () => {
          const current = draft === null ? '' : (draft.fallbackProvider ?? '')
          const inCatalog = catalog.some((entry) => entry.id === current)
          const custom = current !== '' && !inCatalog
          return h(
            'div',
            { style: styles.field },
            h(
              'div',
              { style: styles.row },
              h('label', { style: styles.fieldLabel }, translate('setting.fallbackProvider')),
              h(
                'button',
                {
                  type: 'button',
                  style: { ...styles.chip, ...(custom ? styles.chipActive : {}) },
                  onClick: () => {
                    if (custom) return
                    edit({ fallbackProvider: '', fallbackModel: '' })
                  },
                },
                translate('setting.customEndpoint'),
              ),
            ),
            custom
              ? h('input', {
                  style: styles.input,
                  value: current,
                  placeholder: 'https://index-translate.bilibili.com',
                  onChange: (event) => {
                    markDirty(true)
                    setDraft({ ...draft, fallbackProvider: event.target.value })
                  },
                  onBlur: (event) => edit({ fallbackProvider: event.target.value }),
                })
              : h(Dropdown, {
                  key: 'session-translator-fallback-provider',
                  value: current,
                  emptyLabel: translate('models.unset'),
                  placeholder: translate('models.unset'),
                  options: [
                    { id: '', label: translate('models.unset') },
                    ...catalog.map((entry) => ({ id: entry.id, label: entry.builtin === true ? `${entry.name}` : `${entry.name}（${entry.id}）` })),
                  ],
                  onChange: (value) => edit({ fallbackProvider: value, fallbackModel: '' }),
                }),
          )
        }

        const fallbackModelSelect = () => {
          const providerId = draft === null ? '' : (draft.fallbackProvider ?? '')
          const entry = catalog.find((row) => row.id === providerId) ?? null
          const options = entry === null ? [] : (entry.models ?? [])
          const value = draft === null ? '' : (draft.fallbackModel ?? '')
          return h(
            'div',
            { style: styles.field },
            h('label', { style: styles.fieldLabel }, translate('setting.fallbackModel')),
            options.length === 0
              ? h('input', {
                  style: styles.input,
                  value,
                  placeholder: translate('setting.modelHint'),
                  onChange: (event) => {
                    markDirty(true)
                    setDraft({ ...draft, fallbackModel: event.target.value })
                  },
                  onBlur: (event) => edit({ fallbackModel: event.target.value }),
                })
              : h(Dropdown, {
                  key: 'session-translator-fallback-model',
                  value,
                  emptyLabel: translate('models.unset'),
                  placeholder: translate('models.unset'),
                  options: [
                    { id: '', label: translate('models.unset') },
                    ...options.map((model) => ({ id: model.id, label: `${model.name}（${model.id}）` })),
                    ...(value !== '' && options.every((model) => model.id !== value) ? [{ id: value, label: value }] : []),
                  ],
                  onChange: (next) => edit({ fallbackModel: next }),
                }),
          )
        }

        const numberRow = (labelKey, hintKey, fieldKey, unitKey, scale) => {
          const factor = scale ?? 1
          return h(
            'div',
            { style: styles.field, key: fieldKey + '-row' },
            h(
              'div',
              { style: styles.row },
              h('span', { style: { ...styles.label, fontWeight: 600 } }, translate(labelKey)),
              h(NumberInput, {
                value: draft === null ? 0 : (draft[fieldKey] ?? 0),
                factor,
                onCommit: (raw) => edit({ [fieldKey]: raw }),
              }),
              h('span', { style: styles.hint }, translate(unitKey)),
            ),
            hintKey === null || hintKey === undefined
              ? null
              : h('div', { style: styles.hint }, translate(hintKey)),
          )
        }

        const numberInput = (field) => {
          const scale = field.scale ?? 1
          const control = h(
            'div',
            { style: styles.row, key: field.key },
            h('span', { style: styles.label }, translate(field.label)),
            h(NumberInput, {
              value: draft === null ? 0 : (draft[field.key] ?? 0),
              factor: scale,
              onCommit: (raw) => edit({ [field.key]: raw }),
            }),
            field.unit === null ? null : h('span', { style: styles.hint }, translate(field.unit)),
          )
          if (field.hint === undefined || field.hint === null) return control
          return h(
            'div',
            { style: styles.field, key: `${field.key}-wrap` },
            control,
            h('div', { style: styles.hint }, translate(field.hint)),
          )
        }

        const booleanRow = (field) => {
          return h(
            'div',
            { key: field.key, style: styles.column },
            h(
              'div',
              { style: styles.row },
              h('span', { style: styles.label }, translate(field.label)),
              h('input', {
                type: 'checkbox',
                style: styles.checkbox,
                checked: draft !== null && draft[field.key] === true,
                onChange: (event) => edit({ [field.key]: event.target.checked }),
              }),
            ),
            field.hint === null || field.hint === undefined
              ? null
              : h('div', { style: styles.hint }, translate(field.hint)),
          )
        }

        const formGuards = {
          onFocusCapture: () => {
            interacting.current = true
          },
          onBlurCapture: () => {
            setTimeout(() => {
              if (typeof document === 'undefined' || !document.activeElement) {
                interacting.current = false
                return
              }
              const active = document.activeElement
              interacting.current = typeof panelRef.current?.contains === 'function' ? panelRef.current.contains(active) : false
            }, 0)
          },
        }

        return h(
          'div',
          { style: styles.panel, ref: panelRef, ...formGuards },
          h(
            'div',
            { style: styles.row },
            h('span', { style: styles.label }, translate('status.label')),
            h('span', { style: { ...styles.badgeBase, ...badge[1] } }, badge[0]),
            dirtyFlag ? h('span', { style: styles.unsavedBadge }, translate('save.unsaved')) : null,
            notice !== '' ? h('span', { style: styles.hint }, notice) : null,
          ),
          error !== '' ? h('div', { style: styles.error }, error) : null,
          h(
            'div',
            { style: styles.card },
            h(
              'div',
              { style: styles.row },
              h('span', { style: { ...styles.label, opacity: 0.65 } }, translate('row.version')),
              h('span', { style: styles.mono }, state === null ? '…' : String(state.version ?? '—')),
            ),
            h(
              'div',
              { style: styles.row },
              h('span', { style: { ...styles.label, opacity: 0.65 } }, translate('row.route')),
              h('span', { style: { ...styles.mono, flex: 1 } }, route === null ? '…' : route.source === 'unset' ? translate('models.unset') : `${route.provider || '—'} / ${route.model || '—'}`),
              h(
                'button',
                {
                  type: 'button',
                  style: styles.chip,
                  disabled: testingRoute !== null,
                  onClick: () => runRouteTest('primary'),
                },
                testingRoute === 'primary' ? translate('test.running') : translate('button.test'),
              ),
            ),
            h(
              'div',
              { style: styles.row },
              h('span', { style: { ...styles.label, opacity: 0.65 } }, translate('row.fallback')),
              h(
                'span',
                { style: { ...styles.mono, flex: 1 } },
                state !== null && state.fallback !== null && state.fallback !== undefined
                  ? `${state.fallback.provider} / ${state.fallback.model}`
                  : translate('row.fallbackOff'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  style: styles.chip,
                  disabled: testingRoute !== null || state === null || state.fallback === null || state.fallback === undefined,
                  onClick: () => runRouteTest('fallback'),
                },
                testingRoute === 'fallback' ? translate('test.running') : translate('button.test'),
              ),
            ),
            state !== null && state.fallback !== null && state.fallback !== undefined
              ? h(
                  'div',
                  { style: styles.row },
                  h('span', { style: { ...styles.label, opacity: 0.65 } }, translate('stats.fallbackRuns')),
                  h('span', null, stats === null ? '…' : String(stats.fallbacks ?? 0)),
                )
              : null,
            routeTestResult === null
              ? null
              : h(
                  'div',
                  { style: { ...styles.hint, ...(routeTestResult.ok ? {} : styles.error) } },
                  routeTestResult.ok
                    ? `${routeTestResult.target === 'fallback' ? translate('routeTest.fallback') : translate('routeTest.primary')}：${translate('routeTest.ok')}（${routeTestResult.ms}ms）　${translate('routeTest.echo')}：${routeTestResult.translation}`
                    : `${routeTestResult.target === 'fallback' ? translate('routeTest.fallback') : translate('routeTest.primary')}：${routeTestResult.error}`,
                ),
            stats !== null && stats.lastError !== null
              ? h('div', { style: styles.error }, `${translate('row.lastError')}：${stats.lastError}`)
              : null,
          ),
          h(
            'div',
            { style: styles.saveBar },
            dirtyFlag
              ? h('span', { style: { ...styles.unsavedBadge, flex: 1 } }, translate('save.unsaved'))
              : h('span', { style: { ...styles.hint, flex: 1 } }, translate('save.nothing')),
            h(
              'button',
              {
                style: { ...styles.button, ...(dirtyFlag || saving ? null : styles.buttonMuted) },
                type: 'button',
                onClick: discardDraft,
                disabled: !dirtyFlag || saving,
              },
              translate('button.discard'),
            ),
            h(
              'button',
              {
                style: { ...styles.button, ...(dirtyFlag || saving ? null : styles.buttonMuted) },
                type: 'button',
                onClick: saveAll,
                disabled: !dirtyFlag || saving,
                title: dirtyFlag ? translate('button.saveHint') : translate('button.saveIdle'),
              },
              saving ? translate('save.saving') : translate('button.save'),
            ),
          ),
          group('group.basic', draft === null ? null : BOOLEAN_FIELDS.map(booleanRow)),
          group('group.model', [
            providerSelect(),
            modelSelect(),
            models !== null && models.ollama !== undefined && models.ollama !== null && models.ollama.found
              ? h('div', { style: styles.hint }, `${translate('models.ollamaFound')}：${models.ollama.endpoint}`)
              : null,
            h(
              'div',
              { style: { ...styles.row, flexWrap: 'wrap' } },
              h('button', { style: styles.chip, type: 'button', onClick: fetchModels }, translate('button.fetchModels')),
              h(
                'button',
                { style: styles.chip, type: 'button', onClick: () => edit({ provider: '', model: '' }) },
                translate('button.clearRoute'),
              ),
            ),
            h('div', { style: styles.hint }, translate('setting.modelHint')),
            draft === null ? null : numberRow('setting.chunk', 'setting.chunkHint', 'maxChunkChars', 'unit.chars', 1),
            draft !== null && probeFailedChannels.includes(draft.provider)
              ? h(
                  'div',
                  { style: { ...styles.hint, ...styles.error } },
                  h('div', { style: { fontWeight: 600 } }, translate('catalog.probeFailed')),
                  h('div', null, translate('catalog.probeFailedBody')),
                  catalogWarning !== ''
                    ? h('div', { style: styles.mono }, catalogWarning)
                    : null,
                )
              : null,
          ]),
          group('group.watchdog', [
            draft === null
              ? null
              : h(
                  'div',
                  { style: styles.watchdogRow },
                  h('span', { style: styles.watchdogSide }, translate('watchdog.from')),
                  h('span', { style: styles.watchdogArrow }, '──▶'),
                  h(
                    'span',
                    { style: styles.watchdogMid },
                    translate('watchdog.wait'),
                    h(NumberInput, {
                      value: draft.fallbackIdleMs ?? 0,
                      factor: 1000,
                      onCommit: (raw) => edit({ fallbackIdleMs: raw }),
                    }),
                    translate('unit.seconds'),
                  ),
                  h('span', { style: styles.watchdogArrow }, '──▶'),
                  h('span', { style: styles.watchdogSideRight }, translate('watchdog.to')),
                ),
            h('div', { style: styles.hintMultiline }, translate('watchdog.hint')),
          ]),
          group('group.fallback', [
            fallbackProviderSelect(),
            fallbackModelSelect(),
            draft === null
              ? null
              : h(
                  'div',
                  { style: styles.field },
                  h(
                    'div',
                    { style: styles.row },
                    h('span', { style: { ...styles.label, fontWeight: 600 } }, translate('setting.fallbackChunk')),
                    h(NumberInput, {
                      value: draft.fallbackChunkChars ?? 0,
                      onCommit: (raw) => edit({ fallbackChunkChars: raw }),
                    }),
                    h('span', { style: styles.hint }, translate('unit.chars')),
                  ),
                  h('div', { style: styles.hint }, translate('setting.fallbackChunkHint')),
                ),
            h('div', { style: styles.hint }, translate('setting.fallbackHint')),
          ]),
          group('group.advanced', [
            h(
              'div',
              { style: styles.field },
              h(
                'div',
                { style: styles.row },
                h('span', { style: styles.label }, translate('setting.language')),
                h(
                  'div',
                  { style: { width: 150 } },
                  h(Dropdown, {
                    key: 'session-translator-language',
                    value: draft === null ? 'zh-CN' : draft.targetLanguage,
                    options: (state === null ? [] : state.languages).map((entry) => ({ id: entry.id, label: entry.label })),
                    onChange: (value) => edit({ targetLanguage: value }),
                  }),
                ),
              ),
            ),
            draft === null ? null : numberRow('setting.maxInput', 'setting.maxInputHint', 'maxInputChars', 'unit.chars', 1),
            draft === null ? null : numberInput({ key: 'concurrency', label: 'setting.concurrency', unit: 'unit.entries' }),
            h(
              'div',
              { style: { ...styles.row, flexWrap: 'wrap' } },
              h('button', { style: styles.chip, type: 'button', onClick: clearCache }, translate('button.clearCache')),
              h(
                'button',
                {
                  style: styles.chip,
                  type: 'button',
                  onClick: () => {
                    if (state !== null && state.defaults !== undefined) edit(state.defaults)
                  },
                },
                translate('button.reset'),
              ),
            ),
          ]),
          group('group.test', [
            h('textarea', {
              style: styles.textarea,
              value: testInput,
              placeholder: translate('test.placeholder'),
              onChange: (event) => setTestInput(event.target.value),
            }),
            h(
              'div',
              { style: styles.row },
              h(
                'button',
                { style: styles.button, type: 'button', onClick: runTest, disabled: testing || draft === null || testInput.trim() === '' },
                testing ? translate('test.running') : translate('button.test'),
              ),
            ),
            testResult === null
              ? null
              : h(
                  'div',
                  { style: { ...styles.result, ...(testResult.ok ? {} : styles.error) } },
                  testResult.ok ? testResult.text : `${translate('test.failed')}：${testResult.text}`,
                ),
          ]),
        )
      }

      function LocaleAwareSection() {
        const [, bump] = React.useReducer((count) => count + 1, 0)
        React.useEffect(() => {
          if (locale === undefined || typeof locale.subscribe !== 'function') return undefined
          return locale.subscribe(() => bump())
        }, [])
        return h(Section)
      }

      return LocaleAwareSection
    }

    // ------------------------------------------------------------------- wiring

    function apply(ctx) {
      const locale = ctx !== undefined && typeof ctx.get === 'function' ? ctx.get('locale') : undefined

      if (locale !== undefined && typeof locale.register === 'function') {
        try {
          ctx.effect(() => {
            const disposers = [
              locale.register(LOCALE_NS, 'zh', MESSAGES.zh),
              locale.register(LOCALE_NS, 'en', MESSAGES.en),
            ]
            return () => {
              for (const dispose of disposers) dispose()
            }
          })
        } catch (error) {
          console.warn('session-translator: locale registration failed', error)
        }
      }
      if (locale !== undefined && typeof locale.bind === 'function') {
        const bound = locale.bind(LOCALE_NS)
        t = (key, params) => bound(key, params)
      }

      if (ctx !== undefined) {
        sessionKeySource = () => {
          let sessions
          try {
            sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : undefined
          } catch {
            sessions = undefined
          }
          if (sessions === undefined) sessions = ctx.sessions
          const snap = sessions?.list?.getSnapshot?.()
          const byId = snap?.byId
          let currentId = ''
          if (byId !== null && typeof byId === 'object') {
            let bestAt = -Infinity
            for (const [id, rec] of Object.entries(byId)) {
              if (rec === null || typeof rec !== 'object') continue
              if ((rec.retainedBy?.mainView ?? 0) <= 0) continue
              const at = typeof rec.updatedAt === 'number' ? rec.updatedAt : 0
              if (at > bestAt) {
                bestAt = at
                currentId = id
              }
            }
          }
          return currentId
        }
      }

      // err-i18n surface: independent of the slot system, wrapped in ctx.effect()
      // so listeners and timers die with the plugin (HMR reloads one module
      // without reloading the page).
      try {
        ctx.effect(() => {
          const owner = startTranslator(locale, () => {
            try {
              const { MarkdownText } = require('@deepseek-ai/dsh-client-ui-primitives')
              const { createRoot } = require('react-dom/client')
              return MarkdownText != null && typeof createRoot === 'function'
                ? createTrajectoryTranslation(() => ctx.get('uiConversation'), MarkdownText, createRoot) : null
            } catch (error) {
              console.warn('session-translator: trajectory is unavailable', error)
              return null
            }
          })
          return () => stopTranslator(owner)
        })
      } catch (error) {
        console.warn('session-translator: err-i18n failed to start', error)
      }

      const slots = ctx !== undefined && typeof ctx.get === 'function' ? ctx.get('slots') : undefined
      if (slots === undefined) return
      const Section = createSection(t, locale)

      // Reasoning body: replace the official DefaultReasoningBody (priority 100)
      // with our wrapper. Smaller priority wins, so the default (0) takes over.
      slots.inject('conversation.chat.reasoning.body', () =>
        slots.register(
          {
            name: 'conversation.chat.reasoning.body',
            locale: LOCALE_NS,
            inject: (sessionId) => ({
              translate: (text) => requestTranslation(text, { sessionKey: sessionId }).then((payload) => String(payload.translation ?? '')),
            }),
          },
          TranslationBody,
        ),
      )

      // Settings under Plugins → dsh-session-translator (keyed slot).
      slots.inject('plugins.bundle.config', () =>
        slots.register(
          {
            name: 'plugins.bundle.config',
            key: 'dsh-session-translator',
          },
          Section,
        ),
      )
    }

    module.exports.apply = apply
    module.exports.inject = ['slots', 'sessions']
    return module.exports
  },
})
