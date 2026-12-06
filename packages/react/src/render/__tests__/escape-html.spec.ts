import { describe, expect, it } from 'vitest';
import { escapeHtml } from '../escape-html';

describe('escapeHtml', () => {
  // Outputs recorded from the escape-html 1.0.3 package this replaces, so a
  // change in escaping shows up here rather than in rendered pages.
  const cases: Array<[string, string]> = [
    ['', ''],
    ['plain text', 'plain text'],
    [
      '<script>alert("x")</script>',
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;',
    ],
    [`a & b < c > d " e ' f`, 'a &amp; b &lt; c &gt; d &quot; e &#39; f'],
    ['&amp; already escaped', '&amp;amp; already escaped'],
    [
      '"><img src=x onerror=alert(1)>',
      '&quot;&gt;&lt;img src=x onerror=alert(1)&gt;',
    ],
    ["' onmouseover='alert(1)", '&#39; onmouseover=&#39;alert(1)'],
    ['unicode: café — 日本 🚀', 'unicode: café — 日本 🚀'],
    ['line\nbreak\ttab\0nul', 'line\nbreak\ttab\0nul'],
    ['`backtick` and = equals', '`backtick` and = equals'],
    [
      `&&&<<<>>>"""'''`,
      '&amp;&amp;&amp;&lt;&lt;&lt;&gt;&gt;&gt;&quot;&quot;&quot;&#39;&#39;&#39;',
    ],
  ];

  it.each(cases)('escapes %j as escape-html did', (input, expected) => {
    expect(escapeHtml(input)).toBe(expected);
  });
});
