(() => {
  const panel = document.getElementById('jobPushAlerts');
  if (!panel) return;
  const toggle = document.getElementById('jobPushToggle');
  const status = document.getElementById('jobPushStatus');
  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (appleMobile && !window.matchMedia('(display-mode: standalone)').matches &&
      !navigator.standalone) {
    status.textContent = 'On iPhone or iPad, add JobTruth to your Home Screen, then open it from there to turn on alerts.';
    return;
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    status.textContent = 'Browser notifications aren’t available on this device. You can sign up for email alerts above.';
    return;
  }

  let registration;
  let current;
  let serverKey;

  async function rpc(name, parameters = {}) {
    const response = await fetch(JOBTRUTH_SUPABASE_URL + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: { apikey: JOBTRUTH_SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(parameters)
    });
    if (!response.ok) throw new Error('Push subscription request failed');
    return response.json();
  }

  async function save(subscription, enable) {
    const { endpoint, keys } = subscription.toJSON();
    const saved = await rpc('jobtruth_manage_push', {
      push_endpoint: endpoint, public_key: keys.p256dh, secret_key: keys.auth, enable
    });
    if (!saved) throw new Error('This browser push service could not be registered.');
  }

  function render(message) {
    const blocked = Notification.permission === 'denied' && !current;
    toggle.hidden = blocked;
    toggle.textContent = current ? 'Turn off browser alerts' : 'Turn on browser alerts';
    status.textContent = message ?? (blocked
      ? 'Notifications are blocked in your browser settings.'
      : current ? 'Browser alerts are on for this device.' : 'Turn on alerts for this device.');
  }

  async function prepare() {
    try {
      const [worker, key] = await Promise.all([
        navigator.serviceWorker.register('/service-worker.js'),
        rpc('jobtruth_push_public_key')
      ]);
      registration = worker.active ? worker : await navigator.serviceWorker.ready;
      if (typeof key !== 'string') throw new Error('Push key unavailable');
      const base64 = key.replace(/-/g, '+').replace(/_/g, '/');
      serverKey = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      current = await registration.pushManager.getSubscription();
      if (current) await save(current, true);
      render();
    } catch {
      status.textContent = 'Browser alerts are temporarily unavailable. Refresh to try again.';
    }
  }

  toggle.addEventListener('click', async () => {
    toggle.disabled = true;
    try {
      if (current) {
        await save(current, false);
        await current.unsubscribe();
        current = null;
        render('Browser alerts are off for this device.');
        return;
      }
      if (await Notification.requestPermission() !== 'granted') {
        render('Notification permission was not granted.');
        return;
      }
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: serverKey
      });
      try {
        await save(subscription, true);
      } catch (error) {
        await subscription.unsubscribe();
        throw error;
      }
      current = subscription;
      render();
    } catch {
      render('We couldn’t update browser alerts. Please try again.');
    } finally {
      toggle.disabled = false;
    }
  });

  prepare();
})();
