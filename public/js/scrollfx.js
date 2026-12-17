/**
 * Scroll-linked motion outside the pinned scene. Everything here is a pure function of the scroll position
 * (scrubbed), so it is right wherever the page loads and never leaves anything hidden or half-done.
 *
 * Four things only: the hero word lifts away letter by letter, the hero line drifts slower than the page,
 * each product's art is uncovered from below as its tile arrives, and the story statement darkens word by word
 * as you read down it. Nothing fades up. Not started at all under reduced motion.
 */
export function initScrollFx({ gsap, ScrollTrigger }) {
  // Lenis already eases the wheel, so scrubbing follows the scroll position directly. A touch screen has no Lenis
  // (the browser's own momentum scrolls), so it gets a short catch-up instead.
  const smooth = window.matchMedia('(pointer: coarse)').matches ? 0.3 : true;
  const scrub = (trigger, start, end) => ({ trigger, start, end, scrub: smooth, invalidateOnRefresh: true });

  const hero = document.getElementById('top');
  const letters = gsap.utils.toArray('.hero-letters .ch');
  if (hero && letters.length) {
    gsap.to(letters, { yPercent: (i) => -(10 + i * 9), ease: 'power1.in', scrollTrigger: scrub(hero, 'top top', 'bottom top') });
  }
  const arc = document.querySelector('.hero-arc');
  if (hero && arc) {
    gsap.to(arc, { yPercent: 9, ease: 'none', scrollTrigger: scrub(hero, 'top top', 'bottom top') });
  }

  // A cover in the tile's own colour lifts off the art. Animating a clip-path instead made the browser re-raster the
  // whole illustration on every frame; a transform on a flat layer costs the compositor almost nothing.
  gsap.utils.toArray('.tile .tile-art').forEach((art) => {
    const cover = document.createElement('span');
    cover.className = 'tile-cover';
    cover.setAttribute('aria-hidden', 'true');
    art.append(cover);
    gsap.fromTo(cover, { scaleY: 1 }, { scaleY: 0, ease: 'power2.out', scrollTrigger: scrub(art, 'top 92%', 'top 55%') });
  });

  // The statement is plain text in the page; here each word is wrapped so it can move from the muted secondary ink to
  // the primary ink (home.css mixes the two design tokens from --k). Both are readable on their own, so no scroll
  // position leaves a word hard to read. Driven straight from the scroll position: Lenis has already eased it.
  const statement = document.querySelector('.story-statement');
  if (statement) {
    const words = statement.textContent.trim().split(/\s+/);
    statement.textContent = '';
    const spans = words.map((word, i) => {
      const span = document.createElement('span');
      span.className = 'sw';
      span.textContent = word;
      statement.append(span);
      if (i < words.length - 1) statement.append(document.createTextNode(' '));
      return span;
    });
    const last = [];
    const overlap = 3; // how many words are mid-change at once
    const paint = (progress) => {
      const front = progress * (spans.length - 1 + overlap);
      spans.forEach((span, i) => {
        const k = Math.min(1, Math.max(0, (front - i) / overlap));
        if (last[i] !== undefined && Math.abs(last[i] - k) < 0.004) return;
        last[i] = k;
        span.style.setProperty('--k', k.toFixed(3));
      });
    };
    const trigger = ScrollTrigger.create({
      trigger: statement,
      start: 'top 82%',
      end: 'bottom 52%',
      invalidateOnRefresh: true,
      onUpdate: (self) => paint(self.progress),
      onRefresh: (self) => paint(self.progress),
    });
    paint(trigger.progress);
  }
}
