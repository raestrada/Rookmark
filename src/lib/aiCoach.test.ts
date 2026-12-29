import { describe, expect, it } from 'vitest'
import { parseAiCoachOutput, sanitizeReportHtml, sanitizeRichHtmlWithSvg } from './aiCoach'

describe('sanitizeReportHtml', () => {
  it('removes executable markup, event handlers and dangerous URL schemes', () => {
    const dirty = `
      <div onclick="alert(1)" style="background:url(javascript:alert(2))">
        <script>alert(3)</script>
        <iframe src="https://example.com"></iframe>
        <object data="x"></object>
        <embed src="x" />
        <form action="https://evil.example"><input name="q" /></form>
        <a href="javascript:alert(4)" target="_blank">bad</a>
        <a href="java&#x09;script:alert(5)">obfuscated</a>
        <a href="data:text/html;base64,PHNjcmlwdD5hbGVydCg2KTwvc2NyaXB0Pg==">data</a>
        <img src="x" onerror="alert(7)" />
        <svg onload="alert(8)"><rect /></svg>
        <p class="safe" title="ok">Texto</p>
      </div>
    `
    const clean = sanitizeReportHtml(dirty)
    expect(clean).toContain('Texto')
    expect(clean).toContain('class="safe"')
    expect(clean).not.toMatch(/<script/i)
    expect(clean).not.toMatch(/<iframe/i)
    expect(clean).not.toMatch(/<object/i)
    expect(clean).not.toMatch(/<embed/i)
    expect(clean).not.toMatch(/<form/i)
    expect(clean).not.toMatch(/<svg/i)
    expect(clean).not.toMatch(/onclick|onerror|onload/i)
    expect(clean).not.toMatch(/style=/i)
    expect(clean).not.toMatch(/javascript:|vbscript:|data\s*:\s*text\/html/i)
  })

  it('keeps safe links and hardens target=_blank', () => {
    const clean = sanitizeReportHtml('<p><a href="https://example.com" target="_blank" class="cta">ok</a></p>')
    expect(clean).toContain('href="https://example.com"')
    expect(clean).toContain('target="_blank"')
    expect(clean).toContain('rel="noopener noreferrer"')
  })

  it('strips comment nodes and unknown elements while keeping text', () => {
    const clean = sanitizeReportHtml('<section>hola<!-- secreto --><custom>mundo</custom></section>')
    expect(clean).toContain('hola')
    expect(clean).toContain('mundo')
    expect(clean).not.toContain('secreto')
    expect(clean).not.toContain('<custom')
  })
})

describe('sanitizeRichHtmlWithSvg', () => {
  it('keeps safe inline SVG but removes active SVG features', () => {
    const clean = sanitizeRichHtmlWithSvg(
      '<svg viewBox="0 0 10 10" onload="alert(1)"><rect width="10" height="10" onclick="x()" /><use href="#a" /><foreignObject><div>x</div></foreignObject><script>alert(2)</script></svg>'
    )
    expect(clean).toContain('<svg')
    expect(clean).toContain('<rect')
    expect(clean).not.toMatch(/onload|onclick|<use|<foreignObject|<script/i)
  })
})

describe('parseAiCoachOutput', () => {
  it('sanitizes model HTML, extracts suggestions and rejects injected markup', () => {
    const parsed = parseAiCoachOutput(
      '```html\n<div><h2>Plan</h2><img src=x onerror=alert(1)><script>alert(2)</script></div>\n```\n<suggestions>["¿Y las negras?", "Ver apertura"]</suggestions>'
    )
    expect(parsed.html).toContain('<h2>Plan</h2>')
    expect(parsed.html).not.toMatch(/onerror|<script/i)
    expect(parsed.suggestions).toEqual(['¿Y las negras?', 'Ver apertura'])
  })

  it('strips injected markup and returns no suggestions for an empty array', () => {
    const parsed = parseAiCoachOutput('<script>alert(1)</script><p>ok</p><suggestions>[]</suggestions>')
    expect(parsed.html).toBe('<p>ok</p>')
    expect(parsed.suggestions).toEqual([])
  })
})
