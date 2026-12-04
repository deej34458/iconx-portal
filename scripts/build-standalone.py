# Builds a single self-contained HTML file of the public site (fonts and images embedded).
# Usage: python3 scripts/build-standalone.py "ICONX website.html"
import base64, re, sys, os
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public')
out = sys.argv[1] if len(sys.argv) > 1 else 'ICONX website.html'
def b64(path, mime): return f"data:{mime};base64," + base64.b64encode(open(os.path.join(root, path), 'rb').read()).decode()
css = open(os.path.join(root, 'styles.css')).read()
for u, f, m in [('/fonts/big-shoulders-display.woff2', 'fonts/big-shoulders-display.woff2', 'font/woff2'), ('/fonts/archivo.woff2', 'fonts/archivo.woff2', 'font/woff2'), ('/img/stitch.svg', 'img/stitch.svg', 'image/svg+xml'), ('/img/seam-line.svg', 'img/seam-line.svg', 'image/svg+xml')]:
    css = css.replace(f'url("{u}")', 'url("' + b64(f, m) + '")')
html = open(os.path.join(root, 'index.html')).read()
html = html.replace('<link rel="stylesheet" href="/styles.css">', '<style>\n' + css + '\n</style>')
html = re.sub(r'\s*<link rel="preload"[^>]+>', '', html)
html = html.replace('  <script src="/site.js" defer></script>\n', '')
html = re.sub(r'\s*<section class="partnerships".*?</section>', '', html, flags=re.S)
html = re.sub(r'<img class="wordmark"[^>]+>', '<img class="wordmark" src="' + b64('img/iconx-wordmark-600.png', 'image/png') + '" width="600" height="115" alt="ICONX">', html)
html = html.replace('href="/favicon.png"', 'href="' + b64('favicon.png', 'image/png') + '"').replace('href="/img/apple-touch-icon.png"', 'href="' + b64('img/apple-touch-icon.png', 'image/png') + '"')
left = re.findall(r'(?:src|href)="/[^"]*"|url\("/[^)]*\)', html)
assert not left, left
open(out, 'w').write(html)
print('wrote', out, len(html) // 1024, 'KB')
