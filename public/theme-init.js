(function () {
  try {
    var theme = localStorage.getItem('cpp_studio_theme');
    if (theme !== 'light' && theme !== 'dark') {
      theme = 'dark';
    }
    var root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.setAttribute('data-theme', theme);
    root.style.colorScheme = theme;
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#09090b' : '#ffffff');
    }
  } catch (_) {}
})();
