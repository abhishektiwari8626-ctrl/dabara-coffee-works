// Runs before first paint. It only sets flags the stylesheet needs, so nothing flashes.
(function () {
  var root = document.documentElement;
  root.classList.add('js');
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var seen = false;
  try {
    seen = window.sessionStorage.getItem('dabara:intro') === '1';
  } catch (e) {
    seen = true;
  }
  if (!reduced && !seen && location.pathname === '/') root.setAttribute('data-intro', 'play');
})();
