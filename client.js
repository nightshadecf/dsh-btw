window.__ModuleLoader__.load({
  id: '@local/dsh-btw',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives')
    const MarkdownText = primitives.MarkdownText

    // MarkdownText memoizes its vocabulary; keep one stable object.
    const LABELS = {
      code: {
        copyLabel: 'Copy',
        copiedLabel: 'Copied',
        toolbarLabels: { codeLabel: 'Code', wrapLabel: 'Wrap', unwrapLabel: 'Unwrap' },
      },
      footnotes: 'Footnotes',
    }

    function BtwCard({ node }) {
      const [expanded, setExpanded] = React.useState(true)
      const outcome = node && node.outcome
      const text = outcome && typeof outcome.text === 'string' ? outcome.text : ''
      const running = outcome === null || outcome === undefined
      const failed = outcome !== null && outcome !== undefined && outcome.kind === 'error'
      // A quiet success (the phone alias) carries no text; the answer lives in the child agent.
      const quiet = !running && !failed && text.trim() === ''
      const question = typeof node.args === 'string' ? node.args.trim() : ''

      const toggle = React.useCallback(() => setExpanded(value => !value), [])

      let body
      if (running) {
        body = h('div', { style: { opacity: 0.6, fontSize: 13 } }, 'Asking…')
      } else if (quiet) {
        body = h('div', { style: { opacity: 0.6, fontSize: 13 } }, 'Answered silently — read it in this session’s btw agent.')
      } else if (MarkdownText != null && !failed) {
        // MarkdownText is a React.memo component — an object, not a function.
        // Test presence, not typeof.
        body = h(MarkdownText, { text, labels: LABELS })
      } else {
        body = h('pre', {
          style: {
            margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            font: 'inherit', fontSize: 13, lineHeight: 1.55,
            color: failed ? '#d9534f' : 'inherit',
          },
        }, text)
      }

      return h('div', {
        style: {
          border: '1px solid ' + (failed ? 'rgba(217,83,79,0.45)' : 'rgba(128,128,128,0.28)'),
          borderRadius: 10,
          padding: '8px 12px',
          margin: '4px 0',
          maxWidth: '100%',
          minWidth: 0,
        },
      }, [
        h('button', {
          key: 'head',
          type: 'button',
          onClick: toggle,
          style: {
            display: 'flex', alignItems: 'baseline', gap: 8, width: '100%',
            background: 'none', border: 'none', padding: 0, margin: 0,
            color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer',
            minWidth: 0,
          },
        }, [
          h('span', {
            key: 'name',
            style: { fontSize: 12, fontWeight: 600, letterSpacing: '0.02em', opacity: 0.75, flex: 'none' },
          }, 'btw'),
          h('span', {
            key: 'q',
            style: {
              fontSize: 12.5, opacity: 0.85, minWidth: 0,
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '1 1 auto',
            },
          }, question === '' ? 'side question' : question),
          h('span', {
            key: 'chev',
            style: { fontSize: 11, opacity: 0.5, flex: 'none' },
          }, expanded ? '▾' : '▸'),
        ]),
        expanded ? h('div', { key: 'body', style: { marginTop: 8, minWidth: 0 } }, body) : null,
      ])
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.chat.commandview', () =>
          ctx.slots.register({
            name: 'conversation.chat.commandview',
            key: 'btw',
          }, BtwCard))
      },
    }
  },
})
