// Single source of truth for the shelf. Imported by the browser and by the server.
// Amounts are integer paise.

export const PRODUCTS = Object.freeze([
  {
    id: 'dabara-set',
    name: 'Dabara set',
    kind: 'Steel tumbler and dabara',
    spec: 'Classic, 150 ml',
    priceMinor: 64900,
    art: 'dabara',
    summary: 'The steel tumbler and its saucer-bowl, rolled and hand-finished in Thanjavur.',
    detail:
      'Double-rolled rims stay cool enough to hold. The dabara is wide on purpose: it is where the pull happens, and where a hot cup rests until it is ready to drink. Hand wash, no scouring pads.',
    notes: ['Food-grade 304 steel', 'Tumbler holds 150 ml', 'Dabara fits the tumbler and most 4 cup filters'],
  },
  {
    id: 'everyday-250',
    name: 'Everyday filter coffee',
    kind: 'Coffee and chicory, 250 g',
    spec: '80:20 coffee to chicory',
    priceMinor: 34900,
    art: 'bag-green',
    summary: 'The cup most mornings in Bengaluru taste like: round, chocolate-dark, with a thick body.',
    detail:
      'Eighty parts medium-dark Arabica and Robusta, twenty parts French-style chicory. Ground for a steel filter and packed within a day of roasting. Use two heaped tablespoons for a 150 ml cup.',
    notes: ['Roasted Tuesday and Friday', 'Ground for steel filters', 'Lasts about 35 cups'],
  },
  {
    id: 'peaberry-250',
    name: 'Peaberry',
    kind: 'Pure coffee, 250 g',
    spec: 'Coorg, medium roast',
    priceMinor: 42900,
    art: 'bag-slate',
    summary: 'Single-seed cherries, sorted by hand. Brighter than the everyday blend, with a stone-fruit finish.',
    detail:
      'Peaberries are the round, single beans that form when a cherry carries one seed instead of two. We pick them out from the Coorg lots, roast them lighter, and leave the chicory out so the fruit shows.',
    notes: ['No chicory', 'Medium roast', 'Best with a slower drip'],
  },
  {
    id: 'estate-250',
    name: 'Chikmagalur single estate',
    kind: 'Pure coffee, 250 g',
    spec: 'Washed Arabica, dark roast',
    priceMinor: 49900,
    art: 'bag-ink',
    summary: 'One hillside, one harvest. Dark-roasted so it holds up to hot milk and a spoon of jaggery.',
    detail:
      'Grown under silver oak shade on a family estate near Baba Budangiri. Washed, dried on raised beds, and roasted dark enough to carry milk. Each bag is stamped with its roast day.',
    notes: ['Single estate lot', 'Dark roast', 'Roast day stamped on the bag'],
  },
  {
    id: 'filter-4cup',
    name: 'Two-chamber steel filter',
    kind: 'Filter, 4 cup',
    spec: 'Brews about 240 ml',
    priceMinor: 89900,
    art: 'filter',
    summary: 'A heavy steel filter with a fine-drilled lower plate, so the decoction drips slowly and stays strong.',
    detail:
      'Pour hot water over the grounds, press the disc lightly, close the lid and wait twenty minutes. The upper chamber is drilled with 0.4 mm holes; the lower chamber holds the decoction until you pour.',
    notes: ['Brews 4 small cups', 'Dishwasher safe', 'Stable on a gas or induction hob'],
  },
  {
    id: 'starter-kit',
    name: 'Starter kit',
    kind: 'Filter, 250 g coffee and dabara set',
    spec: 'Everything for the first cup',
    priceMinor: 149900,
    art: 'kit',
    summary: 'The filter, a bag of the everyday 80:20 and a dabara set, boxed together.',
    detail:
      'If you are starting from nothing, this is the shortest road to a good cup. It holds the 4 cup filter, a 250 g bag of everyday filter coffee and the classic dabara set, with a one-page brewing card.',
    notes: ['Filter, bag and dabara set', 'Brewing card included', 'Saves ₹398 against buying separately'],
  },
]);

const BY_ID = new Map(PRODUCTS.map((p) => [p.id, p]));
export const getProduct = (id) => BY_ID.get(id);

/** Indian digit grouping, no decimals when whole: 149900 -> "₹1,499". */
export function formatINR(amountMinor) {
  const rupees = Math.floor(amountMinor / 100);
  const paise = amountMinor % 100;
  let s = String(rupees);
  if (s.length > 3) {
    const last3 = s.slice(-3);
    const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    s = `${rest},${last3}`;
  }
  return `₹${s}${paise ? '.' + String(paise).padStart(2, '0') : ''}`;
}
