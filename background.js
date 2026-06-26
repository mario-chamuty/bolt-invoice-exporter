"use strict";

// ---- Minimal ZIP writer (store / no compression) --------------------
// PDFs are already compressed, so "store" keeps the code tiny and fast.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeZip(files) {
  const enc = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    const crc = crc32(f.data);
    const size = f.data.length;

    const lh = new Uint8Array(30 + nameBytes.length);
    const ldv = new DataView(lh.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true);
    ldv.setUint16(6, 0, true);
    ldv.setUint16(8, 0, true); // method: store
    ldv.setUint16(10, 0, true);
    ldv.setUint16(12, 0, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, size, true);
    ldv.setUint32(22, size, true);
    ldv.setUint16(26, nameBytes.length, true);
    ldv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);
    localParts.push(lh, f.data);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(ch.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint16(12, 0, true);
    cdv.setUint16(14, 0, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, size, true);
    cdv.setUint32(24, size, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, 0, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint16(34, 0, true);
    cdv.setUint16(36, 0, true);
    cdv.setUint32(38, 0, true);
    cdv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);
    centralParts.push(ch);

    offset += lh.length + size;
  }

  let centralSize = 0;
  for (const c of centralParts) centralSize += c.length;

  const end = new Uint8Array(22);
  const edv = new DataView(end.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(8, files.length, true);
  edv.setUint16(10, files.length, true);
  edv.setUint32(12, centralSize, true);
  edv.setUint32(16, offset, true);

  return new Blob([...localParts, ...centralParts, end], {
    type: "application/zip"
  });
}

function dedupeNames(files) {
  const used = new Map();
  for (const f of files) {
    let name = f.name;
    if (used.has(name)) {
      const n = used.get(name) + 1;
      used.set(name, n);
      name = name.replace(/\.pdf$/i, "") + "_" + n + ".pdf";
    }
    used.set(name, used.get(name) || 1);
    f.name = name;
  }
}

// ---- Output filename ------------------------------------------------
function zipName(meta) {
  meta = meta || {};
  const clean = (s) =>
    (s || "")
      .replace(/[^A-Za-z0-9.-]+/g, "_")
      .replace(/^[._-]+|[._-]+$/g, "");
  const company = clean(meta.company);
  const start = clean(meta.start);
  const end = clean(meta.end);

  let base = "bolt-invoices";
  if (start && end) base = `${start}_-_${end}_` + base;
  else if (start) base = `${start}_` + base;
  if (company) base = `${company}_` + base;
  return base + ".zip";
}

// ---- Fetch with timeout + retry -------------------------------------
async function fetchPdf(url, { timeout = 15000, retries = 2 } = {}) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const r = await fetch(url, {
        credentials: "include",
        signal: ctrl.signal,
        cache: "no-store"
      });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const data = new Uint8Array(await r.arrayBuffer());
      clearTimeout(timer);
      return data;
    } catch (e) {
      clearTimeout(timer);
      if (attempt === retries) throw e;
      await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
    }
  }
}

// ---- Orchestration --------------------------------------------------
browser.runtime.onConnect.addListener((port) => {
  if (port.name !== "export") return;

  const tell = (m) => {
    try {
      port.postMessage(m);
    } catch (e) {}
  };

  port.onMessage.addListener(async (msg) => {
    if (msg.type !== "start") return;
    const items = msg.items || [];
    const filename = zipName(msg.meta);
    const files = [];
    let done = 0;
    let failed = 0;

    // Download in parallel with a bounded worker pool. Results are kept in
    // original order; failures leave a hole that's filtered out afterwards.
    const CONCURRENCY = 6;
    const results = new Array(items.length);
    let next = 0;

    async function worker() {
      while (true) {
        const i = next++;
        if (i >= items.length) return;
        const it = items[i];
        try {
          results[i] = { name: it.filename, data: await fetchPdf(it.url) };
        } catch (e) {
          failed++;
          console.warn("Invoice fetch failed:", it.url, e);
        }
        done++;
        // Best-effort — never let a dead port abort the export.
        tell({ type: "progress", done, total: items.length, failed });
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker)
    );

    for (const r of results) if (r) files.push(r);

    if (!files.length) {
      tell({ type: "error", message: "All downloads failed" });
      return;
    }

    tell({ type: "zipping" });
    dedupeNames(files);

    let url;
    try {
      const blob = makeZip(files);
      url = URL.createObjectURL(blob);
      await browser.downloads.download({
        url,
        filename,
        saveAs: true
      });
    } catch (e) {
      tell({ type: "error", message: e.message || String(e) });
      return;
    } finally {
      if (url) setTimeout(() => URL.revokeObjectURL(url), 120000);
    }

    tell({ type: "done", count: files.length, failed });
  });
});
