/**
 * GeFlow AI — Offline-First POS App-Shell Service Worker
 *
 * Strategy: STRICT Network-First for same-origin UI shell & static assets only.
 * - NEVER intercepts `/api/*`, `/uploads/*`, `/__vite_ping`, `/@vite_ping`, or cross-origin requests.
 * - NEVER caches opaque or redirected responses (prevents redirect loops).
 * - Only falls back to cached POS app-shell/assets when the network is genuinely unreachable
 *   so refreshing or restarting offline on `/dashboard/pos` still boots the React terminal.
 */

const CACHE_NAME = "geflow-pos-shell-v2";
const PRECACHE_URLS = ["/", "/dashboard", "/dashboard/pos", "/login", "/favicon.png", "/logo.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map((u) =>
            fetch(u, { cache: "no-store" })
              .then((res) => {
                if (res && res.ok && !res.redirected && res.type === "basic") {
                  return cache.put(u, res.clone());
                }
                return undefined;
              })
              .catch(() => undefined)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (!req || req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/uploads/") ||
    url.pathname === "/__vite_ping" ||
    url.pathname === "/@vite_ping" ||
    url.pathname.includes("/@vite/") ||
    url.pathname.includes("/@react-refresh")
  ) {
    return;
  }

  const isNavigation = req.mode === "navigate";
  const isStaticAsset =
    /\.(js|css|woff2?|png|jpg|jpeg|svg|ico|webp)$/i.test(url.pathname) ||
    url.pathname.startsWith("/assets/");

  if (!isNavigation && !isStaticAsset) return;

  event.respondWith(
    fetch(req)
      .then((networkRes) => {
        if (networkRes && networkRes.ok && !networkRes.redirected && networkRes.type === "basic") {
          const copy = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return networkRes;
      })
      .catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        const directMatch = (await cache.match(req)) || (await cache.match(url.pathname));
        if (directMatch) return directMatch;

        if (isNavigation) {
          const shell =
            (await cache.match("/dashboard/pos")) ||
            (await cache.match("/dashboard")) ||
            (await cache.match("/"));
          if (shell) return shell;
        }

        return new Response("Offline", { status: 503, statusText: "Offline" });
      })
  );
});
