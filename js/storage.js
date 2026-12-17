// Sinapse v1.0 — Persistência local offline em IndexedDB (suporta centenas de folhas S Pen)

(function () {
  const DB_NAME = "sinapse_mba_db";
  const DB_VERSION = 1;
  const STORE_META = "meta";
  const STORE_PAGES = "pages";

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(STORE_PAGES)) {
          db.createObjectStore(STORE_PAGES, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function getMeta(key, fallback) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_META, "readonly");
      const req = tx.objectStore(STORE_META).get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : fallback);
      req.onerror = () => reject(req.error);
    });
  }

  async function setMeta(key, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_META, "readwrite");
      tx.objectStore(STORE_META).put({ key, value, updatedAt: new Date().toISOString() });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getPage(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PAGES, "readonly");
      const req = tx.objectStore(STORE_PAGES).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function savePage(pageObj) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PAGES, "readwrite");
      tx.objectStore(STORE_PAGES).put({
        ...pageObj,
        updatedAt: new Date().toISOString()
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function listAllPages() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PAGES, "readonly");
      const req = tx.objectStore(STORE_PAGES).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function exportAll() {
    const db = await openDB();
    const readStore = (name) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(name, "readonly");
        const req = tx.objectStore(name).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    const [meta, pages] = await Promise.all([readStore(STORE_META), readStore(STORE_PAGES)]);
    return {
      app: "Sinapse",
      version: "1.0",
      exportedAt: new Date().toISOString(),
      meta,
      pages
    };
  }

  async function importAll(payload) {
    if (!payload || !Array.isArray(payload.meta) || !Array.isArray(payload.pages)) {
      throw new Error("Arquivo de backup inválido.");
    }
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_META, STORE_PAGES], "readwrite");
      const metaStore = tx.objectStore(STORE_META);
      const pageStore = tx.objectStore(STORE_PAGES);
      metaStore.clear();
      pageStore.clear();
      payload.meta.forEach((item) => metaStore.put(item));
      payload.pages.forEach((item) => pageStore.put(item));
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  window.SinapseStorage = {
    getMeta,
    setMeta,
    getPage,
    savePage,
    listAllPages,
    exportAll,
    importAll
  };
})();
