(function () {
  "use strict";
  if (window.__boltInvoiceExporter) return;
  window.__boltInvoiceExporter = true;

  const DEFAULT_LABEL = "⬇ Export all invoices";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---- UI -------------------------------------------------------------
  const btn = document.createElement("button");
  btn.textContent = DEFAULT_LABEL;
  Object.assign(btn.style, {
    position: "fixed",
    left: "16px",
    bottom: "16px",
    zIndex: "2147483647",
    padding: "12px 18px",
    borderRadius: "12px",
    border: "none",
    background: "#34D186",
    color: "#0B2B1B",
    font: "600 14px/1.2 Inter, system-ui, sans-serif",
    boxShadow: "0 4px 12px rgba(0,0,0,.2)",
    cursor: "pointer"
  });
  const mount = () => {
    if (!document.body.contains(btn)) document.body.appendChild(btn);
  };
  mount();
  // Re-mount if the SPA wipes the DOM on navigation.
  new MutationObserver(mount).observe(document.documentElement, {
    childList: true,
    subtree: true
  });

  const setStatus = (t) => (btn.textContent = t);

  // ---- Helpers --------------------------------------------------------
  function sanitize(s) {
    return (s || "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  }

  function isoDate(s) {
    // "Sep 18, 2025" -> "2025-09-18" (noon avoids any TZ day-shift)
    const d = new Date((s || "") + " 12:00:00");
    if (isNaN(d)) return sanitize(s);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  // Load every row: the list lazy-loads as you scroll.
  async function loadAllRows() {
    let last = -1;
    for (let i = 0; i < 200; i++) {
      const anchors = document.querySelectorAll('a[href*="/invoice/pdf"]');
      const count = anchors.length;
      if (count === last) break; // nothing new loaded
      last = count;
      const lastAnchor = anchors[anchors.length - 1];
      if (lastAnchor) lastAnchor.scrollIntoView({ block: "end" });
      window.scrollTo(0, document.documentElement.scrollHeight);
      setStatus(`Loading rides… ${count}`);
      await sleep(1100);
    }
  }

  function collectItems() {
    const out = [];
    const seen = new Set();
    document.querySelectorAll('a[href*="/invoice/pdf"]').forEach((a) => {
      const url = a.href;
      if (seen.has(url)) return;
      seen.add(url);

      let id = "invoice";
      try {
        id = new URL(url).searchParams.get("i") || id;
      } catch (e) {}

      const row = a.closest(".grid-cols-11");
      let date = "";
      let time = "";
      if (row) {
        const t = row.querySelector(".text-base");
        const d = row.querySelector(".text-secondary.text-sm");
        if (t) time = t.textContent.trim().replace(/[:\s]/g, "");
        if (d) date = isoDate(d.textContent.trim());
      }

      const parts = [date, time, id].filter(Boolean).map(sanitize);
      out.push({ url, filename: parts.join("_") + ".pdf" });
    });
    return out;
  }

  // ---- Action ---------------------------------------------------------
  btn.addEventListener("click", async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    btn.style.opacity = "0.8";
    const reset = () => {
      btn.disabled = false;
      btn.style.opacity = "1";
    };
    try {
      await loadAllRows();
      window.scrollTo(0, 0);
      const items = collectItems();
      if (!items.length) {
        setStatus("No invoices found");
        setTimeout(() => setStatus(DEFAULT_LABEL), 4000);
        reset();
        return;
      }
      setStatus(`Found ${items.length} — starting…`);

      const q = new URLSearchParams(location.search);
      const companyEl =
        document.querySelector("button.font-semibold span.grow") ||
        document.querySelector("button.font-semibold[title]");
      const meta = {
        company: companyEl
          ? (companyEl.textContent || companyEl.getAttribute("title") || "").trim()
          : "",
        start: q.get("startDate") || "",
        end: q.get("endDate") || ""
      };

      const port = browser.runtime.connect({ name: "export" });
      port.onMessage.addListener((msg) => {
        if (msg.type === "progress") {
          const f = msg.failed ? ` · ${msg.failed} failed` : "";
          setStatus(`Downloading ${msg.done}/${msg.total}${f}…`);
        } else if (msg.type === "zipping") {
          setStatus("Building ZIP…");
        } else if (msg.type === "done") {
          const failNote = msg.failed ? ` (${msg.failed} failed)` : "";
          setStatus(`✓ Exported ${msg.count}${failNote}`);
          reset();
          setTimeout(() => setStatus(DEFAULT_LABEL), 6000);
        } else if (msg.type === "error") {
          setStatus("Error: " + msg.message);
          reset();
          setTimeout(() => setStatus(DEFAULT_LABEL), 8000);
        }
      });
      port.onDisconnect.addListener(() => reset());
      port.postMessage({ type: "start", items, meta });
    } catch (e) {
      setStatus("Error: " + (e && e.message ? e.message : e));
      reset();
      setTimeout(() => setStatus(DEFAULT_LABEL), 8000);
    }
  });
})();
