(() => {
  const localPlay = location.pathname.endsWith('/game.html') &&
    new URLSearchParams(location.search).get('play') === 'local';
  window.kamaPwaLocalPlay = localPlay;

  function watchForUpdates(registration) {
    function offerUpdate() {
      if (!navigator.serviceWorker.controller || !registration.waiting || document.getElementById('kamaUpdate')) return;
      const banner = document.createElement('aside');
      banner.id = 'kamaUpdate';
      banner.setAttribute('aria-label', 'Kama update available');
      const button = document.createElement('button');
      button.className = 'button primary';
      button.type = 'button';
      button.textContent = 'Update Kama';
      button.onclick = () => {
        const worker = registration.waiting;
        if (!worker) {
          location.reload();
          return;
        }
        button.disabled = true;
        navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
        worker.postMessage('KAMA_APPLY_UPDATE');
      };
      banner.append(button);
      document.body.append(banner);
    }
    function watchInstalling() {
      registration.installing?.addEventListener('statechange', offerUpdate);
    }
    registration.addEventListener('updatefound', watchInstalling);
    watchInstalling();
    offerUpdate();
  }

  document.addEventListener('DOMContentLoaded', () => {
    const offlineStatus = document.getElementById('offlineStatus');
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
        .then(registration => {
          watchForUpdates(registration);
          return navigator.serviceWorker.ready;
        })
        .then(() => {
          if (offlineStatus) offlineStatus.textContent = 'Local play is ready for offline use.';
        })
        .catch(() => {
          if (offlineStatus) offlineStatus.textContent = 'Open Kama online to finish setting up offline play.';
        });
    }

    if (!localPlay) return;
    document.getElementById('deleteAccount').disabled = true;
    const joinSection = document.getElementById('duetJoin').closest('.duet-join');
    joinSection.classList.add('hidden');
    const signIn = document.createElement('a');
    signIn.className = 'button primary';
    signIn.href = 'signin.html';
    signIn.textContent = 'Sign in for Duet';
    document.getElementById('duetLobby').append(signIn);

    const originalSetMode = setMode;
    setMode = function (mode) {
      originalSetMode(mode);
      if (mode === 'duet') {
        document.getElementById('duetStatus').textContent =
          'Sign in with internet access to play with a remote partner.';
      }
    };
  });
})();
