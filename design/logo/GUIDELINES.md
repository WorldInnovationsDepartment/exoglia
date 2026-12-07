# Exoglia — logo usage (Halftone)

**Idea.** The word runs half-lit, like glia: support cells that run all the time but never fire. The only solid cell is
the dot of the i, in amber: the mind. *The mind decides what they should be. The exoglia keeps them there.*
It's a sibling of Sendcast (one grain leaves the grid) and `[~]` (code holds water). Here everything runs in the
background, and one thing holds still.

## Construction
1. A 9-row pixel alphabet: rows 0–1 ascender, 2–6 x-height, 7–8 descender. One empty column between letters.
   "exoglia" is **29 × 9 cells**.
2. Every inked cell is a **2 × 2 checker** (top-left and bottom-right lit). The checker runs on across cells.
3. **One exception:** the dot of the i is one solid cell. In colour it's amber; in one colour it's still solid. The
   solid-vs-checker contrast carries the idea without colour.
4. Icon: the i, **3 cells wide** (dot 3 × 3, one gap row, stem 3 × 5 in checker).
5. The masters are built by `build_kit.py`. Don't redraw or retype them.

## Files (`svg/`, `png/`)
| File | Use |
|---|---|
| `exoglia-wordmark-on-dark` | **Primary logo.** Dark surfaces, the site, README, slides |
| `exoglia-wordmark-on-light` | Paper / white surfaces |
| `exoglia-wordmark-black` / `-white` | One colour: print, embossing, photos, single-ink |
| `exoglia-wordmark-on-dark-animated` / `-on-light-animated` | Site header, README, intro screens (see Motion) |
| `exoglia-symbol-*` | The i alone, transparent. Only where the wordmark doesn't fit |
| `exoglia-app-icon-on-dark` / `-on-light` | App icon / avatar tile, **48 px and up** |
| `exoglia-icon-small-*` | **16–47 px**: drawn on a 16 px grid, crisp at 16, 32 and 48 |
| `exoglia-maskable` | Full-bleed tile for Android/iOS masks |
| `web/` | `favicon.ico` (16/32/48), `favicon.svg`, apple-touch, 192/512, maskable, `site.webmanifest`, `head-snippet.html` |
| `obsidian/` | Ribbon icon (`currentColor`, 100 × 100) and the `addIcon` snippet |

The wordmark is the logo. Use the icon only where the word can't fit (favicon, app icon, ribbon, avatar). Don't put the
icon next to the wordmark: the i is already in it.

## Colour
| Role | Name | HEX | RGB | Contrast |
|---|---|---|---|---|
| Ground | Ground | `#0E0F12` | 14 15 18 | — |
| Checker on dark | Bone | `#E8E1D1` | 232 225 209 | 14.7 : 1 on Ground |
| The dot on dark | Amber | `#FF9D33` | 255 157 51 | 9.2 : 1 on Ground |
| Ground, light | Paper | `#F3F0E8` | 243 240 232 | — |
| Checker on light | Ink | `#14161A` | 20 22 26 | 15.9 : 1 on Paper |
| The dot on light | Deep amber | `#C96A00` | 201 106 0 | 3.3 : 1 on Paper (passes 3 : 1 for graphics) |

1. Amber is the same as `[~]`'s phosphor amber on purpose: it's the family's human colour.
2. Never put bright amber on paper (about 2 : 1). Use deep amber.
3. Only the dot is ever amber. Nothing else in the logo takes the signal colour.
4. No CMYK or Pantone yet: proof Deep amber on the real stock before printing.

## Clear space and size
1. **Unit = one cell** (the height of the i's dot). Keep **2 cells** clear on every side. The SVGs already include this.
2. Wordmark: **116 px wide (content) and up**. That's where each checker square is 2 px. For the crispest result on
   screen, use widths that are multiples of 58 px (116, 174, 232…). Below that, the checker blurs to grey: the word
   still reads, but the texture is lost.
3. Icon: the full app icon from 48 px. Between 16 and 47 px, use the small cut. Don't go below 16 px.

## Motion
1. The checker of each cell flips phase in its own slow rhythm (2.4–5.6 s): background work.
2. **The dot never moves, blinks or fades.** That's the whole point.
3. The animated SVGs are CSS only (no JS) and stay still when the system asks for reduced motion.
4. Don't animate the wordmark below 116 px, or the small icon.

## Backgrounds
1. Best: Ground `#0E0F12` with the on-dark files, or Paper or white with the on-light files.
2. Photos and mid-tones: one-colour white or black on a calm area. The checker needs a flat ground behind it.

## Type (suggested, not part of the logo)
Headings and UI: JetBrains Mono (SIL OFL), as in `[~]`. Body: Inter.

## Don't
1. Fill the letters solid, or give the checker a different pattern or density.
2. Make any cell other than the i's dot solid or amber.
3. Recolour the dot to cyan, or the checker to amber.
4. Stretch, rotate, re-space, or rebuild the word from a pixel font.
5. Add glow, shadows, gradients or outlines.
6. Use the full app icon under 48 px, or the small cut above 48 px.
7. Animate the dot.

## Sources
`build_kit.py` rebuilds every SVG (Python 3, no dependencies). The presentation is in `board/board.html`, with slides in
`board/slides/`. The overview is `overview.png`. This is not a trademark search: run one before registering.
