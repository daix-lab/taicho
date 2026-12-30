// 画面のファイルだけをスマホに保存して、すばやく開けるようにする。
// 記録のデータ（スプシとのやり取り）は保存しない。
const CACHE = 'taicho-v278';   // 画面を新しくしたら数字を上げる
const FILES = ['./', './index.html', './board.js', './labform.js', './manifest.webmanifest', './icon-192.png', './icon-512.png', './cat/ok.png', './cat/high.png', './cat/warn.png', './cat/l1.png', './cat/l2.png', './cat/l3.png', './cat/l4.png', './cat/l5.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== 'taicho-share').map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;            // スプシ側への通信はそのまま
  // ほかのアプリの「共有」から画像が届いたとき：一時保存して画面を開く
  if (e.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      const form = await e.request.formData();
      const file = form.get('image');
      if (file) { const c = await caches.open('taicho-share'); await c.put('shared-image', new Response(file)); }
      return Response.redirect('./?shared=1', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET') return;
  // まずネットから新しい画面を取り、だめなときだけ保存した画面を使う
  // 置き場所の不調（404・500 など）の返事は保存しない。前に保存した画面があれば、そちらを出す（v275）
  e.respondWith(fetch(e.request).then(r => {
    if (r.status !== 200) return caches.match(e.request).then(c => c || r);
    const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request).then(r => r || (e.request.mode === 'navigate' ? caches.match('./index.html') : Response.error()))));
});
