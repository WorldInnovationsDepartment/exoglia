#!/usr/bin/env python3
"""Exoglia logo kit: Halftone (checker), icon = the i, 3 cells wide. Rebuilds every SVG in kit/.

The idea: the word runs half-lit, like glia (they run but never fire). The only solid cell is the dot of the i, in
amber: the mind. The mind decides; the exoglia keeps it there.

Grid: a 9-row pixel alphabet (rows 0-1 ascender, 2-6 x-height, 7-8 descender), one empty column between letters,
29 x 9 cells for "exoglia". Every inked cell is a 2x2 checker (top-left and bottom-right on), except the i's dot.
Run: python3 kit/build_kit.py   (no dependencies)
"""
import os
import random

HERE = os.path.dirname(os.path.abspath(__file__))
SVG = os.path.join(HERE, "svg")

GROUND, BONE, AMBER = "#0E0F12", "#E8E1D1", "#FF9D33"
PAPER, INK, DEEP_AMBER = "#F3F0E8", "#14161A", "#C96A00"
SCHEMES = {  # name: (checker, dot, background used only for tiles/previews)
    "on-dark": (BONE, AMBER, GROUND),
    "on-light": (INK, DEEP_AMBER, PAPER),
    "black": ("#000000", "#000000", None),
    "white": ("#FFFFFF", "#FFFFFF", None),
}

GLYPHS = {
    "e": (2, [".###.", "#...#", "#####", "#....", ".####"]),
    "x": (2, ["#...#", ".#.#.", "..#..", ".#.#.", "#...#"]),
    "o": (2, [".###.", "#...#", "#...#", "#...#", ".###."]),
    "g": (2, [".####", "#...#", "#...#", "#...#", ".####", "....#", ".###."]),  # bowl matches the o
    "l": (0, ["#"] * 7),
    "i": (0, ["*", ".", "#", "#", "#", "#", "#"]),  # * = the dot, the one solid cell
    "a": (2, [".###.", "....#", ".####", "#...#", ".####"]),
}


def f(v):
    s = f"{v:.3f}".rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


def svg(title, body, w, h):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {f(w)} {f(h)}" width="{f(w)}" height="{f(h)}" '
            f'role="img" aria-labelledby="t">\n  <title id="t">{title}</title>\n{body}\n</svg>\n')


def sq(x, y, s):
    return f"M{f(x)} {f(y)}h{f(s)}v{f(s)}h{f(-s)}Z"


def checker(x, y, c, phase=0):
    h = c / 2
    return sq(x + phase * h, y, h) + sq(x + (1 - phase) * h, y + h, h)


def word_cells():
    out, x = [], 0
    for ch in "exoglia":
        top, rows = GLYPHS[ch]
        for r, line in enumerate(rows):
            for c, v in enumerate(line):
                if v != ".":
                    out.append((x + c, top + r, v == "*"))
        x += len(rows[0]) + 1
    return out, x - 1  # cells, width in columns (29)


# ------------------------------------------------------------------ wordmark
U = 20  # master cell; clear space = 2 cells
PAD = 2 * U


def wordmark(scheme, animate=False):
    fg, dot_c, _ = SCHEMES[scheme]
    cells, cols = word_cells()
    w, h = cols * U + 2 * PAD, 9 * U + 2 * PAD
    rnd = random.Random(7)
    still, anim, dot = [], [], ""
    for col, row, is_dot in cells:
        x, y = PAD + col * U, PAD + row * U
        if is_dot:
            dot = f'  <rect x="{f(x)}" y="{f(y)}" width="{U}" height="{U}" fill="{dot_c}"/>'
        elif animate:
            dur, delay = rnd.choice([2.4, 3.2, 4.0, 5.6]), rnd.uniform(0, 6)
            st = f'style="animation-duration:{dur}s;animation-delay:-{f(delay)}s"'
            anim.append(f'  <path class="a" {st} d="{checker(x, y, U, 0)}"/>'
                        f'<path class="b" {st} d="{checker(x, y, U, 1)}"/>')
        else:
            still.append(checker(x, y, U))
    if animate:
        css = ("  <style>path{fill:%s}.a,.b{animation:a steps(1) infinite}.b{animation-name:b}"
               "@keyframes a{0%%{opacity:1}50%%{opacity:0}}@keyframes b{0%%{opacity:0}50%%{opacity:1}}"
               "@media (prefers-reduced-motion:reduce){.a,.b{animation:none}.b{opacity:0}}</style>\n" % fg)
        body = css + "\n".join(anim) + "\n" + dot
    else:
        body = f'  <path fill="{fg}" d="{"".join(still)}"/>\n{dot}'
    return svg("exoglia", body, w, h)


# ------------------------------------------------------------------ symbol: the i, 3 cells wide
def i_paths(x0, y0, c, w=3, stem=5):
    dot = (x0, y0, w * c)
    d = "".join(checker(x0 + k * c, y0 + (w + 1 + r) * c, c) for r in range(stem) for k in range(w))
    return dot, d


def symbol(scheme):
    fg, dot_c, _ = SCHEMES[scheme]
    c = U
    pad = 2 * c
    (dx, dy, ds), d = i_paths(pad, pad, c)
    body = f'  <rect x="{f(dx)}" y="{f(dy)}" width="{f(ds)}" height="{f(ds)}" fill="{dot_c}"/>\n  <path fill="{fg}" d="{d}"/>'
    return svg("exoglia", body, 3 * c + 2 * pad, 9 * c + 2 * pad)


def app_icon(scheme, full_bleed=False, c=19):
    fg, dot_c, bg = SCHEMES[scheme]
    x0, y0 = 128 - 1.5 * c, 128 - 4.5 * c
    (dx, dy, ds), d = i_paths(x0, y0, c)
    tile = (f'  <rect width="256" height="256" fill="{bg}"/>' if full_bleed
            else f'  <rect width="256" height="256" rx="56" fill="{bg}"/>')
    return svg("exoglia", f'{tile}\n  <rect x="{f(dx)}" y="{f(dy)}" width="{f(ds)}" height="{f(ds)}" fill="{dot_c}"/>\n'
                          f'  <path fill="{fg}" d="{d}"/>', 256, 256)


# ------------------------------------------------------------------ small cut: drawn on the 16 px grid
def small(scheme, tile=True):
    """16 x 16, pixel-aligned: dot 6x6 (rows 1-6), gap row 7, stem 6x7 in a 1 px checker (rows 8-14), cols 5-10."""
    fg, dot_c, bg = SCHEMES[scheme]
    stem = "".join(sq(5 + i, 8 + j, 1) for i in range(6) for j in range(7) if (i + j) % 2 == 0)
    parts = []
    if tile and bg:
        parts.append(f'  <rect width="16" height="16" rx="3.5" fill="{bg}"/>')
    parts += [f'  <rect x="5" y="1" width="6" height="6" fill="{dot_c}"/>', f'  <path fill="{fg}" d="{stem}"/>']
    return svg("exoglia", "\n".join(parts), 16, 16)


def obsidian_ribbon():
    """For Obsidian addIcon(): viewBox 0 0 100 100, currentColor, the small-cut geometry (x 6.25)."""
    k = 6.25
    stem = "".join(sq((5 + i) * k, (8 + j) * k, k) for i in range(6) for j in range(7) if (i + j) % 2 == 0)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill="currentColor" '
            f'd="{sq(5 * k, 1 * k, 6 * k)}{stem}"/></svg>\n')


# ------------------------------------------------------------------ overview
def inner(markup, x, y, w, h):
    s = markup.split(">", 1)[1].rsplit("</svg>", 1)[0]
    vb = markup.split('viewBox="')[1].split('"')[0]
    return f'<svg x="{f(x)}" y="{f(y)}" width="{f(w)}" height="{f(h)}" viewBox="{vb}">{s}</svg>'


def overview():
    W = 1600
    wm = wordmark("on-dark")
    ww, wh = word_cells()[1] * U + 2 * PAD, 9 * U + 2 * PAD
    p = [f'<rect width="{W}" height="1180" fill="{GROUND}"/>',
         inner(wm, 40, 70, 1200, 1200 * wh / ww),
         f'<rect x="0" y="560" width="{W}" height="620" fill="{PAPER}"/>']
    # icons: on a lifted panel so the dark tiles show; real sizes, then the 16 px small cut at 1x and 2x
    p.append(f'<rect x="1290" y="60" width="270" height="440" rx="18" fill="#1C1E24"/>')
    p.append(inner(app_icon("on-dark"), 1315, 85, 220, 220))
    x = 1315
    for s in (64, 32):
        p.append(inner(app_icon("on-dark"), x, 330, s, s)); x += s + 18
    p.append(inner(small("on-dark"), x, 330, 16, 16)); x += 16 + 18
    p.append(inner(small("on-dark"), x, 330, 32, 32))
    p.append('<text x="1315" y="440" font-family="Menlo, monospace" font-size="15" fill="#8A8A8A">app icon 220 · 64 · 32</text>')
    p.append('<text x="1315" y="462" font-family="Menlo, monospace" font-size="15" fill="#8A8A8A">small cut 16 · 32</text>')
    # light half
    p.append(inner(wordmark("on-light"), 80, 600, 700, 700 * wh / ww))
    p.append(inner(wordmark("black"), 860, 600, 330, 330 * wh / ww))
    p.append(inner(app_icon("on-light"), 1260, 600, 200, 200))
    p.append(f'<rect x="860" y="740" width="330" height="{f(330 * wh / ww)}" fill="{INK}"/>')
    p.append(inner(wordmark("white"), 860, 740, 330, 330 * wh / ww))
    # colour chips
    for i, (name, hx) in enumerate([("Ground", GROUND), ("Bone", BONE), ("Amber", AMBER),
                                    ("Paper", PAPER), ("Ink", INK), ("Deep amber", DEEP_AMBER)]):
        x = 80 + i * 250
        p.append(f'<rect x="{x}" y="960" width="220" height="120" rx="10" fill="{hx}" stroke="#00000022"/>')
        p.append(f'<text x="{x}" y="1110" font-family="Menlo, monospace" font-size="18" fill="{INK}">{name} {hx}</text>')
    return svg("Exoglia — logo kit overview", "\n".join(p), W, 1180)


def main():
    os.makedirs(SVG, exist_ok=True)
    out = {}
    for s in SCHEMES:
        out[f"exoglia-wordmark-{s}"] = wordmark(s)
        out[f"exoglia-symbol-{s}"] = symbol(s)
        out[f"exoglia-icon-small-{s}"] = small(s, tile=s in ("on-dark", "on-light"))
    for s in ("on-dark", "on-light"):
        out[f"exoglia-wordmark-{s}-animated"] = wordmark(s, animate=True)
        out[f"exoglia-app-icon-{s}"] = app_icon(s)
    out["exoglia-maskable"] = app_icon("on-dark", full_bleed=True, c=15)
    for k, v in out.items():
        open(os.path.join(SVG, k + ".svg"), "w").write(v)
    open(os.path.join(HERE, "obsidian", "exoglia-ribbon.svg"), "w").write(obsidian_ribbon())
    open(os.path.join(HERE, "overview.svg"), "w").write(overview())
    print(f"wrote {len(out)} SVGs + ribbon + overview")


if __name__ == "__main__":
    main()
