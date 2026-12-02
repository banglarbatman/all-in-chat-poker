# Environment

- Build: Python 3.11 (stdlib only), Node 26 for `node --check` and the tests.
- Dev server: `python3 -m http.server 8099 -d dist` and open `http://127.0.0.1:8099/game.html`.
- Browser verification: CDP via the browser harness, `Emulation.setDeviceMetricsOverride` at 390x844 dpr 3.
- Publish: WordPress REST, app password in `~/.hermes/.env`.
- Repo: https://github.com/banglarbatman/all-in-chat-poker
