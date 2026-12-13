import { registerHttp } from './http.js'

export const name = 'dsh-fast-bolt'
export const inject = ['llm', 'sessions']

const OPENAI_APIS = new Set(['openai-completions', 'openai-responses', 'openai-codex-responses'])
const ANTHROPIC_API = 'anthropic-messages'
const ANTHROPIC_FAST_BETA = 'fast-mode-2026-02-01'
const EXCLUDED_MODALITY = /(?:^|[-_])(?:image|audio|realtime|tts|whisper|embedding|rerank|ocr|asr|video|i2v|t2v|t2i)(?:$|[-_])/i

function detectModelFamily(model) {
  if (typeof model !== 'string') return null
  const raw = model.trim()
  if (!raw) return null
  const base = raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw
  if (EXCLUDED_MODALITY.test(base)) return null
  if (/^(?:gpt-|chatgpt-|codex|o1(?:$|[-.])|o3(?:$|[-.])|o4(?:$|[-.]))/i.test(base)) return 'openai'
  if (/^claude-/i.test(base)) return 'anthropic'
  return null
}

function routeKey(provider, model) {
  return JSON.stringify([provider, model])
}

function adapterFor(llm, provider) {
  const adapter = llm.adapters?.get(provider)?.adapter
  return adapter?.constructor?.name === 'PiAiAdapter'
    && typeof adapter.current === 'function'
    && typeof adapter.streamWithSnapshot === 'function'
    ? adapter
    : undefined
}

function matches(route, adapter, snapshot) {
  return snapshot !== undefined && route?.adapter?.deref() === adapter && route?.snapshot?.deref() === snapshot
}

function mergeBetaHeader(headers, beta) {
  const existing = headers.get('anthropic-beta')
  if (!existing) {
    headers.set('anthropic-beta', beta)
    return
  }
  const parts = existing.split(',').map(s => s.trim()).filter(Boolean)
  if (!parts.includes(beta)) {
    parts.push(beta)
    headers.set('anthropic-beta', parts.join(','))
  }
}

function installBridge(adapter, isActive) {
  if (Object.hasOwn(adapter, 'streamWithSnapshot')) {
    throw new Error('dsh-fast-bolt cannot coexist with another pi-ai request wrapper.')
  }
  const original = adapter.streamWithSnapshot
  function wrapped(options, snapshot) {
    if (options.sessionId === undefined || options.purpose !== undefined) {
      return original.call(this, options, snapshot)
    }
    if (!isActive(options.sessionId, options.provider, options.model, this, snapshot)) {
      return original.call(this, options, snapshot)
    }
    const models = snapshot.models
    const requestModels = {
      getModel: models.getModel.bind(models),
      streamSimple(model, context, streamOptions) {
        const previousPayload = streamOptions.onPayload
        const headers = new Headers(streamOptions.headers)
        const isAnthropic = model.api === ANTHROPIC_API
        if (isAnthropic) {
          mergeBetaHeader(headers, ANTHROPIC_FAST_BETA)
        }
        return models.streamSimple(model, context, {
          ...streamOptions,
          headers: Object.fromEntries(headers),
          async onPayload(payload, wireModel) {
            const prepared = (await previousPayload?.(payload, wireModel)) ?? payload
            if (prepared === null || typeof prepared !== 'object' || Array.isArray(prepared)) {
              return prepared
            }
            return isAnthropic
              ? { ...prepared, speed: 'fast' }
              : { ...prepared, service_tier: 'priority' }
          },
        })
      },
    }
    return original.call(this, options, { ...snapshot, models: requestModels })
  }
  Object.defineProperty(adapter, 'streamWithSnapshot', {
    value: wrapped,
    configurable: true,
    writable: true,
  })
  const target = new WeakRef(adapter)
  return () => {
    const live = target.deref()
    if (live && Object.getOwnPropertyDescriptor(live, 'streamWithSnapshot')?.value === wrapped) {
      Reflect.deleteProperty(live, 'streamWithSnapshot')
    }
  }
}

export function apply(ctx) {
  const bySession = new WeakMap()
  const bridges = new WeakSet()

  function putEntry(session, key, entry) {
    let rows = bySession.get(session)
    if (rows === undefined) {
      rows = new Map()
      bySession.set(session, rows)
    }
    rows.set(key, entry)
  }

  function routeOf(provider, model) {
    const family = detectModelFamily(model)
    if (!family) return { supported: false, error: 'unsupported-model' }
    const adapter = adapterFor(ctx.llm, provider)
    const snapshot = adapter?.current()
    const api = snapshot?.models.getModel(provider, model)?.api
    if (!OPENAI_APIS.has(api) && api !== ANTHROPIC_API) {
      return { supported: false, error: 'unsupported-transport' }
    }
    if (!bridges.has(adapter) && Object.hasOwn(adapter, 'streamWithSnapshot')) {
      return { supported: false, error: 'bridge-conflict' }
    }
    return { supported: true, error: null, adapter, snapshot, api, family }
  }

  function isActive(sessionId, provider, model, adapter, snapshot) {
    const session = ctx.sessions.get(sessionId)
    if (session === undefined) return false
    const entry = bySession.get(session)?.get(routeKey(provider, model))
    if (!entry?.enabled) return false
    return matches(entry.route, adapter, snapshot)
  }

  function approve(route) {
    if (!bridges.has(route.adapter)) {
      ctx.effect(() => installBridge(route.adapter, isActive))
      bridges.add(route.adapter)
    }
    return {
      adapter: new WeakRef(route.adapter),
      snapshot: new WeakRef(route.snapshot),
    }
  }

  function viewOf(session, { provider, model }) {
    const route = routeOf(provider, model)
    if (!route.supported) {
      return { enabled: false, supported: false, reason: route.error }
    }
    const entry = session ? bySession.get(session)?.get(routeKey(provider, model)) : undefined
    const enabled = Boolean(entry?.enabled && matches(entry.route, route.adapter, route.snapshot))
    return { enabled, supported: true, reason: null }
  }

  const control = {
    read: viewOf,
    set(session, active, enabled) {
      if (!session) return { error: 'session-unavailable' }
      const route = routeOf(active.provider, active.model)
      if (!route.supported) return { error: route.error }
      const key = routeKey(active.provider, active.model)
      putEntry(session, key, {
        enabled: Boolean(enabled),
        route: enabled ? approve(route) : null,
      })
      return { view: viewOf(session, active) }
    },
  }

  ctx.inject(['connection', 'agents', 'sessionController'], child => {
    child.effect(() => registerHttp(child, control), 'fast-bolt: composer controls')
  })
}
