import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

/**
 * Tema dell'editor basato sulle variabili CSS dell'app:
 * segue da solo il tema chiaro o scuro, senza ricreare l'editor.
 */
const theme = EditorView.theme({
  '&': { color: 'var(--color-text)', backgroundColor: 'var(--color-elevated)' },
  '.cm-content': { caretColor: 'var(--color-text)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--color-text)' },
  '.cm-gutters': {
    color: 'var(--slate-500)',
    backgroundColor: 'var(--color-surface)',
    borderRight: '1px solid var(--color-border)',
  },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--indigo-100) 45%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--slate-100)', color: 'var(--color-text)' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--indigo-200)',
  },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
    backgroundColor: 'var(--indigo-100)',
    outline: '1px solid var(--indigo-300)',
  },
  '.cm-selectionMatch': { backgroundColor: 'var(--indigo-100)' },
  '.cm-searchMatch': { backgroundColor: 'var(--amber-100)', outline: '1px solid var(--amber-700)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--slate-100)', border: 'none', color: 'var(--slate-600)' },
  '.cm-panels': { backgroundColor: 'var(--color-surface)', color: 'var(--color-text)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--color-border)' },
  '.cm-tooltip': {
    backgroundColor: 'var(--color-elevated)',
    color: 'var(--color-text)',
    border: '1px solid var(--color-border)',
  },
  '.cm-lintRange-error': {
    backgroundImage: 'none',
    textDecoration: 'underline wavy var(--color-error)',
    textUnderlineOffset: '3px',
  },
  '.cm-lintPoint-error:after': { borderBottomColor: 'var(--color-error)' },
  '.cm-gutter-lint': { width: '14px' },
  '.cm-gutter-lint .cm-gutterElement': { padding: '4px 2px' },
  '.cm-lint-marker': { width: '10px', height: '10px' },
  '.cm-lint-marker-error': { content: 'none', borderRadius: '50%', backgroundColor: 'var(--color-error)' },
  '.cm-tooltip-lint, .cm-diagnostic': { maxWidth: '420px', fontFamily: 'inherit' },
  '.cm-diagnostic-error': { borderLeftColor: 'var(--color-error)' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--indigo-100)', color: 'var(--color-text)' },
});

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword], color: 'var(--violet-600)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--teal-700)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--orange-700)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--slate-500)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--indigo-700)' },
  { tag: [t.propertyName, t.definition(t.propertyName)], color: 'var(--slate-700)' },
  { tag: [t.definition(t.variableName)], color: 'var(--color-text)' },
  { tag: [t.operator, t.punctuation, t.bracket], color: 'var(--slate-600)' },
  { tag: t.invalid, color: 'var(--red-600)' },
]);

export const editorTheme = [theme, syntaxHighlighting(highlight)];
