// Tests for src/build/seo.js — the site-wide SEO structure injected at build/dev
// by the injectSeoHead + sitemap plugins. These are pure string transforms, so
// they pin down the branching (only-missing-tags-added, per-page overrides win,
// noindex pages skipped, twitter mirrored from OG) that otherwise breaks SEO
// silently with no error.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  injectSeoHead,
  injectStagingNoindex,
  stripArtistCopyMarkers,
  isProductionBuild,
  ROBOTS_NOINDEX,
  renderRobots,
  renderSitemap,
  ROUTES,
  SITE_URL,
  SITE_NAME,
  SITE_LOCALE,
  OG_IMAGE,
  OG_IMAGE_ALT,
} from '../src/build/seo.js'

// A minimal page head carrying only the hand-authored, per-page content.
const page = (inner) => `<!doctype html><html><head>\n${inner}\n</head><body></body></html>`

describe('injectSeoHead', () => {
  it('derives <link rel="canonical"> from the page\'s own og:url', () => {
    const out = injectSeoHead(page('<meta property="og:url" content="https://beansprout.ink/about/">'))
    expect(out).toContain('<link rel="canonical" href="https://beansprout.ink/about/">')
  })

  it('adds the constant structural tags (site_name, locale, default image, twitter card)', () => {
    const out = injectSeoHead(page('<meta property="og:url" content="https://beansprout.ink/">'))
    expect(out).toContain(`<meta property="og:site_name" content="${SITE_NAME}">`)
    expect(out).toContain(`<meta property="og:locale" content="${SITE_LOCALE}">`)
    expect(out).toContain(`<meta property="og:image" content="${OG_IMAGE}">`)
    expect(out).toContain('<meta name="twitter:card" content="summary_large_image">')
  })

  it('describes the share image for assistive tech (og/twitter image alt)', () => {
    const out = injectSeoHead(page('<meta property="og:url" content="https://beansprout.ink/">'))
    expect(out).toContain(`<meta property="og:image:alt" content="${OG_IMAGE_ALT}">`)
    expect(out).toContain(`<meta name="twitter:image:alt" content="${OG_IMAGE_ALT}">`)
  })

  it('lets a per-page image alt override win (does not duplicate it)', () => {
    const og = '<meta property="og:image:alt" content="A healed fine-line fern on a forearm">'
    const tw = '<meta name="twitter:image:alt" content="A healed fine-line fern on a forearm">'
    const out = injectSeoHead(page(`<meta property="og:url" content="https://beansprout.ink/">\n${og}\n${tw}`))
    expect(out).toContain(og)
    expect(out).not.toContain(`content="${OG_IMAGE_ALT}"`)
    expect(out.match(/property="og:image:alt"/g)).toHaveLength(1)
    expect(out.match(/name="twitter:image:alt"/g)).toHaveLength(1)
  })

  it('mirrors twitter:title / twitter:description from the OpenGraph tags', () => {
    const out = injectSeoHead(page(
      '<meta property="og:title" content="About Beansprout">\n' +
      '<meta property="og:description" content="Fine-line botanical tattoos.">',
    ))
    expect(out).toContain('<meta name="twitter:title" content="About Beansprout">')
    expect(out).toContain('<meta name="twitter:description" content="Fine-line botanical tattoos.">')
  })

  it('mirrors OpenGraph values containing an apostrophe in full', () => {
    const out = injectSeoHead(page(
      '<meta property="og:title" content="Roxy\'s work">\n' +
      '<meta property="og:description" content="Tell me your idea and I\'ll reply personally.">',
    ))
    expect(out).toContain('<meta name="twitter:title" content="Roxy\'s work">')
    expect(out).toContain('<meta name="twitter:description" content="Tell me your idea and I\'ll reply personally.">')
  })

  it('only mirrors twitter tags when the OG source exists', () => {
    const out = injectSeoHead(page('<meta property="og:url" content="https://beansprout.ink/">'))
    expect(out).not.toContain('name="twitter:title"')
    expect(out).not.toContain('name="twitter:description"')
  })

  it('lets a per-page override win (does not duplicate a tag the page already set)', () => {
    const custom = '<meta property="og:image" content="https://beansprout.ink/images/custom.jpg">'
    const out = injectSeoHead(page(custom))
    expect(out).toContain(custom)
    expect(out).not.toContain(`content="${OG_IMAGE}"`)
    // exactly one og:image tag survives
    expect(out.match(/property="og:image"/g)).toHaveLength(1)
  })

  it('does not add a canonical when the page has no og:url to derive it from', () => {
    const out = injectSeoHead(page('<title>No url</title>'))
    expect(out).not.toContain('rel="canonical"')
  })

  it('skips noindex pages entirely (returns the html untouched)', () => {
    const html = page('<meta name="robots" content="noindex, follow">\n<meta property="og:url" content="https://beansprout.ink/enquiry-received/">')
    expect(injectSeoHead(html)).toBe(html)
  })

  it('is idempotent — a second pass adds nothing', () => {
    const once = injectSeoHead(page('<meta property="og:url" content="https://beansprout.ink/">'))
    expect(injectSeoHead(once)).toBe(once)
  })

  it('returns the html unchanged when there is nothing to add', () => {
    // A fully-populated head: every injectable tag already present.
    const full = page([
      '<meta property="og:url" content="https://beansprout.ink/">',
      '<link rel="canonical" href="https://beansprout.ink/">',
      `<meta property="og:site_name" content="${SITE_NAME}">`,
      `<meta property="og:locale" content="${SITE_LOCALE}">`,
      `<meta property="og:image" content="${OG_IMAGE}">`,
      `<meta property="og:image:alt" content="${OG_IMAGE_ALT}">`,
      '<meta name="twitter:card" content="summary_large_image">',
      `<meta name="twitter:image:alt" content="${OG_IMAGE_ALT}">`,
    ].join('\n'))
    expect(injectSeoHead(full)).toBe(full)
  })
})

describe('injectStagingNoindex (keep the pre-launch staging site out of search)', () => {
  const ogPage = () => page('<meta property="og:url" content="https://beansprout.ink/about/">')
  const withEnv = (val, fn) => {
    const prev = process.env.SITE_ENV
    if (val === undefined) delete process.env.SITE_ENV
    else process.env.SITE_ENV = val
    try { return fn() } finally {
      if (prev === undefined) delete process.env.SITE_ENV
      else process.env.SITE_ENV = prev
    }
  }

  it('keeps the apex build indexable (SITE_ENV=production)', () => {
    withEnv('production', () => {
      expect(isProductionBuild()).toBe(true)
      expect(injectStagingNoindex(ogPage())).not.toContain('noindex')
    })
  })

  it('adds a site-wide noindex on a staging build (SITE_ENV=staging)', () => {
    withEnv('staging', () => {
      expect(isProductionBuild()).toBe(false)
      expect(injectStagingNoindex(ogPage())).toContain(ROBOTS_NOINDEX)
    })
  })

  // The apex CNAME is committed, so a plain build is production. Cloudflare Pages
  // builds the staging copy from the same tree and sets CF_PAGES=1 on every build.
  it('treats a Cloudflare Pages build as staging (CF_PAGES=1), unless forced', () => {
    const prevCf = process.env.CF_PAGES
    process.env.CF_PAGES = '1'
    try {
      withEnv(undefined, () => {
        expect(isProductionBuild()).toBe(false)
        expect(injectStagingNoindex(ogPage())).toContain(ROBOTS_NOINDEX)
      })
      withEnv('production', () => expect(isProductionBuild()).toBe(true))
    } finally {
      if (prevCf === undefined) delete process.env.CF_PAGES
      else process.env.CF_PAGES = prevCf
    }
  })

  it('a plain build with the committed CNAME is a production build', () => {
    const prevCf = process.env.CF_PAGES
    delete process.env.CF_PAGES
    try {
      withEnv(undefined, () => expect(isProductionBuild()).toBe(true))
    } finally {
      if (prevCf !== undefined) process.env.CF_PAGES = prevCf
    }
  })

  it('never doubles up on a page that already declares robots noindex', () => {
    const html = page('<meta name="robots" content="noindex, follow">')
    expect(injectStagingNoindex(html)).toBe(html)
  })

  it('leaves injectSeoHead itself pure — the SEO injector never adds a robots tag', () => {
    expect(injectSeoHead(ogPage())).not.toContain('robots')
  })
})

describe('stripArtistCopyMarkers (sign-off markers never reach the live site)', () => {
  const withSiteEnv = (val, fn) => {
    const prev = process.env.SITE_ENV
    if (val === undefined) delete process.env.SITE_ENV
    else process.env.SITE_ENV = val
    try { fn() } finally {
      if (prev === undefined) delete process.env.SITE_ENV
      else process.env.SITE_ENV = prev
    }
  }
  // Built from two words so this fixture doesn't trip the copy-gate grep for the
  // marker status (CLAUDE.md → Artist-copy markers), which scans apps/web/.
  const STATUS = ['pending', 'approval'].join(' ')
  const page = [
    '<main>',
    `  <!-- ARTIST-COPY · HOME-08 · ${STATUS} -->`,
    '  <!-- COPY: an ordinary comment stays -->',
    `<!-- ARTIST-COPY · PRIV-05 · ${STATUS} + LEGAL REVIEW (note).`,
    '     A second line inside the same marker. -->',
    '  <p>Kind words</p>',
    '</main>',
  ].join('\n')

  it('removes every marker on the apex build, single- and multi-line', () => {
    withSiteEnv('production', () => {
      const out = stripArtistCopyMarkers(page)
      expect(out).not.toContain('ARTIST-COPY')
      expect(out).not.toContain(STATUS)
      expect(out).not.toContain('second line inside')
      expect(out).toContain('<!-- COPY: an ordinary comment stays -->')
      expect(out).toContain('<p>Kind words</p>')
    })
  })

  it('leaves staging builds untouched (the markers are the review aid there)', () => {
    withSiteEnv('staging', () => {
      expect(stripArtistCopyMarkers(page)).toBe(page)
    })
  })
})

describe('renderRobots (no real-life SEO artifacts on the staging copy)', () => {
  it('production build: allows crawling, blocks the confirmation page, advertises the sitemap', () => {
    const txt = renderRobots({ production: true })
    expect(txt).toContain('User-agent: *')
    expect(txt).toContain('Allow: /')
    expect(txt).toContain('Disallow: /enquiry-received/')
    expect(txt).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`)
  })

  it('staging build: blocks every crawler and never advertises the production sitemap', () => {
    const txt = renderRobots({ production: false })
    expect(txt).toContain('User-agent: *')
    expect(txt).toContain('Disallow: /')
    // no blanket Allow, and crucially no real-URL sitemap reference
    expect(txt).not.toContain('Allow: /')
    expect(txt).not.toContain('Sitemap:')
    expect(txt).not.toContain(SITE_URL)
  })

  it('defaults to the active build mode (isProductionBuild)', () => {
    // Drive both modes explicitly: this used to return early whenever the checkout
    // was a production one, which it always is now that public/CNAME is committed.
    const under = (val, fn) => {
      const prev = process.env.SITE_ENV
      process.env.SITE_ENV = val
      try { return fn() } finally {
        if (prev === undefined) delete process.env.SITE_ENV
        else process.env.SITE_ENV = prev
      }
    }
    under('staging', () => {
      expect(isProductionBuild()).toBe(false)
      expect(renderRobots()).toBe(renderRobots({ production: false }))
      expect(renderRobots()).toContain('Disallow: /')
      expect(renderRobots()).not.toContain('Sitemap:')
    })
    under('production', () => {
      expect(isProductionBuild()).toBe(true)
      expect(renderRobots()).toBe(renderRobots({ production: true }))
      expect(renderRobots()).toContain('Sitemap:')
    })
  })
})

describe('renderSitemap', () => {
  const xml = renderSitemap()

  it('is a well-formed urlset with one <loc> per route', () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true)
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')
    expect(xml.match(/<url>/g)).toHaveLength(ROUTES.length)
  })

  it('emits absolute URLs and the priority for each route', () => {
    for (const { path, priority } of ROUTES) {
      expect(xml).toContain(`<loc>${SITE_URL}${path}</loc>`)
      expect(xml).toContain(`<priority>${priority}</priority>`)
    }
  })

  it('stamps lastmod with today\'s build date (YYYY-MM-DD)', () => {
    const today = new Date().toISOString().slice(0, 10)
    expect(xml).toContain(`<lastmod>${today}</lastmod>`)
  })

  it('honours an injected route list and site (no reliance on module globals)', () => {
    const out = renderSitemap([{ path: '/x/', priority: '0.5' }], 'https://example.test')
    expect(out).toContain('<loc>https://example.test/x/</loc>')
    expect(out.match(/<url>/g)).toHaveLength(1)
  })
})

// Contract test against the REAL authored pages, not a synthetic head. injectSeoHead
// derives the canonical by regex-matching og:url with `property` immediately before
// `content` (seo.js) — a page that authored those attributes in the other order (valid
// HTML) would ship with NO canonical, silently, and every unit test above would still
// pass because they hand-build the head in the happy order. This reads each indexable
// page off disk and asserts the canonical actually lands, locking the attribute-order
// assumption the extraction relies on.
describe('canonical contract — every ROUTES page emits one after injectSeoHead', () => {
  const pageFile = (path) =>
    fileURLToPath(new URL(`../${path === '/' ? '' : path.slice(1)}index.html`, import.meta.url))

  it.each(ROUTES)('$path ships a canonical to its own URL', ({ path }) => {
    const out = injectSeoHead(readFileSync(pageFile(path), 'utf8'))
    expect(out).toContain(`<link rel="canonical" href="${SITE_URL}${path}">`)
  })
})

describe('ROUTES', () => {
  it('does not list the noindex enquiry-received confirmation page', () => {
    expect(ROUTES.some(r => r.path.includes('enquiry-received'))).toBe(false)
  })

  it('lists the homepage at top priority', () => {
    expect(ROUTES[0]).toMatchObject({ path: '/', priority: '1.0' })
  })

  it('has unique paths', () => {
    const paths = ROUTES.map(r => r.path)
    expect(new Set(paths).size).toBe(paths.length)
  })
})
