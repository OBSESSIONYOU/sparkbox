const loaders = {
  reading: () => import("../features/reading.js"),
  "quick-launcher": () => import("../features/quick-launcher.js"),
  toolbox: () => import("../toolbox/index.js"),
  radar: () => import("../features/radar.js"),
  "import-export": () => import("../features/import-export.js"),
  "backup-crypto": () => import("../features/backup-crypto.js"),
  "image-import": () => import("../features/image-import.js"),
  duplicates: () => import("../features/duplicates.js"),
  "link-check": () => import("../features/link-check.js"),
  qr: () => import("../toolbox/qr.js")
};

const cache = new Map();

export function loadFeature(name) {
  if (!loaders[name]) {
    return Promise.reject(new Error("Unknown SparkBox feature: " + name));
  }
  if (!cache.has(name)) {
    const promise = loaders[name]().catch((error) => {
      cache.delete(name);
      throw error;
    });
    cache.set(name, promise);
  }
  return cache.get(name);
}
