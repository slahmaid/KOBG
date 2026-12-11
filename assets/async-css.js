/* Homepage only: promote the page stylesheet (styles.<group>.min.css) from media=print to all once loaded (CSP-safe; no inline handlers). */
(function () {
  var l = document.querySelector('link[rel="stylesheet"][href*="styles."][href*=".min.css"][media="print"]');
  if (!l) return;
  function apply() { if (l.media === 'print') l.media = 'all'; }
  if (l.sheet) apply();
  else if (l.addEventListener) l.addEventListener('load', apply);
  // Cached stylesheet may fire load before this script; poll briefly.
  var n = 0, t = setInterval(function () {
    if (l.sheet || ++n > 40) { clearInterval(t); apply(); }
  }, 25);
})();
