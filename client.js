window.__ModuleLoader__.load({
  id: 'dsh-forge-gitlab-intranet',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    /** Client locale namespace of this plugin's configuration form. */
    const NS = 'forgeGitlabIntranet'

    /** `plugins.row.config` key for the row this package's patch inserts. */
    const ROW_KEY = 'dsh-forge-gitlab-intranet#forge-gitlab-intranet'

    /** A GitLab host with an optional port; the Host Config schema applies the same rule. */
    const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d+)?$/i

    /** Text with a URL scheme, from which the form takes both host and protocol. */
    const URL_FORM = /^[a-z][a-z0-9+.-]*:\/\//i

    const zh = {
      summary: '配置 GitLab 主机和 HTTP/HTTPS 协议',
      title: 'GitLab 主机与协议',
      hint: '添加内网 GitLab 主机名（可带端口），或直接粘贴完整的 HTTP/HTTPS URL。协议为“自动”时跟随 glab 登录配置。',
      placeholder: '例如 gitlab.example.com、http://gitlab.internal:8080',
      add: '添加主机',
      addLabel: '要添加的 GitLab 主机或 URL',
      protocol: '协议',
      protocolFor: '{host} 的协议',
      protocolAuto: '自动（按 glab 配置）',
      protocolHttp: 'HTTP',
      protocolHttps: 'HTTPS',
      remove: '移除',
      removeFor: '移除 {host}',
      empty: '尚未配置主机。',
      save: '保存',
      saving: '保存中…',
      saved: '已保存',
      discard: '放弃修改',
      loading: '正在读取插件配置…',
      unavailable: '插件配置暂不可用。',
      readOnly: '当前配置为只读，无法保存。',
      invalid: '主机格式不正确。请输入 host[:port] 或完整的 HTTP/HTTPS URL。',
      duplicate: '{host} 已在列表中。',
      saveFailed: '保存失败，Host 未接受这些配置。',
      hintAfterSave: '保存后该主机即可出现在代码评审的变更请求列表中；请同时用 glab 登录这个主机。',
    }

    const en = {
      summary: 'Configure GitLab hosts and HTTP/HTTPS protocols',
      title: 'GitLab hosts and protocols',
      hint: 'Add an intranet GitLab host (optionally with a port), or paste a full HTTP/HTTPS URL. Auto follows the protocol reported by your glab login.',
      placeholder: 'for example gitlab.example.com or http://gitlab.internal:8080',
      add: 'Add host',
      addLabel: 'GitLab host or URL to add',
      protocol: 'Protocol',
      protocolFor: 'Protocol for {host}',
      protocolAuto: 'Auto (from glab)',
      protocolHttp: 'HTTP',
      protocolHttps: 'HTTPS',
      remove: 'Remove',
      removeFor: 'Remove {host}',
      empty: 'No hosts configured yet.',
      save: 'Save',
      saving: 'Saving…',
      saved: 'Saved',
      discard: 'Discard changes',
      loading: 'Loading plugin configuration…',
      unavailable: 'Plugin configuration is not available.',
      readOnly: 'This configuration is read-only and cannot be saved.',
      invalid: 'Invalid host. Enter host[:port] or a full HTTP/HTTPS URL.',
      duplicate: '{host} is already in the list.',
      saveFailed: 'Save failed: the Host did not accept the configuration.',
      hintAfterSave: 'After saving, sign in to the host with glab so the change request lists can use it.',
    }

    const STYLE = [
      '.dsh-gfgi { display: flex; flex-direction: column; gap: 12px; max-width: 760px; padding: 8px 0; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 1.5; }',
      '.dsh-gfgi-hint { margin: 0; color: var(--dsw-alias-label-tertiary); }',
      '.dsh-gfgi-list { margin: 0; padding: 0; list-style: none; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-3); overflow: hidden; }',
      '.dsh-gfgi-row { display: flex; align-items: center; gap: 10px; padding: 10px 12px; min-height: 48px; box-sizing: border-box; }',
      '.dsh-gfgi-row + .dsh-gfgi-row { border-top: 0.5px solid var(--dsw-alias-border-l4); }',
      '.dsh-gfgi-host { flex: 1; min-width: 0; overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }',
      '.dsh-gfgi-protocol { display: flex; align-items: center; gap: 6px; color: var(--dsw-alias-label-tertiary); }',
      '.dsh-gfgi-input, .dsh-gfgi-select { height: 34px; box-sizing: border-box; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; }',
      '.dsh-gfgi-input { flex: 1; min-width: 180px; padding: 0 12px; }',
      '.dsh-gfgi-select { padding: 0 8px; max-width: 220px; }',
      '.dsh-gfgi-input::placeholder { color: var(--dsw-alias-label-tertiary); }',
      '.dsh-gfgi-input:focus-visible, .dsh-gfgi-select:focus-visible, .dsh-gfgi-button:focus-visible { outline: none; border-color: var(--dsw-alias-state-business-primary); box-shadow: 0 0 0 2px var(--dsw-alias-state-business-primary); }',
      '.dsh-gfgi-input:disabled, .dsh-gfgi-select:disabled, .dsh-gfgi-button:disabled { opacity: 0.45; cursor: default; }',
      '.dsh-gfgi-add { display: flex; gap: 8px; align-items: stretch; }',
      '.dsh-gfgi-button { appearance: none; height: 34px; padding: 0 12px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; cursor: pointer; white-space: nowrap; }',
      '.dsh-gfgi-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }',
      '.dsh-gfgi-remove { flex: none; }',
      '.dsh-gfgi-footer { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }',
      '.dsh-gfgi-save { background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-layer-3); border-color: transparent; }',
      '.dsh-gfgi-problem { flex: 1; margin: 0; min-width: 200px; color: var(--dsw-alias-state-error-primary); }',
      '.dsh-gfgi-empty { margin: 0; padding: 12px; color: var(--dsw-alias-label-tertiary); text-align: center; }',
      '.dsh-gfgi-notice { margin: 0; color: var(--dsw-alias-label-tertiary); font-size: 12px; }',
    ].join('\n')

    /**
     * Read one textbox entry. A full URL contributes its scheme to the protocol; a bare host keeps the selected
     * fallback protocol. Paths are refused because the provider addresses GitLab at the host root.
     * @param {string} text - what the reader typed.
     * @param {'auto'|'http'|'https'} fallback - protocol used when the text has no URL scheme.
     * @returns {{ host: string, protocol: 'auto'|'http'|'https' } | null | undefined} the row, null for invalid text, or undefined for blank text.
     */
    function parseHostInput(text, fallback) {
      const trimmed = text.trim()
      if (trimmed === '') return undefined
      let host = trimmed
      let protocol = fallback
      if (URL_FORM.test(trimmed)) {
        let parsed
        try { parsed = new URL(trimmed) } catch { return null }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
        if (parsed.username !== '' || parsed.password !== '' || parsed.search !== '' || parsed.hash !== '') return null
        if (parsed.pathname !== '' && parsed.pathname !== '/') return null
        host = parsed.host
        protocol = parsed.protocol === 'http:' ? 'http' : 'https'
      }
      host = host.toLowerCase()
      if (!HOST.test(host)) return null
      return { host, protocol }
    }

    /**
     * Turn a Config value into editable rows. `auto` is represented by the absence of a `hostProtocols` entry in Config.
     * @param {unknown} value - the accepted Config section.
     * @returns {{ host: string, protocol: 'auto'|'http'|'https' }[]} normalised host rows.
     */
    function rowsFromConfig(value) {
      if (value === null || typeof value !== 'object') return []
      const hosts = Array.isArray(value.hosts) ? value.hosts : []
      const protocols = value.hostProtocols !== null && typeof value.hostProtocols === 'object' ? value.hostProtocols : {}
      const selected = new Map()
      for (const [host, protocol] of Object.entries(protocols)) {
        if (protocol === 'http' || protocol === 'https') selected.set(host.toLowerCase(), protocol)
      }
      const seen = new Set()
      const rows = []
      for (const raw of hosts) {
        if (typeof raw !== 'string') continue
        const host = raw.toLowerCase()
        if (!HOST.test(host) || seen.has(host)) continue
        seen.add(host)
        rows.push({ host, protocol: selected.get(host) ?? 'auto' })
      }
      return rows
    }

    /** A stable comparison key for the staged rows. */
    function signatureOf(rows) {
      return JSON.stringify(rows.map(row => [row.host, row.protocol]))
    }

    /** Build the two Host Config operations saved together. */
    function configOps(rows) {
      const hosts = []
      const hostProtocols = {}
      for (const row of rows) {
        hosts.push(row.host)
        if (row.protocol === 'http' || row.protocol === 'https') hostProtocols[row.host] = row.protocol
      }
      return [
        { op: 'set', path: ['hosts'], value: hosts },
        { op: 'set', path: ['hostProtocols'], value: hostProtocols },
      ]
    }

    /**
     * The row's configuration page in Plugins. It stages host additions, removals and protocol choices and writes
     * `hosts` and `hostProtocols` in one atomic Config mutation through the page-owned form.
     */
    function GitLabIntranetSettings(props) {
      const form = props.form
      const state = form === undefined ? undefined : form.state
      const savedRows = rowsFromConfig(state === undefined ? undefined : state.value)
      const saved = signatureOf(savedRows)
      const [rows, setRows] = useState(savedRows)
      const [draft, setDraft] = useState('')
      const [problem, setProblem] = useState(null)
      const [saving, setSaving] = useState(false)

      // Re-seed only when the Host accepted a new revision, not when this component re-renders with local edits.
      useEffect(() => {
        setRows(rowsFromConfig(state === undefined ? undefined : state.value))
        setProblem(null)
        setDraft('')
      }, [state === undefined ? undefined : state.revision])

      const t = props.t === undefined ? key => zh[key] ?? key : props.t
      if (props.view === 'summary') return t('summary')
      if (state === undefined || state.status === 'loading') {
        return h('p', { className: 'dsh-gfgi-hint', role: 'status' }, t('loading'))
      }
      if (state.status !== 'ready') {
        return h('p', { className: 'dsh-gfgi-hint', role: 'status' }, t('unavailable'))
      }

      const writable = state.writable === true
      const dirty = signatureOf(rows) !== saved
      const add = () => {
        const parsed = parseHostInput(draft, 'auto')
        if (parsed === undefined) return
        if (parsed === null) { setProblem(t('invalid')); return }
        if (rows.some(row => row.host === parsed.host)) { setProblem(t('duplicate', { host: parsed.host })); return }
        setRows([...rows, parsed])
        setDraft('')
        setProblem(null)
      }
      const remove = host => {
        setRows(rows.filter(row => row.host !== host))
        setProblem(null)
      }
      const changeProtocol = (host, protocol) => {
        setRows(rows.map(row => row.host === host ? { ...row, protocol } : row))
        setProblem(null)
      }
      const discard = () => {
        setRows(savedRows)
        setDraft('')
        setProblem(null)
      }
      const save = async () => {
        if (!writable || saving || !dirty) return
        setSaving(true)
        setProblem(null)
        try {
          const accepted = await form.mutate(configOps(rows), state.revision)
          if (!accepted) setProblem(t('saveFailed'))
        } catch {
          setProblem(t('saveFailed'))
        } finally {
          setSaving(false)
        }
      }

      const hostRows = rows.length === 0
        ? h('p', { className: 'dsh-gfgi-empty' }, t('empty'))
        : h('ul', { className: 'dsh-gfgi-list' }, rows.map(row => h('li', { key: row.host, className: 'dsh-gfgi-row' },
          h('span', { className: 'dsh-gfgi-host' }, row.host),
          h('label', { className: 'dsh-gfgi-protocol' },
            h('span', null, t('protocol')),
            h('select', {
              className: 'dsh-gfgi-select',
              value: row.protocol,
              disabled: !writable || saving,
              'aria-label': t('protocolFor', { host: row.host }),
              onChange: event => changeProtocol(row.host, event.target.value),
            },
            h('option', { value: 'auto' }, t('protocolAuto')),
            h('option', { value: 'http' }, t('protocolHttp')),
            h('option', { value: 'https' }, t('protocolHttps')),
            ),
          ),
          h('button', {
            type: 'button',
            className: 'dsh-gfgi-button dsh-gfgi-remove',
            disabled: !writable || saving,
            'aria-label': t('removeFor', { host: row.host }),
            onClick: () => remove(row.host),
          }, t('remove')),
        )))

      return h('div', { className: 'dsh-gfgi' },
        h('style', null, STYLE),
        h('h3', { className: 'dsh-gfgi-title' }, t('title')),
        h('p', { className: 'dsh-gfgi-hint' }, t('hint')),
        hostRows,
        h('div', { className: 'dsh-gfgi-add' },
          h('input', {
            className: 'dsh-gfgi-input',
            type: 'text',
            value: draft,
            placeholder: t('placeholder'),
            'aria-label': t('addLabel'),
            autoComplete: 'off',
            autoCapitalize: 'none',
            spellCheck: false,
            disabled: !writable || saving,
            onChange: event => { setDraft(event.target.value); setProblem(null) },
            onKeyDown: event => {
              if (event.key === 'Enter' && !event.nativeEvent?.isComposing) { event.preventDefault(); add() }
            },
          }),
          h('button', {
            type: 'button',
            className: 'dsh-gfgi-button',
            disabled: !writable || saving || draft.trim() === '',
            onClick: add,
          }, t('add')),
        ),
        h('p', { className: 'dsh-gfgi-notice' }, t('hintAfterSave')),
        !writable ? h('p', { className: 'dsh-gfgi-hint', role: 'status' }, t('readOnly')) : null,
        h('div', { className: 'dsh-gfgi-footer' },
          problem === null ? null : h('p', { className: 'dsh-gfgi-problem', role: 'alert' }, problem),
          h('button', {
            type: 'button',
            className: 'dsh-gfgi-button',
            disabled: !writable || saving || !dirty,
            onClick: discard,
          }, t('discard')),
          h('button', {
            type: 'button',
            className: 'dsh-gfgi-button dsh-gfgi-save',
            disabled: !writable || saving || !dirty,
            onClick: save,
          }, saving ? t('saving') : t('save')),
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'forge-gitlab-intranet: locales')
        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: ROW_KEY,
          locale: NS,
        }, GitLabIntranetSettings))
      },
      __test: { parseHostInput, rowsFromConfig, configOps },
    }
  },
})
