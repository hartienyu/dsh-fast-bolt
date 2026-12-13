window.__ModuleLoader__.load({
  id: 'dsh-fast-bolt',
  factory(require) {
    const React = require('react')
    const { createElement: h, useCallback, useEffect, useRef, useState, useSyncExternalStore } = React

    const NS = 'fast-bolt'
    const SLOT = 'conversation.input.right'
    const STYLE_ID = 'dsh-fast-bolt/chip.css'
    const BOLT = 'M9.7 1.4 4.1 9.2h3.5l-1.3 5.4 5.6-7.9H8.4l1.3-5.3Z'
    const EXCLUDED_MODALITY = /(?:^|[-_])(?:image|audio|realtime|tts|whisper|embedding|rerank|ocr|asr|video|i2v|t2v|t2i)(?:$|[-_])/i

    function isSupportedModelName(model) {
      if (typeof model !== 'string') return false
      const raw = model.trim()
      if (!raw) return false
      const base = raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw
      if (EXCLUDED_MODALITY.test(base)) return false
      return /^(?:gpt-|chatgpt-|codex|o1(?:$|[-.])|o3(?:$|[-.])|o4(?:$|[-.])|claude-)/i.test(base)
    }

    const zh = {
      'chip.on': 'Fast 模式已开启',
      'chip.off': 'Fast 模式已关闭',
      'chip.titleOn': 'Fast 模式：已开启（仅本会话）· 点击关闭',
      'chip.titleOff': 'Fast 模式：已关闭 · 点击开启',
      'chip.unsupported': '当前模型不支持 Fast 模式',
      'chip.unsupportedTransport': '当前模型路由不支持 Fast 模式',
      'chip.conflict': '当前路由存在其他加速插件冲突',
      'chip.error': 'Fast 模式状态同步失败，点击重试',
    }

    const en = {
      'chip.on': 'Fast mode is on',
      'chip.off': 'Fast mode is off',
      'chip.titleOn': 'Fast mode: on (this conversation) · click to turn off',
      'chip.titleOff': 'Fast mode: off · click to turn on',
      'chip.unsupported': 'Fast mode is not supported for this model',
      'chip.unsupportedTransport': 'Fast mode is not supported on this route',
      'chip.conflict': 'Another request wrapper is active on this route',
      'chip.error': 'Failed to sync fast mode state · click to retry',
    }

    const CSS = [
      '.fb-chip{display:inline-flex;align-items:center;min-width:0;flex:none;position:relative}',
      '.fb-chip__button{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;',
      'width:28px;height:28px;padding:0;margin:0;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;',
      'color:var(--dsw-alias-label-tertiary,#8b8b8b);font:inherit;line-height:1;cursor:pointer;',
      'transition:background-color .12s ease,color .12s ease,opacity .12s ease}',
      '.fb-chip__button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));',
      'color:var(--dsw-alias-label-secondary,#5c5c5c)}',
      '.fb-chip__button[data-on="true"]{color:var(--dsw-alias-label-primary,#141414)}',
      '.fb-chip__button[data-busy="true"]{opacity:.55;cursor:progress}',
      '.fb-chip__button:disabled{opacity:.32;cursor:not-allowed}',
      '.fb-chip__button:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid ',
      'var(--dsw-alias-state-business-primary,#4d6bfe);outline-offset:2px}',
      '.fb-chip__button svg{display:block;flex:none}',
    ].join('')

    async function requestState(payload, signal) {
      const url = new URL('api/dsh-fast-bolt/state', document.baseURI)
      const carrier = globalThis.__DSH_TRANSPORT__?.fetch
      const init = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      }
      const response = await (carrier ? carrier(url.href, init) : globalThis.fetch(url.href, init))
      const value = await response.json()
      if (!response.ok) return { error: typeof value?.error === 'string' ? value.error : 'transport-error' }
      return { view: value }
    }

    function FastBoltButton({ sessionId, provider, model, t, subscribe }) {
      const modelSupported = isSupportedModelName(model)
      const task = useRef(null)
      const [enabled, setEnabled] = useState(false)
      const [routeSupported, setRouteSupported] = useState(modelSupported)
      const [reason, setReason] = useState(modelSupported ? null : 'unsupported-model')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(false)

      const sync = useCallback(async (nextEnabled) => {
        if (!modelSupported || !sessionId || !provider || !model) {
          setEnabled(false)
          setRouteSupported(false)
          setReason('unsupported-model')
          setError(false)
          return
        }
        if (task.current?.write) return
        task.current?.controller.abort()
        const write = typeof nextEnabled === 'boolean'
        const call = { controller: new AbortController(), write }
        task.current = call
        if (write) setBusy(true)
        setError(false)
        try {
          const body = write
            ? { action: 'set', sessionId, provider, model, enabled: nextEnabled }
            : { action: 'read', sessionId, provider, model }
          const res = await requestState(body, call.controller.signal)
          if (task.current !== call || call.controller.signal.aborted) return
          if (res.error) {
            if (res.error === 'unsupported-model' || res.error === 'unsupported-transport' || res.error === 'bridge-conflict') {
              setEnabled(false)
              setRouteSupported(false)
              setReason(res.error)
            } else {
              setError(true)
            }
            return
          }
          setEnabled(Boolean(res.view?.enabled))
          setRouteSupported(Boolean(res.view?.supported))
          setReason(res.view?.reason ?? null)
        } catch {
          if (task.current === call && !call.controller.signal.aborted) {
            setError(true)
          }
        } finally {
          if (task.current === call) {
            task.current = null
            if (write) setBusy(false)
          }
        }
      }, [modelSupported, sessionId, provider, model])

      useEffect(() => {
        void sync()
        const dispose = subscribe(sessionId, () => { void sync() })
        return () => {
          task.current?.controller.abort()
          task.current = null
          dispose()
        }
      }, [sync, sessionId, subscribe])

      const canClick = modelSupported && routeSupported
      const on = canClick && enabled
      const title = !canClick
        ? reason === 'unsupported-transport'
          ? t('chip.unsupportedTransport')
          : reason === 'bridge-conflict'
            ? t('chip.conflict')
            : t('chip.unsupported')
        : error
          ? t('chip.error')
          : t(on ? 'chip.titleOn' : 'chip.titleOff')

      return h(
        'span',
        { className: 'fb-chip', title },
        h(
          'button',
          {
            type: 'button',
            className: 'fb-chip__button',
            disabled: !canClick,
            'data-on': on ? 'true' : 'false',
            'data-busy': busy ? 'true' : 'false',
            'aria-pressed': on,
            'aria-label': canClick ? t(on ? 'chip.on' : 'chip.off') : title,
            onClick: () => {
              if (!canClick || busy) return
              void sync(!on)
            },
          },
          h(
            'svg',
            { viewBox: '0 0 16 16', width: 15, height: 15, 'aria-hidden': 'true', focusable: 'false' },
            h('path', {
              d: BOLT,
              fill: on ? 'currentColor' : 'none',
              stroke: 'currentColor',
              strokeWidth: on ? 0.9 : 1.25,
              strokeLinejoin: 'round',
              strokeLinecap: 'round',
            }),
          ),
        ),
      )
    }

    function FastBoltChip(props) {
      const { directory, subscribe, t } = props
      const chat =
        typeof props.sessionId === 'string' && props.sessionId !== ''
          ? props.sessionId
          : typeof props.chatId === 'string' && props.chatId !== ''
            ? props.chatId
            : undefined
      const current = useSyncExternalStore(directory.subscribe, directory.current)
      const provider = current?.provider ?? ''
      const model = current?.model ?? ''
      return h(FastBoltButton, {
        key: `${chat ?? ''}|${provider}|${model}`,
        sessionId: chat,
        provider,
        model,
        t,
        subscribe,
      })
    }

    return {
      inject: ['slots', 'locale', 'modelDirectories', 'remote'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, 'zh-CN': zh, en }), 'fast-bolt: dictionaries')

        ctx.effect(() => {
          if (typeof document === 'undefined') return
          const selector = `style[data-plugin-css=${JSON.stringify(STYLE_ID)}]`
          if (document.querySelector(selector) !== null) return
          const tag = document.createElement('style')
          tag.dataset.plugin = 'dsh-fast-bolt'
          tag.dataset.pluginCss = STYLE_ID
          tag.textContent = CSS
          document.head.appendChild(tag)
          return () => tag.remove()
        }, 'fast-bolt: chip styles')

        const listeners = new Map()
        const signalAll = () => {
          for (const group of listeners.values()) {
            for (const fn of group) fn()
          }
        }
        const subscribe = (id, listener) => {
          if (!id) return () => {}
          let group = listeners.get(id)
          if (!group) {
            group = new Set()
            listeners.set(id, group)
          }
          group.add(listener)
          return () => {
            group.delete(listener)
            if (!group.size) listeners.delete(id)
          }
        }

        ctx.remote.$on('llm/adapters-updated', signalAll)
        ctx.on('connection/reset', signalAll)

        ctx.slots.inject(SLOT, () => ctx.slots.register({
          name: SLOT,
          id: 'fast-bolt',
          order: 70,
          locale: NS,
          inject(sessionId) {
            const store = ctx.modelDirectories.directoryFor(sessionId).store
            return {
              chatId: typeof sessionId === 'string' ? sessionId : undefined,
              directory: {
                subscribe: listener => store.subscribe(listener),
                current: () => store.getSnapshot().current,
              },
              subscribe,
            }
          },
        }, FastBoltChip))
      },
    }
  },
})
