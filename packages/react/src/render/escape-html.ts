/**
 * Escape a string for HTML text and double- or single-quoted attribute values.
 *
 * Replaces exactly the five characters that can end a text node or an
 * attribute value: & < > " '. Output is identical to the `escape-html`
 * package it replaces (tests pin the outputs), so nothing that renders
 * through it changes. Kept in-house to avoid a runtime dependency for a
 * function this small.
 */
const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const HTML_SPECIAL = /[&<>"']/g;

export function escapeHtml(value: string): string {
  return value.replace(HTML_SPECIAL, (char) => HTML_ESCAPES[char]);
}
