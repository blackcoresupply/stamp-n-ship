"""Stamp'n'Ship logo, v0.3.0: Option F with the stamp redrawn to the Blackcore mark's proportions.

The envelope mark and its crimped edges stay; only the stamp changes, so its proportions match the
Blackcore Supply logo. The Blackcore mark is a 400 x 400 rounded square with its core band through the
middle at 40 / 20 / 40 of the height. The old stamp was 192 x 216 (portrait) with a 44 px band.
New stamp: square, 208 x 208, band 20 % of the height in the middle, five perforations on every side.
The envelope is symmetrical: V flap centred, stamp on the corner.

Reads the Option F brand files (read only) from the folder given with --source, the
stamp-n-ship-*.svg set, and swaps the stamp inside them, so the wordmark and the
"by Blackcore Supply" endorsement stay exactly as drawn. Writes, next to this file:
  masters/*.svg          mark, small mark, lockups, app icon tiles, on dark and on light
  before-after.png       a comparison sheet (not kept in the repository)
  icons/                 iconset PNGs, icon.icns, icon.ico and its PNGs (with --icons)
  ../../../build/icon.*  only with --icons (after the sheet exists)

  python3 docs/design/logo/make_logo.py --source <Option F folder>            # masters + sheet
  python3 docs/design/logo/make_logo.py --source <Option F folder> --icons    # also build/icon.*
Needs Pillow and Playwright (chromium). iconutil (macOS) for the .icns.
"""
import base64
import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]


def source_dir():
    """The folder holding the Option F stamp-n-ship-*.svg files, from --source."""
    if "--source" not in sys.argv or sys.argv.index("--source") + 1 >= len(sys.argv):
        raise SystemExit("usage: make_logo.py --source <folder with the Option F stamp-n-ship-*.svg files> [--icons]")
    d = Path(sys.argv[sys.argv.index("--source") + 1]).expanduser().resolve()
    if not (d / "stamp-n-ship-mark-on-dark.svg").exists():
        raise SystemExit(f"{d} does not hold the Option F files (stamp-n-ship-mark-on-dark.svg not found)")
    return d

BLACK, WHITE = "#0A0A0C", "#F2F2F0"
ON_DARK = {"ink": WHITE, "blue": "#4466FF"}
ON_LIGHT = {"ink": BLACK, "blue": "#2A4BD7"}

OLD = dict(sx=268, sy=56, sw=192, sh=216, band=44, ey=150, flap="M40 168L204 296L312 212")
NEW_SIDE = 208
# The envelope is symmetrical. The flap is a V centred on the envelope (x 240), the
# envelope moves down 36 and the stamp out onto the corner, so both arms of the flap stay readable.
NEW = dict(sx=284, sy=36, sw=NEW_SIDE, sh=NEW_SIDE, band=NEW_SIDE * 0.2, ey=186, flap="M40 204L240 354L440 204")


def num(v):
    """Format like the brand generator's f-strings: whole numbers without a decimal point."""
    return f"{int(v)}" if float(v).is_integer() else f"{v:.1f}"


def perforations(x, y, w, h, n, r):
    """Copy of make_tool_brands.perforations, so the old stamp can be found byte for byte."""
    nx = n if w >= h else max(3, round(n * w / h))
    ny = n if h >= w else max(3, round(n * h / w))
    holes = [(x + w * (i + .5) / nx, yy) for i in range(nx) for yy in (y, y + h)]
    holes += [(xx, y + h * (i + .5) / ny) for i in range(ny) for xx in (x, x + w)]
    return "".join(f'<circle cx="{a:.1f}" cy="{b:.1f}" r="{r}" fill="#000"/>' for a, b in holes)


def stamp_mark(pal, uid, small=False, g=NEW):
    """make_tool_brands.stamp_mark with the stamp geometry as a parameter (g=OLD reproduces Option F exactly)."""
    gap = 28 if small else 22
    sx, sy, sw, sh = g["sx"], g["sy"], g["sw"], g["sh"]
    n, r = (4, 16) if small else (5, 11)
    cut = (f'<rect x="{num(sx - gap)}" y="{num(sy - gap)}" width="{num(sw + 2 * gap)}" '
           f'height="{num(sh + 2 * gap)}" rx="10" fill="#000"/>')
    flap = "" if small else f'<path d="{g["flap"]}" fill="none" stroke="#000" stroke-width="22" stroke-linejoin="round"/>'
    band = f'<rect x="{num(sx)}" y="{sy + sh / 2 - g["band"] / 2:.1f}" width="{num(sw)}" height="{num(g["band"])}" fill="#000"/>'
    return (f'<defs><mask id="e{uid}" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">'
            f'<rect x="40" y="{g["ey"]}" width="400" height="296" rx="26" fill="#fff"/>{cut}{flap}</mask>'
            f'<mask id="s{uid}" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">'
            f'<rect x="{num(sx)}" y="{num(sy)}" width="{num(sw)}" height="{num(sh)}" rx="3" fill="#fff"/>'
            f'{perforations(sx, sy, sw, sh, n, r)}{band}</mask></defs>'
            f'<rect width="512" height="512" fill="{pal["ink"]}" mask="url(#e{uid})"/>'
            f'<rect width="512" height="512" fill="{pal["blue"]}" mask="url(#s{uid})"/>')


def svg(body, w, h):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.1f} {h:.1f}" width="{w:.1f}" height="{h:.1f}">{body}</svg>'


def icon(mark_svg, mac=False):
    """Same tiles as make_tool_brands.icon. macOS: 824/1024 body on transparent (Apple grid)."""
    if mac:
        k = 824 / 1024
        off = (1 - k) / 2 * 512
        tile = f'<rect x="{off:.2f}" y="{off:.2f}" width="{512 * k:.2f}" height="{512 * k:.2f}" rx="92" fill="{BLACK}"/>'
        inner = f'<g transform="translate({off + 512 * k * .12:.2f} {off + 512 * k * .12:.2f}) scale({k * .76:.4f})">{mark_svg}</g>'
    else:
        tile = f'<rect width="512" height="512" rx="112" fill="{BLACK}"/>'
        inner = f'<g transform="translate(56 56) scale(.78)">{mark_svg}</g>'
    return svg(tile + inner, 512, 512)


def swap(text, tone, uid, small=False):
    """Replace the Option F stamp in a source file with the new one, failing loudly if it is not there."""
    pal = ON_DARK if tone == "dark" else ON_LIGHT
    old = stamp_mark(pal, uid, small, OLD)
    if old not in text:
        raise SystemExit(f"old stamp (uid {uid}) not found: the source files changed, check the brand generator")
    return text.replace(old, stamp_mark(pal, uid, small, NEW))


def masters():
    src = source_dir()
    out = {}
    for tone in ("dark", "light"):
        u = f"st{tone[0]}"
        for name, uid, small in ((f"mark-on-{tone}", u, False), (f"mark-small-on-{tone}", u + "s", True),
                                 (f"lockup-on-{tone}", u + "l", False), (f"by-blackcore-on-{tone}", u + "c", False)):
            orig = (src / f"stamp-n-ship-{name}.svg").read_text(encoding="utf-8")
            out[name] = (orig, swap(orig, tone, uid, small))
    out["app-icon-macos"] = ((src / "stamp-n-ship-app-icon-macos.svg").read_text(encoding="utf-8"),
                             icon(stamp_mark(ON_DARK, "ic"), mac=True))
    out["app-icon-windows"] = ((src / "stamp-n-ship-app-icon-windows.svg").read_text(encoding="utf-8"),
                               icon(stamp_mark(ON_DARK, "ic")))
    out["app-icon-macos-small"] = (None, icon(stamp_mark(ON_DARK, "ics", True), mac=True))
    out["app-icon-windows-small"] = (None, icon(stamp_mark(ON_DARK, "ics", True)))
    bcs = ('<path fill="#F2F2F0" d="M0 160V68A68 68 0 0 1 68 0H332A68 68 0 0 1 400 68V160Z'
           'M0 240H400V332A68 68 0 0 1 332 400H68A68 68 0 0 1 0 332Z"/>')
    out["_bcs"] = (None, svg(bcs, 400, 400))
    return out


def b64svg(s):
    return "data:image/svg+xml;base64," + base64.b64encode(s.encode()).decode()


def stamp_only(g, scale=1.0):
    """Just the stamp, cropped to its box, for the proportion row."""
    pal = ON_DARK
    body = stamp_mark(pal, "p" + str(g["sw"]), False, g)
    pad = 14
    vb = f'{g["sx"] - pad} {g["sy"] - pad} {g["sw"] + 2 * pad} {g["sh"] + 2 * pad}'
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" width="{(g["sw"] + 2 * pad) * scale}" '
            f'height="{(g["sh"] + 2 * pad) * scale}"><rect x="-1000" y="-1000" width="3000" height="3000" fill="{BLACK}"/>{body}</svg>')


def sheet_html(m):
    def img(s, h, bg=BLACK):
        return f'<div class="cell" style="background:{bg}"><img src="{b64svg(s)}" style="height:{h}px;max-width:100%"></div>'
    rows = [("MARK", "mark-on-dark", 240, BLACK), ("MARK ON LIGHT", "mark-on-light", 240, WHITE),
            ("SMALL MARK (UNDER 64 PX)", "mark-small-on-dark", 160, BLACK),
            ("LOCKUP WITH BY BLACKCORE SUPPLY", "by-blackcore-on-dark", 72, BLACK),
            ("APP ICON, MACOS", "app-icon-macos", 220, "#2A2B30"), ("APP ICON, WINDOWS", "app-icon-windows", 220, "#2A2B30")]
    body = "".join(f'<div class="lab">{lab}</div><div class="pair">{img(m[k][0], h, bg)}{img(m[k][1], h, bg)}</div>'
                   for lab, k, h, bg in rows)
    sizes = "".join(f'<img src="{b64svg(m["app-icon-macos-small" if px < 64 else "app-icon-macos"][1])}" '
                    f'style="width:{px}px;height:{px}px">' for px in (16, 32, 64, 128))
    ratio = (f'<div class="pair"><div class="cell" style="background:{BLACK};gap:48px">'
             f'<img src="{b64svg(stamp_only(OLD))}" style="height:200px">'
             f'<img src="{b64svg(m["_bcs"][1])}" style="height:170px">'
             f'<img src="{b64svg(stamp_only(NEW))}" style="height:200px"></div>'
             f'<div class="cell note" style="background:{BLACK}">Left to right: old stamp, Blackcore mark, new stamp.<br>'
             f'Blackcore mark: square, core band at 40 / 20 / 40.<br>'
             f'New stamp: square, band through the middle at 40 / 20 / 40, 5 perforations on each side.<br>'
             f'Old stamp: 192 x 216 portrait, band 44 high.<br>Envelope: symmetrical, V flap centred. Colours unchanged.</div></div>')
    return (f'<!doctype html><meta charset="utf-8"><style>*{{margin:0;box-sizing:border-box}}'
            f'body{{background:#1B1C1F;padding:40px;width:1520px;font-family:Helvetica Neue,Arial,sans-serif;color:{WHITE}}}'
            f'h1{{font-size:34px;font-weight:800}} .sub{{color:#B9BAB6;font-size:18px;margin:8px 0}}'
            f'.lab{{font:700 15px Helvetica Neue,Arial;letter-spacing:.2em;color:#B9BAB6;margin:28px 0 10px}}'
            f'.pair{{display:grid;grid-template-columns:1fr 1fr;gap:16px}}'
            f'.cell{{padding:28px;display:flex;align-items:center;justify-content:center;border-radius:12px;overflow:hidden}}'
            f'.note{{justify-content:flex-start;font-size:18px;line-height:30px;color:#B9BAB6}}'
            f'.head{{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:24px;font:800 22px Helvetica Neue,Arial}}'
            f'.head span:last-child{{color:#8EA2FF}}</style>'
            f'<h1>Stamp’n’ship logo: stamp redrawn to the Blackcore proportions, envelope symmetrical</h1>'
            f'<div class="sub">v0.3.0. Left: Option F. Right: the new mark.</div>'
            f'<div class="head"><span>BEFORE</span><span>AFTER</span></div>{body}'
            f'<div class="lab">PROPORTIONS</div>{ratio}'
            f'<div class="lab">AFTER: MACOS ICON AT 16, 32, 64, 128 PX</div>'
            f'<div class="cell" style="background:#2A2B30;gap:32px;justify-content:flex-start">{sizes}</div>')


def write_png(page, svg_text, path, px):
    page.set_content(f'<body style="margin:0;background:transparent">'
                     f'<img src="{b64svg(svg_text)}" style="width:{px}px;height:{px}px;display:block"></body>')
    page.locator("img").screenshot(path=str(path), omit_background=True)


def build_icons(browser, m):
    d = HERE / "icons"
    iconset = d / "icon.iconset"
    shutil.rmtree(d, ignore_errors=True)
    iconset.mkdir(parents=True)
    page = browser.new_page(device_scale_factor=1)
    mac, mac_s = m["app-icon-macos"][1], m["app-icon-macos-small"][1]
    win, win_s = m["app-icon-windows"][1], m["app-icon-windows-small"][1]
    for base in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            px = base * scale
            write_png(page, mac_s if px < 64 else mac, iconset / f"icon_{base}x{base}{'@2x' if scale == 2 else ''}.png", px)
    sizes = (256, 128, 64, 48, 32, 24, 16)
    for px in sizes:
        write_png(page, win_s if px < 64 else win, d / f"win-{px}.png", px)
    write_png(page, mac, d / "icon-1024.png", 1024)
    page.close()
    imgs = [Image.open(d / f"win-{px}.png").convert("RGBA") for px in sizes]
    imgs[0].save(d / "icon.ico", sizes=[i.size for i in imgs], append_images=imgs[1:])
    subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(d / "icon.icns")], check=True)
    return d


def main():
    m = masters()
    (HERE / "masters").mkdir(exist_ok=True)
    for k, (_, new) in m.items():
        if not k.startswith("_"):
            (HERE / "masters" / f"stamp-n-ship-{k}.svg").write_text(new, encoding="utf-8")
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1600, "height": 900}, device_scale_factor=1)
        page.set_content(sheet_html(m))
        page.wait_for_timeout(300)
        page.screenshot(path=str(HERE / "before-after.png"), full_page=True)
        page.close()
        if "--icons" in sys.argv:
            d = build_icons(browser, m)
            build = REPO / "build"
            shutil.copy2(d / "icon.icns", build / "icon.icns")
            shutil.copy2(d / "icon.ico", build / "icon.ico")
            shutil.copy2(d / "icon-1024.png", build / "icon.png")
            (build / "icon.svg").write_text(m["app-icon-macos"][1], encoding="utf-8")
            print("wrote build/icon.icns, icon.ico, icon.png, icon.svg")
        browser.close()
    print("wrote", HERE / "before-after.png")


if __name__ == "__main__":
    main()
