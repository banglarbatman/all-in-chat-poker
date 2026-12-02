# Publishing

The site entity-encodes `&` and runs wpautop, which shreds inline JS. So:

1. CSS is scoped under `#allinpoker` (a scoping pass in `build.py`, same as the cricket build).
2. The JS ships base64-encoded and is decoded at runtime by a one-line `new Function(...)` boot.
3. The build asserts the markup/CSS half contains **no ampersand** before it will POST.

```bash
WP_PAGE_ID=1234 python3 src/build.py --publish
```

Credentials come from `~/.hermes/.env` (`WP_USERNAME`, `WP_APP_PASSWORD`). The page is a WP block
(`<!-- wp:html -->`), not a template, so the theme's header/footer stay around it and `#allinpoker`
covers the viewport.

After publishing, verify on the live URL at 390x844: `typeof window.__poker === 'object'`, tap "Sit down",
confirm the felt paints and a hand can be played. An HTTP 200 means nothing.
