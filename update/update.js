const app = new URL('../ios/', location.href);
const button = document.getElementById('refreshKama');
const status = document.getElementById('updateStatus');

button.onclick = async () => {
  button.disabled = true;
  status.textContent = 'Refreshing Kama…';
  try {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.filter(item => item.scope === app.href).map(item => item.unregister()));
    }
    if ('caches' in window) {
      const names = await caches.keys();
      const prefix = 'kama-ios:' + app.href + ':';
      await Promise.all(names.filter(name => name.startsWith(prefix)).map(name => caches.delete(name)));
    }
    const latest = new URL(app);
    latest.searchParams.set('refresh', Date.now().toString());
    location.replace(latest.href);
  } catch {
    status.textContent = 'Could not refresh Kama. Try again or open Kama in an Incognito window.';
    button.disabled = false;
  }
};
