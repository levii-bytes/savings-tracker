// Runs before the page paints so the chosen colours never flash. The choice belongs
// to this device, so it lives in localStorage and is not part of backups.
(() => {
  const KEY = 'ipon-theme';
  const MODES = ['auto', 'light', 'dark'];
  const THEMES = ['blue', 'green', 'violet', 'rose', 'orange', 'graphite'];
  const system = matchMedia('(prefers-color-scheme: dark)');
  let choice = {};

  const load = () => {
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(KEY));
    } catch { /* blocked or damaged: use the defaults */ }
    choice = {
      mode: MODES.includes(saved?.mode) ? saved.mode : 'auto',
      theme: THEMES.includes(saved?.theme) ? saved.theme : 'blue',
    };
  };
  const apply = () => {
    const root = document.documentElement;
    root.dataset.theme = choice.theme;
    root.dataset.mode = choice.mode === 'auto' ? (system.matches ? 'dark' : 'light') : choice.mode;
    // Colour the phone's status bar to match, once the stylesheet is ready.
    const ground = getComputedStyle(root).getPropertyValue('--ground').trim();
    if (ground) document.querySelector('meta[name=theme-color]').content = ground;
  };

  load();
  apply();
  addEventListener('DOMContentLoaded', apply);
  system.addEventListener('change', apply);
  addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    load();
    apply();
  });

  window.iponTheme = {
    MODES,
    THEMES,
    get: () => ({ ...choice }),
    set(change) {
      Object.assign(choice, change);
      try {
        localStorage.setItem(KEY, JSON.stringify(choice));
      } catch { /* still applies until the page closes */ }
      apply();
    },
  };
})();
