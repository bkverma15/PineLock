"""Build the offline app with only the Python standard library."""
from pathlib import Path
from base64 import b64encode
from hashlib import sha256
import re

base = Path(__file__).resolve().parent
src = base / 'src'
out = base / 'dist'
out.mkdir(exist_ok=True)

def read(name):
    return (src / name).read_text()

def encode(data):
    return b64encode(data).decode()

paths = {
    "lock":'<rect x="4.5" y="10" width="15" height="11.5" rx="2.5"/><path d="M7.5 10V7a4.5 4.5 0 0 1 9 0v3M12 15v2"/>',
    "unlock":'<rect x="4.5" y="10" width="15" height="11.5" rx="2.5"/><path d="M7.5 10V7a4.5 4.5 0 0 1 9-1M12 15v2"/>',
    "moon":'<path d="M20.8 14A9.2 9.2 0 0 1 10 3.2 9.1 9.1 0 1 0 20.8 14Z"/>',
    "sun":'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
    "help":'<circle cx="12" cy="12" r="9.5"/><path d="M9.3 9a2.8 2.8 0 1 1 4.2 2.4c-1 .6-1.5 1-1.5 2.1m0 3.1v.1"/>',
    "folder":'<path d="M2 18V6a2 2 0 0 1 2-2h5l2.5 3H18a2 2 0 0 1 2 2v1M2 18l2.3-6.6A2 2 0 0 1 6.2 10H21a1.3 1.3 0 0 1 1.2 1.7l-2.4 7A2 2 0 0 1 18 20H4a2 2 0 0 1-2-2Z"/>',
    "key":'<path d="M14 14a6 6 0 1 0-4-4l-7.5 7.5v4H7V19h3v-2h1Z"/><circle cx="16" cy="8" r=".7"/>',
    "eye":'<path d="M2 12q10-15 20 0Q12 27 2 12Z"/><circle cx="12" cy="12" r="3.1"/>',
    "hide":'<path d="m3 3 18 18M5 6.8A20 20 0 0 0 2 12q6 9 14 6.4M10 5q7-1.8 12 7l-2.6 3.6M9.6 9.6a3.4 3.4 0 0 0 4.8 4.8"/>',
    "sparkle":'<path d="m10 4 1.9 6L18 12l-6.1 2L10 20l-2-6-6-2 6-2ZM19 2v5m-2.5-2.5h5M19 17v4m-2-2h4"/>',
    "shield":'<path d="M12 2q3 2 8 3v7q0 6-8 10-8-4-8-10V5q5-1 8-3Z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    "cloud":'<path d="M3 3l18 18M9 5q7-2.5 9 5a4.5 4.5 0 0 1 2 8M6 7a7 7 0 0 0-1 4 4 4 0 0 0 1 8h10"/>',
    "x":'<path d="m6 6 12 12M6 18 18 6"/>',
    "file":'<path d="M5 4a2 2 0 0 1 2-2h7l5 5v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2ZM14 2v6h5M9 13h6m-6 4h4"/>',
    "copy":'<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2"/>',
    "check":'<path d="m4 12 5 5 11-11"/>',
    "download":'<path d="M12 3v12m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4"/>',
    "again":'<path d="M4 5v6h6M4 11a8.5 8.5 0 1 1 1 6"/>',
    "info":'<circle cx="12" cy="12" r="9.5"/><path d="M12 11v5m0-8v-.1"/>'
}

def icons(s):
    return re.sub(r'{{i:(\w+)}}', lambda m: '<svg aria-hidden="true" class="icon" viewBox="0 0 24 24">' + paths[m[1]] + '</svg>', s)

css = read('style.css').replace('{{font}}',encode((src/'dm-sans.woff2').read_bytes())).replace('{{bg}}',encode((src/'landscape.webp').read_bytes()))
html = icons(read('index.html'))
scripts = [read('crypto.js'), read('vendor/zip-core.min.js'), read('batch.js'), icons(read('app.js'))]
hashes = ' '.join("'sha256-" + encode(sha256(s.encode()).digest()) + "'" for s in scripts)
for k, s in dict(css=css,art=read('media.svg'),logo=read('logo.svg'),icon=encode(read('logo.svg').encode()),hashes=hashes,crypto=scripts[0],zip=scripts[1],batch=scripts[2],app=scripts[3]).items():
    html = html.replace('{{' + k + '}}',s)
html += '\n<!--\n' + read('font-license.txt') + read('vendor/zip-license.txt') + '\n-->\n'
(out / 'index.html').write_bytes(html.encode())

# Keep the standalone HTML download usable directly from disk.
from shutil import copyfile

standalone = out / 'index.html'
(base.parent / 'PineLock.html').write_bytes(standalone.read_bytes())
registration = """
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(error => console.warn('Offline setup failed', error));
}
"""
registration_hash = encode(sha256(registration.encode()).digest())
web = html.replace("script-src " + hashes, "worker-src 'self'; manifest-src 'self'; script-src " + hashes + " 'sha256-" + registration_hash + "'")
web = web.replace("<head>", '<head>\n<link rel="manifest" href="./manifest.webmanifest">\n<link rel="apple-touch-icon" href="./icon-192.png">')
web = web.replace("img-src data: blob:", "img-src 'self' data: blob:")
web = web.replace("</body>", "<script>" + registration + "</script>\n</body>")
standalone.write_bytes(web.encode())
version_hash = sha256(web.encode())
for name in ('manifest.webmanifest', 'icon-192.png', 'icon-512.png'):
    asset = src / 'pwa' / name
    copyfile(asset, out / name)
    version_hash.update(asset.read_bytes())
worker = (src / 'pwa' / 'sw.js').read_bytes()
version_hash.update(worker)
(out / 'sw.js').write_bytes(worker.replace(b'{{version}}', version_hash.hexdigest()[:16].encode()))
