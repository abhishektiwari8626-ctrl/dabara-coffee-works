// Hand-built SVG illustrations for the shelf. Every drawing is a 400 x 400 canvas.
// Shared gradients live in the page's hidden <defs> sprite (see SPRITE below).

export const SPRITE = `
<svg class="sprite" width="0" height="0" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="g-steel" x1="0" x2="1" y1="0" y2="0">
      <stop offset="0" stop-color="#5D6D71"/><stop offset=".14" stop-color="#C9D4D6"/>
      <stop offset=".3" stop-color="#FAFCFC"/><stop offset=".48" stop-color="#B4C0C3"/>
      <stop offset=".78" stop-color="#798A8E"/><stop offset="1" stop-color="#4C5C60"/>
    </linearGradient>
    <linearGradient id="g-steel-soft" x1="0" x2="1" y1="0" y2="0">
      <stop offset="0" stop-color="#7E8E92"/><stop offset=".25" stop-color="#DCE5E6"/>
      <stop offset=".5" stop-color="#F4F8F8"/><stop offset=".8" stop-color="#9DAAAD"/>
      <stop offset="1" stop-color="#6B7B7F"/>
    </linearGradient>
    <linearGradient id="g-foil" x1="0" x2="1" y1="0" y2="1">
      <stop offset="0" stop-color="#9EABAE"/><stop offset=".35" stop-color="#F2F6F6"/>
      <stop offset=".65" stop-color="#B7C2C4"/><stop offset="1" stop-color="#E4EBEC"/>
    </linearGradient>
    <linearGradient id="g-bagshade" x1="0" x2="1" y1="0" y2="0">
      <stop offset="0" stop-color="#000" stop-opacity=".28"/><stop offset=".12" stop-color="#000" stop-opacity="0"/>
      <stop offset=".34" stop-color="#fff" stop-opacity=".16"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/>
      <stop offset=".88" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".3"/>
    </linearGradient>
    <linearGradient id="g-coffee" x1="0" x2="0" y1="0" y2="1">
      <stop offset="0" stop-color="#7B4A27"/><stop offset="1" stop-color="#2E170B"/>
    </linearGradient>
    <radialGradient id="g-shadow" cx=".5" cy=".5" r=".5">
      <stop offset="0" stop-color="#25160F" stop-opacity=".32"/><stop offset="1" stop-color="#25160F" stop-opacity="0"/>
    </radialGradient>
  </defs>
</svg>`;

const shadow = (cx = 200, cy = 338, rx = 150, ry = 15) =>
  `<ellipse class="art-shadow" cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#g-shadow)"/>`;

/** Steel tumbler centred on x=0, standing on y=0, 90 wide at the rim and 190 tall. */
function tumblerShape() {
  return `
  <g class="tumbler">
    <path d="M-45 -190 L45 -190 L37 -6 Q0 6 -37 -6 Z" fill="url(#g-steel)"/>
    <path d="M-45 -190 L-37 -6" stroke="#fff" stroke-opacity=".35" stroke-width="1"/>
    <ellipse cx="0" cy="-190" rx="45" ry="8" fill="#31403F"/>
    <ellipse cx="0" cy="-188" rx="40" ry="6" fill="url(#g-coffee)"/>
    <ellipse cx="0" cy="-190" rx="45" ry="8" fill="none" stroke="#F4F8F8" stroke-width="2.2"/>
    <path d="M-44 -170 Q0 -160 44 -170" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="2"/>
    <path d="M-42 -150 Q0 -141 42 -150" fill="none" stroke="#3E4E52" stroke-opacity=".35" stroke-width="1.4"/>
    <path d="M-24 -176 L-20 -16" stroke="#fff" stroke-opacity=".6" stroke-width="5" stroke-linecap="round"/>
  </g>`;
}

/** Dabara: the wide steel saucer-bowl, centred on x=0, base on y=0. */
function dabaraShape() {
  return `
  <g class="dabara">
    <path d="M-118 -52 C-114 -12 -76 2 0 2 C76 2 114 -12 118 -52 Z" fill="url(#g-steel)"/>
    <ellipse cx="0" cy="-52" rx="118" ry="21" fill="#2F3C3F"/>
    <ellipse cx="0" cy="-48" rx="102" ry="15" fill="url(#g-coffee)"/>
    <ellipse cx="-24" cy="-50" rx="44" ry="6" fill="#F0E2C6" fill-opacity=".85"/>
    <ellipse cx="30" cy="-46" rx="26" ry="4" fill="#F0E2C6" fill-opacity=".55"/>
    <ellipse cx="0" cy="-52" rx="118" ry="21" fill="none" stroke="#F4F8F8" stroke-width="3"/>
    <path d="M-100 -30 C-90 -10 -50 -2 -10 -2" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="4" stroke-linecap="round"/>
    <ellipse cx="0" cy="2" rx="44" ry="5" fill="#4C5C60"/>
  </g>`;
}

function dabaraSet() {
  return `${shadow(200, 322, 170, 16)}
  <g transform="translate(118 306)">${tumblerShape()}</g>
  <g transform="translate(268 318)">${dabaraShape()}</g>`;
}

/** Kolam: a lotus of crossed loops over a diamond lattice of dots. */
function kolam(cx, cy, stroke, scale = 1) {
  const s = 10;
  const pts = [];
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) if ((i + j) % 2 === 0 && Math.abs(i) + Math.abs(j) <= 4) pts.push([i * s, j * s]);
  return `<g transform="translate(${cx} ${cy}) scale(${scale})" stroke="${stroke}" fill="none" stroke-width="1.3" stroke-opacity=".85">
    ${pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${s}"/>`).join('')}
    ${pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.5" fill="${stroke}" stroke="none"/>`).join('')}
  </g>`;
}

/** A foil-lined coffee pouch with a crimped top, side folds and a kolam on the front. */
function bag({ fill, ink = '#F3F5F2', accent, name, line2, weight = '250 g', tilt = 0, scale = 1, nameSize = 22 }) {
  return `
  <g transform="translate(200 345) rotate(${tilt}) scale(${scale}) translate(-200 -345)">
    ${shadow(200, 346, 128, 12)}
    <path d="M96 84 L304 84 L314 322 Q314 342 292 346 Q200 354 108 346 Q86 342 86 322 Z" fill="${fill}"/>
    <path d="M96 84 L304 84 L314 322 Q314 342 292 346 Q200 354 108 346 Q86 342 86 322 Z" fill="url(#g-bagshade)"/>
    <path d="M118 96 Q112 210 104 338" fill="none" stroke="#000" stroke-opacity=".22" stroke-width="2.4"/>
    <path d="M282 96 Q288 210 296 338" fill="none" stroke="#000" stroke-opacity=".22" stroke-width="2.4"/>
    <path d="M126 150 Q150 190 138 250" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="10" stroke-linecap="round"/>
    <path d="M92 70 L308 70 L304 108 L96 108 Z" fill="url(#g-foil)"/>
    ${Array.from({ length: 9 }, (_, i) => `<path d="M${95 + i * 2} ${74 + i * 4} L${305 - i * 2} ${74 + i * 4}" stroke="#4C6670" stroke-opacity=".22" stroke-width="1"/>`).join('')}
    <path d="M92 70 L308 70" stroke="#fff" stroke-width="2"/>
    <rect x="140" y="124" width="120" height="112" fill="#F3F5F2"/>
    <rect x="140" y="124" width="120" height="112" fill="none" stroke="${fill}" stroke-width="2" stroke-opacity=".5"/>
    <text class="bag-name" x="200" y="160" text-anchor="middle" font-size="${nameSize}" fill="${fill}">${name}</text>
    <text class="bag-sub" x="200" y="182" text-anchor="middle" font-size="12.5" fill="#25160F">${line2}</text>
    <path d="M156 198 H244" stroke="${fill}" stroke-width="1.5"/>
    <text class="bag-sub" x="200" y="222" text-anchor="middle" font-size="13" fill="#4C6670">${weight}</text>
    ${kolam(200, 289, accent, 0.5)}
  </g>`;
}

const BAGS = {
  'bag-green': { fill: '#1F6B45', accent: '#F3F5F2', name: 'Everyday', line2: '80:20 blend' },
  'bag-slate': { fill: '#4C6670', accent: '#F3F5F2', name: 'Peaberry', line2: 'Coorg, medium' },
  'bag-ink': { fill: '#25160F', accent: '#C9D4D6', name: 'Chikmagalur', line2: 'Single estate', nameSize: 15.5 },
};

function filterShape() {
  return `
  <g class="filter">
    <path d="M-92 -146 L92 -146 L88 -6 Q0 12 -88 -6 Z" fill="url(#g-steel)"/>
    <ellipse cx="0" cy="-146" rx="92" ry="12" fill="#31403F"/>
    <path d="M-74 -132 Q0 -118 74 -132" fill="none" stroke="#fff" stroke-opacity=".4" stroke-width="2"/>
    <path d="M-88 -52 Q0 -38 88 -52" fill="none" stroke="#3E4E52" stroke-opacity=".4" stroke-width="2"/>
    <path d="M-90 -64 Q0 -50 90 -64" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="2"/>
    <path d="M-60 -136 L-56 -16" stroke="#fff" stroke-opacity=".6" stroke-width="7" stroke-linecap="round"/>
    <path d="M-78 -150 L78 -150 L74 -208 Q0 -194 -74 -208 Z" fill="url(#g-steel-soft)"/>
    <ellipse cx="0" cy="-208" rx="74" ry="9" fill="#F4F8F8"/>
    <ellipse cx="0" cy="-208" rx="74" ry="9" fill="none" stroke="#9DAAAD" stroke-width="1.6"/>
    <path d="M-58 -194 L-55 -158" stroke="#fff" stroke-opacity=".7" stroke-width="6" stroke-linecap="round"/>
    <rect x="-4" y="-262" width="8" height="52" fill="url(#g-steel)"/>
    <circle cx="0" cy="-268" r="13" fill="url(#g-steel)"/>
    <circle cx="-4" cy="-272" r="4" fill="#fff" fill-opacity=".8"/>
    <ellipse cx="0" cy="-212" rx="26" ry="5" fill="url(#g-steel)"/>
  </g>`;
}

function filterArt() {
  const holes = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 6; c++) holes.push(`<circle cx="${-25 + c * 10 + (r % 2) * 5}" cy="${-1 + (r - 1) * 5}" r="1.3" fill="#31403F"/>`);
  return `${shadow(200, 330, 160, 14)}
  <g transform="translate(168 322)">${filterShape()}</g>
  <g transform="translate(306 322)">
    <ellipse cx="0" cy="0" rx="36" ry="9" fill="url(#g-steel-soft)"/>
    <ellipse cx="0" cy="-3" rx="36" ry="9" fill="#C9D4D6"/>
    <g transform="translate(-0 -3)">${holes.join('')}</g>
    <ellipse cx="0" cy="-3" rx="36" ry="9" fill="none" stroke="#F4F8F8" stroke-width="1.6"/>
  </g>`;
}

function kitArt() {
  // Three pieces with room between them: the filter, the dabara bowl in front, and the coffee pouch.
  return `${shadow(200, 340, 176, 16)}
  <g transform="translate(86 324) scale(.6)">${filterShape()}</g>
  <g transform="translate(326 334) scale(.58)">
    <g transform="translate(-200 -345)">${bag({ ...BAGS['bag-green'], weight: '250 g' }).replace(/<ellipse class="art-shadow"[^>]*\/>/, '')}</g>
  </g>
  <g transform="translate(196 352) scale(.46)">${dabaraShape()}</g>`;
}

export const ART_LABELS = {
  dabara: 'A steel tumbler beside its wide dabara bowl',
  'bag-green': 'A green coffee pouch with a foil top and a kolam pattern',
  'bag-slate': 'A slate-blue coffee pouch with a foil top and a kolam pattern',
  'bag-ink': 'A dark brown coffee pouch with a foil top and a kolam pattern',
  filter: 'A two-chamber steel filter with its pressing disc beside it',
  kit: 'A steel filter, a coffee pouch and a dabara set together',
};

const DRAW = {
  dabara: dabaraSet,
  'bag-green': () => bag({ ...BAGS['bag-green'] }),
  'bag-slate': () => bag({ ...BAGS['bag-slate'] }),
  'bag-ink': () => bag({ ...BAGS['bag-ink'] }),
  filter: filterArt,
  kit: kitArt,
};

/** Product art as an inline SVG string. `decorative` hides it from assistive tech. */
const VIEWBOX = { dabara: '0 130 400 230', 'bag-green': '46 48 308 318', 'bag-slate': '46 48 308 318', 'bag-ink': '46 48 308 318', filter: '30 40 340 322', kit: '10 100 380 262' };

export function productArt(key, { decorative = false } = {}) {
  const a11y = decorative ? 'aria-hidden="true"' : `role="img" aria-label="${ART_LABELS[key]}"`;
  return `<svg class="art art-${key}" viewBox="${VIEWBOX[key]}" ${a11y} focusable="false" preserveAspectRatio="xMidYMax meet">${DRAW[key]()}</svg>`;
}

/** The mark: a tumbler tilted over a dabara, one small drawing. */
export const BRAND_MARK = `<svg class="mark" viewBox="0 0 40 40" aria-hidden="true" focusable="false">
  <path d="M10 4 L22 4 L20.5 22 L11.5 22 Z" fill="currentColor" transform="rotate(-24 22 4)"/>
  <path d="M4 33 H36 Q34 39 20 39 Q6 39 4 33 Z" fill="currentColor"/>
  <path d="M26 14 Q31 20 29 29" fill="none" stroke="#1F6B45" stroke-width="2.2" stroke-linecap="round"/>
</svg>`;

/** The steel filter drawing on its own, for the pull scene. */
export const filterShapeMarkup = filterShape;
