#!/usr/bin/env python3
"""Assemble the game into one HTML file and optionally publish it to WordPress.

    python3 build.py                  # -> ../dist/game.html
    python3 build.py --publish        # POST to the page, needs WP_USERNAME / WP_APP_PASSWORD
    python3 build.py --publish --create   # create the page first (title/slug from --title/--slug)

The site entity-encodes "&" and wpautop shreds multi-line inline scripts, so the CSS is scoped
under #allinpoker and the JS ships base64-encoded, decoded at runtime with TextDecoder.
"""
import base64, json, os, re, subprocess, sys, tempfile, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = "#allinpoker"
PARTS = ["core.js", "table.js", "game.js", "ui.js"]
SHELL = "shell.html"
OUT = os.path.join(HERE, "..", "dist", "game.html")
PAGE_ID = int(os.environ.get("WP_PAGE_ID", "0") or 0)
SITE = "https://banglarbatman.com"


def read(name):
    with open(os.path.join(HERE, name), encoding="utf-8") as fh:
        return fh.read()


def scope(css, root=ROOT):
    out, depth, kf = [], 0, None
    for line in css.split("\n"):
        t = line.strip()
        o, c = t.count("{"), t.count("}")
        if t.startswith("@keyframes"):
            kf = depth
            out.append(line)
            depth += o - c
            continue
        if kf is not None:
            out.append(line)
            depth += o - c
            if depth <= kf:
                kf = None
            continue
        if t and not t.startswith(("@", "}")) and "{" in t:
            sel, rest = t.split("{", 1)

            def sc(x):
                x = x.strip()
                if x == root or x.startswith(root + " ") or x.startswith(root + ".") or x.startswith(root + ":"):
                    return x
                if x in (":root", "*", "html", "body"):
                    return root
                return root + " " + x

            parts = [sc(x) for x in sel.split(",") if x.strip()]
            out.append(", ".join(dict.fromkeys(parts)) + "{" + rest)
        else:
            out.append(line)
        depth += o - c
    return "\n".join(out)


def check_js(js):
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as fh:
        fh.write(js)
        tmp = fh.name
    chk = subprocess.run(["node", "--check", tmp], capture_output=True, text=True)
    os.unlink(tmp)
    if chk.returncode != 0:
        raise SystemExit("JS syntax error:\n" + chk.stderr[:800])


def build():
    shell = read(SHELL)
    js = "\n".join(read(p) for p in PARTS)
    check_js(js)
    style = re.search(r"<style>(.*?)</style>", shell, re.S).group(1)
    body = shell.split("</style>", 1)[1]
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        fh.write(shell.replace("/*__JS__*/", js))
    return shell, style, body, js


def payload(shell, style, body, js):
    b64 = base64.b64encode(js.encode()).decode()
    boot = ('<script>(function(){var b=atob("' + b64 + '"),a=new Uint8Array(b.length),i=0;'
            'for(;i<b.length;i++){a[i]=b.charCodeAt(i)}'
            '(new Function(new TextDecoder("utf-8").decode(a)))();})();</script>')
    content = ("<!-- wp:html -->\n<style>\n" + scope(style) + "\n</style>\n" +
               body.replace("/*__JS__*/", boot) + "\n<!-- /wp:html -->")
    html_part = content.replace(boot, "")
    bad = [m for m in re.finditer(r"&", html_part)]
    if bad:
        raise SystemExit("ampersand in markup/css at offset %d: %r" % (bad[0].start(), html_part[bad[0].start() - 60:bad[0].start() + 40]))
    return content


def creds():
    path = os.path.expanduser("~/.hermes/.env")
    env = {}
    if os.path.exists(path):
        for line in open(path):
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip().strip('"').strip("'")
    user = env.get("WP_USERNAME") or os.environ.get("WP_USERNAME")
    pw = env.get("WP_APP_PASSWORD") or os.environ.get("WP_APP_PASSWORD")
    if not (user and pw):
        raise SystemExit("WP_USERNAME / WP_APP_PASSWORD not found (~/.hermes/.env or environment)")
    return user, pw


def call(path, body, method="POST"):
    user, pw = creds()
    auth = "Basic " + base64.b64encode(f"{user}:{pw}".encode()).decode()
    req = urllib.request.Request(
        SITE + path,
        data=json.dumps(body).encode() if body is not None else None,
        method=method,
        headers={"Authorization": auth, "Accept": "application/json",
                 "Content-Type": "application/json",
                 "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                               "AppleWebKit/537.36 Chrome/126 Safari/537.36"})
    return json.loads(urllib.request.urlopen(req, timeout=90).read().decode())


def publish(content):
    global PAGE_ID
    if not PAGE_ID:
        raise SystemExit("no page: pass --create (or set WP_PAGE_ID)")
    r = call(f"/wp-json/wp/v2/pages/{PAGE_ID}", {"content": content})
    return r.get("link"), r.get("modified")


def create(title="All In", slug="poker"):
    global PAGE_ID
    r = call("/wp-json/wp/v2/pages", {"title": title, "slug": slug, "status": "publish",
                                      "content": "<!-- wp:html --><p>Loading table…</p><!-- /wp:html -->"})
    PAGE_ID = int(r["id"])
    return r.get("link"), r.get("id")


if __name__ == "__main__":
    shell, style, body, js = build()
    print("built dist/game.html · %d KB of JS" % (len(js) // 1024))
    if "--create" in sys.argv:
        title = "All In"
        slug = "poker"
        for i, a in enumerate(sys.argv):
            if a == "--title":
                title = sys.argv[i + 1]
            if a == "--slug":
                slug = sys.argv[i + 1]
        link, pid = create(title, slug)
        print("created page", pid, link)
        with open(os.path.join(HERE, "..", "docs", "page-id.txt"), "w") as fh:
            fh.write(str(pid) + "\n")
    if "--publish" in sys.argv:
        if not PAGE_ID:
            try:
                PAGE_ID = int(open(os.path.join(HERE, "..", "docs", "page-id.txt")).read().strip())
            except Exception:
                raise SystemExit("no page id: run with --create first")
        c = payload(shell, style, body, js)
        print("payload %d KB, no ampersands" % (len(c) // 1024))
        print("published:", *publish(c))
