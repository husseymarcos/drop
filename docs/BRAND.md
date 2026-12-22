# Drop — Brand Brief (v0, locked 2026-12-22)

Status: emoji, style, base colour, personality and icon are locked. Icon artwork is AI-drawn direction; redraw professionally before a major public launch.

## Settled decisions

- **Market and language:** people who live in a terminal, and whoever they hand a file to. English in the product and docs.
- **Name:** Drop. Domain and trademark checks: pending.
- **Emoji:** ☁️ a cloud. Why it fits: your file floats across the room and the link is gone soon after. It is a small cloud of your own, on your network, and not "the cloud".
- **Personality:** light and quick at the core, wrapped in ☁️ energy. Serious states (errors, expiry, security limits) stay calm and plain; brand moments (hero, waiting file, empty states, success) carry the cloud.
- **Theme base:** both. Day sky in light mode, night sky in dark mode.

## Palette

Base colour: `#5AA9F0` (Drop's existing sky, kept).

| Token | Hex | Role |
| --- | --- | --- |
| Base (sky) | `#5AA9F0` | hero sky, brand moments |
| Electric | `#0057FE` | icon background |
| Sky deep | `#2F7FD6` | borders, focus and drag states; not for body text |
| Deep | `#2769B3` | links and small blue text, surfaces that carry white text |
| Ink | `#0F1D33` | headings, body text, terminal surfaces |
| Ink soft | `#52627A` | secondary text on light surfaces |
| Tint | `#E6F2FD` | chips, badges, soft panels |
| Accent (lime) | `#D6F86B` | the one accent: primary button fill, highlights on navy; never text on light surfaces |
| Accent ink | `#1B2A05` | text on lime |
| Alert | `#C2410C` | error text on white |
| Night card | `#16223A` | dark-mode cards |
| Night text | `#EEF4FF` | dark-mode headings and body |
| Night text soft | `#A6B5CC` | dark-mode secondary text |
| Mascot body | `#F7F8FC` | artwork only |
| Mascot shade | `#BFD1F7` | artwork only |
| Mascot eyes and mouth | `#05113F` | artwork only |

Contrast (body text needs 4.5:1):

| Text | On | Ratio | Body text |
| --- | --- | --- | --- |
| Ink | white | 16.88:1 | pass |
| Ink | Base | 6.73:1 | pass |
| Ink | Tint | 14.86:1 | pass |
| Ink soft | white | 6.20:1 | pass |
| Ink soft | Tint | 5.46:1 | pass |
| Accent ink | Accent | 12.68:1 | pass |
| Accent | Ink | 14.07:1 | pass |
| White | Electric | 5.53:1 | pass |
| White | Deep | 5.59:1 | pass |
| Deep | Tint | 4.92:1 | pass |
| Alert | white | 5.18:1 | pass |
| Night text | Night card | 14.37:1 | pass |
| Night text soft | Night card | 7.63:1 | pass |
| White | Sky deep | 4.10:1 | **fail**, large text only |
| White | Base | 2.51:1 | **fail** at every size |

On Base, use Ink for text. Status colours are always paired with text.

## Icon and mascot

- **Mark:** a glossy, oversized white cloud in three-quarter view, tilted and cropped by the right and bottom edges. Signature feature: a huge open grin eating a lime file with a folded corner. Two wide-set navy bead eyes with white highlights, the near one much larger. Background: electric blue. One version serves light and dark mode.
- **Style:** Character grid, glossy and oversized.
- **Files:** `brand/icon-master.png`, `brand/drop-icon.png` (rounded, for the README), exports in `brand/export/`.
- **Where it appears:** favicon on the site and on every page Drop serves, the site's navigation, the README header.
- **Where it never appears:** inside error messages, over the QR code, or next to the security limits.
- **In running text and the terminal:** the plain ☁️ emoji stands in for the mascot.

## Wordmark

`drop` in lowercase, Fredoka 600, tight tracking. White beside the icon in the hero navigation, Ink on light surfaces, Night text on dark ones. The product name in a sentence is "Drop"; the command is always `drop` in monospace.

## Typography

- **Display:** Fredoka 600–700, for headings and the wordmark on the site.
- **Text:** Figtree 400–600 on the site.
- **Code:** JetBrains Mono, for commands, URLs and the terminal.
- **Pages served by Drop:** system fonts only. They must work with no internet, so they never load a web font.
- Use tabular numbers for the countdown.

## Layout vibe

A sky with one card floating in it. Served pages have a single centred card, one large lime button and a countdown. The site opens on full sky with slow, blurred clouds, then settles onto pale paper with rounded white panels. Corners are generous, shadows are soft and blue-tinted, and motion drifts and stops under `prefers-reduced-motion`.

## Copy tone

Short sentences, plain verbs, no hype. Say what happens next.

- **To the person sharing (terminal, docs):** direct and exact. "Link expires in 4:59."
- **To the person receiving (web page):** warm and simple. "A file is waiting for you."
- **About limits:** honest first. "It is plain HTTP. Anyone on the same network who can see the traffic can read it."

Never imply that Drop encrypts files, or that a file is stored in the cloud.

## Open items

1. White text on Base in the site hero fails contrast. Darken the sky behind it or switch that text to Ink.
2. The site's step numbers use Sky deep on `#DCEFFF` (3.48:1). Move them to Deep.
3. Replace the ☁️ emoji on the served pages with the mascot, if the owner wants the face there too.
4. Professional redraw of the icon as a vector.
5. Domain and trademark checks.
