
const CACHE = 'jobtruth-v37';
const ASSETS = [
  './',
  'index.html',
  'styles.css',
  'homepage-banner.webp',
  'contact.html',
  'privacy.html',
  'feedback.js',
  'app.js',
  'job-email-alerts.js',
  'job-push-alerts.js',
  'employer.js',
  'employer-admin.js',
  'jobicy-review.js',
  'job-submissions.js',
  'manifest.json',
  'icon-192.png',
  'icon-512.png'
];

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(ASSETS))
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key => key !== CACHE)
          .map(key => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request)
      .then(response => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});

self.addEventListener('push', event => {
  let message = {};
  try { message = event.data?.json() || {}; } catch { /* Use the generic alert below. */ }
  event.waitUntil(self.registration.showNotification('New remote jobs on JobTruth', {
    body: typeof message.body === 'string' ? message.body : 'See the latest listings on JobTruth.',
    icon: '/icon-192.png',
    tag: 'jobtruth-new-jobs'
  }));
});

self.addEventListener('notificationclick', event => {
  if (event.notification.tag !== 'jobtruth-new-jobs') return;
  event.notification.close();
  const url = new URL('/?alert=push#jobs', self.location.origin).href;
  event.waitUntil(self.clients.openWindow(url));
});
