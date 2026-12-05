// Starts the app: the Studio, the Player, and the tabs between them.
(function () {
  'use strict';

  const T = window.TuneLab;
  const prefs = T.store.loadPrefs();
  const tabs = ['studio', 'player'];

  const { opened } = T.studio.init();
  T.player.init();

  // Inside a Claude artifact: hide downloads where files can't be saved,
  // and keep saved songs in the person's private storage.
  if (T.core.EMBEDDED) {
    T.core.downloads().then((dl) => document.documentElement.classList.toggle('no-downloads', !dl));
    T.store.connectCloud();
  }

  tabs.forEach((name, i) => {
    const btn = document.getElementById('tab-' + name);
    btn.addEventListener('click', () => T.core.showTab(name));
    btn.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      T.core.showTab(next);
      document.getElementById('tab-' + next).focus();
    });
  });

  T.core.showTab(!opened && prefs.tab === 'player' ? 'player' : 'studio');
})();
