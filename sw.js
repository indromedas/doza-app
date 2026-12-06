/* Офлайн-кэш калькулятора дозировок.
   При каждом обновлении калькулятора увеличивайте VERSION — старый кэш удалится. */
const VERSION = 'doza-v37';
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'logo-mark.png',
  'fonts/fonts.css', 'fonts/GolosText-cyrillic-0.woff2', 'fonts/GolosText-latin-1.woff2',
  'fonts/JetBrainsMono-cyrillic-2.woff2', 'fonts/JetBrainsMono-latin-3.woff2'];
const EXT = /^https:\/\/telegram\.org\//;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function withTimeout(p, ms) {
  return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout')), ms); p.then(v => { clearTimeout(t); res(v); }, err => { clearTimeout(t); rej(err); }); });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Страница: сначала сеть (чтобы приходили обновления), без сети — сохранённая копия.
  // Уникальный адрес и no-store: страница не берётся ни из кэша браузера, ни из кэша CDN GitHub Pages (он держит копию до 10 минут).
  // Адрес документа при этом не меняется — параметры ссылки на расчёт (?s=…) страница читает как прежде.
  // Справочник «ЭКГ на смене» (ecg.html) открывается в рамке — это тоже навигация; его копия хранится под своим именем.
  // Копия сохраняется только для самого калькулятора и справочника и только при успешном ответе:
  // ошибка сайта или посторонняя страница не должны заменить офлайн-копию калькулятора.
  if (req.mode === 'navigate' && url.origin === location.origin) {
    const scope = new URL(self.registration.scope).pathname, rel = url.pathname.startsWith(scope) ? url.pathname.slice(scope.length) : null;
    const key = rel === 'ecg.html' ? 'ecg.html' : (rel === '' || rel === 'index.html') ? 'index.html' : null;
    if (!key) return;
    e.respondWith(
      withTimeout(fetch(url.origin + url.pathname + '?fresh=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' }), 4000)
        .then(r => { if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(key, copy)); } return r; })
        .catch(() => caches.match(key).then(r => r || (key === 'index.html' ? caches.match('./') : r)))
    );
    return;
  }

  // Файлы приложения: из кэша, иначе из сети
  if (url.origin === location.origin) {
    e.respondWith(caches.match(req).then(r => r || fetch(req).then(n => { if (n.ok && !url.search) { const copy = n.clone(); caches.open(VERSION).then(c => c.put(req, copy)); } return n; })));
    return;
  }

  // Шрифты и скрипт Telegram: отдать из кэша и обновить в фоне
  if (EXT.test(req.url)) {
    e.respondWith(caches.open(VERSION).then(c => c.match(req).then(hit => {
      const net = fetch(req).then(n => { if (n.ok) c.put(req, n.clone()); return n; }).catch(() => hit);
      return hit || net;
    })));
  }
});
