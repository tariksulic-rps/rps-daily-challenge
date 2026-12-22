# Run before each publish: gives every game file a new version number so phones, TVs and the admin page load fresh copies.
import re, time, pathlib
v = time.strftime("%Y%m%d%H%M")
files = sorted(p.name for p in pathlib.Path("js").glob("*.js"))
sw = pathlib.Path("sw.js"); sw.write_text(re.sub(r'const V = "\d+"', f'const V = "{v}"', sw.read_text()))
imap = '<script type="importmap">{"imports":{' + ",".join(f'"./js/{f}":"./js/{f}?v={v}"' for f in files) + '}}</script>'
for html in ["index.html", "tv.html", "admin.html"]:
    s = pathlib.Path(html).read_text()
    s = re.sub(r'<script type="importmap">.*?</script>\n?', "", s)
    s = re.sub(r'(<script type="module" src="js/\w+\.js)(\?v=\d+)?(">)', rf'\1?v={v}\3', s)
    s = s.replace('<script type="module"', imap + '\n<script type="module"', 1)
    s = re.sub(r'(href="css/style\.css)(\?v=\d+)?(")', rf'\1?v={v}\3', s)
    s = re.sub(r'(src="vendor/[\w.]+\.js)(\?v=\d+)?(")', rf'\1?v={v}\3', s)
    pathlib.Path(html).write_text(s)
print("version", v)
