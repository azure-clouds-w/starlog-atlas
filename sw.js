/* StarLog 星图志 · Service Worker
 * 更新内容后请把 VERSION 改一个值，旧缓存会在下次启动时清掉
 *
 * 两层预缓存：
 *   1) SHELL 外壳（页面 / 样式 / 脚本 / 图标）—— 安装时缓存，让 App 立刻可用、可安装
 *   2) CHARTS 43 张星图的预览图与完整大图（约 0.5MB）—— 激活后在后台慢慢补齐，
 *      慢网络下也不会把安装卡住；期间浏览到的星图会先按需缓存
 */
const VERSION = 'starlog-v28';
const CACHE = VERSION;

const SHELL = [
  './', './index.html', './landscape.html', './starcharts.html', './style.css', './app.js',
  './charts-data.js', './charts-sky.js', './planets-data.js', './planets.js',
  './manifest.json', './icons/icon-192.png', './icons/icon-512.png',
  './icons/icon-maskable-512.png', './icons/apple-touch-icon.png'
];

const CHARTS = [
  './charts/azure-dragon/full/01-jiao-mansion.png',
  './charts/azure-dragon/full/02-kang-mansion.png',
  './charts/azure-dragon/full/03-di-mansion.png',
  './charts/azure-dragon/full/04-fang-mansion.png',
  './charts/azure-dragon/full/05-xin-mansion.png',
  './charts/azure-dragon/full/06-wei-mansion.png',
  './charts/azure-dragon/full/07-ji-mansion.png',
  './charts/azure-dragon/preview/01-jiao-mansion.png',
  './charts/azure-dragon/preview/02-kang-mansion.png',
  './charts/azure-dragon/preview/03-di-mansion.png',
  './charts/azure-dragon/preview/04-fang-mansion.png',
  './charts/azure-dragon/preview/05-xin-mansion.png',
  './charts/azure-dragon/preview/06-wei-mansion.png',
  './charts/azure-dragon/preview/07-ji-mansion.png',
  './charts/black-tortoise/full/01-dou-mansion.png',
  './charts/black-tortoise/full/02-niu-mansion.png',
  './charts/black-tortoise/full/03-nv-mansion.png',
  './charts/black-tortoise/full/04-xu-mansion.png',
  './charts/black-tortoise/full/05-rooftop-mansion.png',
  './charts/black-tortoise/full/06-encampment-mansion.png',
  './charts/black-tortoise/full/07-wall-mansion.png',
  './charts/black-tortoise/preview/01-dou-mansion.png',
  './charts/black-tortoise/preview/02-niu-mansion.png',
  './charts/black-tortoise/preview/03-nv-mansion.png',
  './charts/black-tortoise/preview/04-xu-mansion.png',
  './charts/black-tortoise/preview/05-rooftop-mansion.png',
  './charts/black-tortoise/preview/06-encampment-mansion.png',
  './charts/black-tortoise/preview/07-wall-mansion.png',
  './charts/three-enclosures/full/01-ziwei-enclosure.png',
  './charts/three-enclosures/full/02-taiwei-enclosure.png',
  './charts/three-enclosures/full/03-tianshi-enclosure.png',
  './charts/three-enclosures/preview/01-ziwei-enclosure.png',
  './charts/three-enclosures/preview/02-taiwei-enclosure.png',
  './charts/three-enclosures/preview/03-tianshi-enclosure.png',
  './charts/vermilion-bird/full/01-jing-mansion.png',
  './charts/vermilion-bird/full/02-gui-mansion.png',
  './charts/vermilion-bird/full/03-liu-mansion.png',
  './charts/vermilion-bird/full/04-xing-mansion.png',
  './charts/vermilion-bird/full/05-zhang-mansion.png',
  './charts/vermilion-bird/full/06-yi-mansion.png',
  './charts/vermilion-bird/full/07-zhen-mansion.png',
  './charts/vermilion-bird/preview/01-jing-mansion.png',
  './charts/vermilion-bird/preview/02-gui-mansion.png',
  './charts/vermilion-bird/preview/03-liu-mansion.png',
  './charts/vermilion-bird/preview/04-xing-mansion.png',
  './charts/vermilion-bird/preview/05-zhang-mansion.png',
  './charts/vermilion-bird/preview/06-yi-mansion.png',
  './charts/vermilion-bird/preview/07-zhen-mansion.png',
  './charts/western/full/01-ursa-major.png', './charts/western/full/02-ursa-minor.png',
  './charts/western/full/03-orion.png', './charts/western/full/04-scorpius.png',
  './charts/western/full/05-aquila.png', './charts/western/full/06-lyra.png',
  './charts/western/full/07-andromeda.png', './charts/western/full/08-perseus.png',
  './charts/western/full/09-leo.png', './charts/western/full/10-gemini.png',
  './charts/western/full/11-taurus.png', './charts/western/full/12-sagittarius.png',
  './charts/western/preview/01-ursa-major.png', './charts/western/preview/02-ursa-minor.png',
  './charts/western/preview/03-orion.png', './charts/western/preview/04-scorpius.png',
  './charts/western/preview/05-aquila.png', './charts/western/preview/06-lyra.png',
  './charts/western/preview/07-andromeda.png', './charts/western/preview/08-perseus.png',
  './charts/western/preview/09-leo.png', './charts/western/preview/10-gemini.png',
  './charts/western/preview/11-taurus.png', './charts/western/preview/12-sagittarius.png',
  './charts/white-tiger/full/01-kui-mansion.png',
  './charts/white-tiger/full/02-lou-mansion.png',
  './charts/white-tiger/full/03-wei-mansion.png',
  './charts/white-tiger/full/04-mao-mansion.png',
  './charts/white-tiger/full/05-bi-mansion.png', './charts/white-tiger/full/06-zi-mansion.png',
  './charts/white-tiger/full/07-shen-mansion.png',
  './charts/white-tiger/preview/01-kui-mansion.png',
  './charts/white-tiger/preview/02-lou-mansion.png',
  './charts/white-tiger/preview/03-wei-mansion.png',
  './charts/white-tiger/preview/04-mao-mansion.png',
  './charts/white-tiger/preview/05-bi-mansion.png',
  './charts/white-tiger/preview/06-zi-mansion.png',
  './charts/white-tiger/preview/07-shen-mansion.png'
];

// 逐条缓存：限制并发，单个文件超时或失败只跳过它，不影响整次安装
async function precache(cache, list, concurrency, timeoutMs) {
  const queue = list.slice();
  const worker = async () => {
    while (queue.length) {
      const url = queue.shift();
      try {
        const res = await fetch(new Request(url, { cache: 'reload', signal: AbortSignal.timeout(timeoutMs) }));
        if (res && (res.ok || res.type === 'opaque')) await cache.put(url, res);
      } catch (e) { /* 离线、超时或文件缺失时跳过 */ }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await precache(cache, SHELL, 4, 20000);
    await self.skipWaiting();
  })());
});

// 后台补齐星图，已缓存过的会跳过
async function fillCharts() {
  const cache = await caches.open(CACHE);
  const missing = [];
  for (const url of CHARTS) {
    if (!(await cache.match(url, { ignoreSearch: true }))) missing.push(url);
  }
  if (missing.length) await precache(cache, missing, 3, 15000);
}

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
    await fillCharts();
  })());
});

function stripSearch(url) {
  const u = new URL(url);
  u.search = '';
  return u.href;
}

// 页面导航：先走网络，断网时回退到缓存的页面
async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request);
    if (res && res.ok) cache.put(stripSearch(request.url), res.clone());
    return res;
  } catch (e) {
    const cached = (await cache.match(request, { ignoreSearch: true })) ||
      (await cache.match('./index.html', { ignoreSearch: true }));
    if (cached) return cached;
    throw e;
  }
}

// 静态资源：先用缓存，同时后台更新（stale-while-revalidate）
async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  const network = fetch(request).then((res) => {
    if (res && res.ok) cache.put(stripSearch(request.url), res.clone());
    return res;
  }).catch(() => null);
  return cached || (await network) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
    return;
  }
  // 样式 / 脚本走网络优先：改版后立刻生效，断网时回退缓存
  if (/\.(css|js)$/i.test(url.pathname)) {
    event.respondWith(networkFirst(request));
    return;
  }
  event.respondWith(staleWhileRevalidate(request));
});
