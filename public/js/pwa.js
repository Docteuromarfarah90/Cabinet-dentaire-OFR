(function () {
  let deferredPrompt = null;
  function byId(id) { return document.getElementById(id); }
  function installed() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  }
  function update() {
    const button = byId('pwa-install-button');
    const status = byId('pwa-install-status');
    if (button) button.hidden = !deferredPrompt || installed();
    if (status) status.hidden = !installed();
  }
  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    deferredPrompt = event;
    update();
  });
  window.addEventListener('appinstalled', function () {
    deferredPrompt = null;
    update();
  });
  function init() {
    const button = byId('pwa-install-button');
    if (button) {
      button.addEventListener('click', async function () {
        if (!deferredPrompt) return;
        const prompt = deferredPrompt;
        deferredPrompt = null;
        button.hidden = true;
        try {
          await prompt.prompt();
          await prompt.userChoice;
        } catch (_error) { /* Les instructions restent disponibles. */ }
        update();
      });
    }
    update();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function () {
        /* L'application reste utilisable sans service worker. */
      });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
