// Sets the theme before the first paint. A file of its own, because the desktop app allows no inline scripts.
(function () {
  var theme = 'dark';
  try {
    theme = localStorage.getItem('floz-eda-theme') || theme;
  } catch (e) {
    // Storage is blocked: the dark theme stays
  }
  var light = theme === 'light';
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.classList.toggle('light', light);
  document.documentElement.classList.toggle('dark', !light);
})();
