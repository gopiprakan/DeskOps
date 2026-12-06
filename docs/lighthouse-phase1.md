# Key-page Lighthouse report

6 December 2026. Lighthouse 12.8.2, desktop preset, Chrome for Testing Headless Shell 140.0.7339.207. The audit used the built Vite application, compiled API, disposable PostgreSQL database and labelled sample data on localhost. Dashboard, ticket list and ticket detail used a manager session. Each audit finished on the requested route. The frontend source matches candidate `139d819`.

| Route | Performance | Accessibility | Best practices | SEO | FCP (ms) | LCP (ms) | TBT (ms) | CLS |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `/login` | 100 | 100 | 100 | 100 | 244 | 244 | 0 | 0 |
| `/dashboard` | 100 | 100 | 100 | 100 | 246 | 253 | 0 | 0 |
| `/tickets` | 100 | 96 | 100 | 100 | 244 | 286 | 0 | 0.007 |
| `/tickets/:id` | 100 | 100 | 100 | 100 | 264 | 375 | 0 | 0.013 |

## Accessibility findings

- `/tickets` — Background and foreground colors do not have a sufficient contrast ratio. (Lighthouse audit `color-contrast`).

FCP is first contentful paint. LCP is largest contentful paint. TBT is total blocking time. CLS is cumulative layout shift. Production latency and the deployed user journey require separate checks.
