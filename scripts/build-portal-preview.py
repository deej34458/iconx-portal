# Builds "ICONX portal preview.html": the real portal UI in one file, running on SAMPLE data in the browser.
# Usage: python3 scripts/build-portal-preview.py "ICONX portal preview.html"
import base64, os, re, sys
here = os.path.dirname(os.path.abspath(__file__)); root = os.path.join(here, '..')
out = sys.argv[1] if len(sys.argv) > 1 else 'ICONX portal preview.html'
def rd(p): return open(os.path.join(root, p), encoding='utf-8').read()
def b64(p, mime): return f"data:{mime};base64," + base64.b64encode(open(os.path.join(root, p), 'rb').read()).decode()
css = rd('admin-assets/admin.css')
css = css.replace('url("/fonts/big-shoulders-display.woff2")', 'url("' + b64('public/fonts/big-shoulders-display.woff2', 'font/woff2') + '")')
css = css.replace('url("/fonts/archivo.woff2")', 'url("' + b64('public/fonts/archivo.woff2', 'font/woff2') + '")')
css = css.replace('url("/img/seam-line.svg")', 'url("' + b64('public/img/seam-line.svg', 'image/svg+xml') + '")')
css += """
.preview-banner { background: #2B2D2F; color: #fff; font-size: 14px; padding: 9px 20px; text-align: center; }
.preview-banner strong { color: #FFB59A; }
"""
app = rd('admin-assets/app.js')
app = app.replace("fetch('/admin/logout', { method: 'POST', credentials: 'same-origin' }).finally(function () { window.location.href = '/admin/login'; });",
                  "toast('Sign out works in the live portal.');")
drafts = rd('src/drafts.js')
html = rd('views/admin.html')
html = html.replace('<title>ICONX Portal</title>', '<title>ICONX Portal (preview)</title>')
html = html.replace('<link rel="icon" type="image/png" href="/favicon.png">', '<link rel="icon" type="image/png" href="' + b64('public/favicon.png', 'image/png') + '">')
html = html.replace('<link rel="stylesheet" href="/admin/assets/admin.css">', '<style>\n' + css + '\n</style>')
html = html.replace('src="/img/iconx-wordmark-600.png"', 'src="' + b64('public/img/iconx-wordmark-600.png', 'image/png') + '"')
html = html.replace('<body>\n', '<body>\n  <div class="preview-banner"><strong>Preview with sample data.</strong> Nothing here is saved, and reloading resets it. Your real portal runs at iconxpartners.com/admin once deployed.</div>\n', 1)
scripts = ('<script>\nvar module = { exports: {} };\n' + drafts + '\nwindow.__generateDraft = module.exports.generateDraft;\n</script>\n'
           '<script>\n' + rd('scripts/portal-preview-mock.js') + '\n</script>\n<script>\n' + app + '\n</script>')
html = html.replace('<script src="/admin/assets/app.js"></script>', scripts)
left = [x for x in re.findall(r'(?:src|href)="/[^"]*"|url\("/[^)]*\)', html) if 'admin/api/export' not in x]
assert not left, left
open(out, 'w', encoding='utf-8').write(html)
print('wrote', out, len(html) // 1024, 'KB')
