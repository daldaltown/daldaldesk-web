// Reviews and feedback: sent to the Google Apps Script in packaging/feedback/Code.gs,
// which keeps them in a Google Sheet. Reviews show here once marked Y there.
(() => {
  // The web app URL of the deployed script (…/exec). Empty: the forms point to email.
  // Closed until the revised privacy policy (overseas transfer, safety measures, disposal,
  // privacy officer) and the consent boxes are in place. Set OPEN to true with that policy,
  // on its effective date; never on a timer.
  const URL = "https://script.google.com/macros/s/AKfycbxZp7VfTIyuDh8nwHiDCQx9THEJzpKFPZottLU9faHHyMmCCu1CJZjupFAfJK2JYro/exec";
  const OPEN = false;
  const ENDPOINT = OPEN ? URL : "";

  const lang = document.documentElement.lang || "ko";
  const msg = (root, name, vars = {}) => {
    const el = (root.closest(".wrap, main") || document).querySelector(`.fb-text [data-msg="${name}"]`)
      || document.querySelector(`.fb-text [data-msg="${name}"]`);
    let t = el ? el.textContent.trim() : "";
    for (const [k, v] of Object.entries(vars)) t = t.replaceAll(`{${k}}`, v);
    return t;
  };

  // ---- Showing published reviews (text only: nothing from the sheet becomes HTML) ----
  const stars = (n) => "★".repeat(n) + "☆".repeat(5 - n);
  const dateText = (iso) => {
    const d = new Date(iso + "T00:00:00");
    if (Number.isNaN(d.getTime())) return "";
    try {
      return new Intl.DateTimeFormat(lang, { dateStyle: "medium" }).format(d);
    } catch {
      return iso;
    }
  };

  function render(box, data) {
    const limit = Number(box.dataset.limit) || 50;
    const empty = box.querySelector(".reviews-empty");
    box.querySelectorAll(".review-summary, .review-list").forEach((n) => n.remove());
    if (!data.count) {
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    const summary = document.createElement("div");
    summary.className = "review-summary";
    const label = msg(box, "summary", { n: data.count, avg: data.average.toFixed(1) });
    const id = `rs-${Math.random().toString(36).slice(2)}`;
    const meter = document.createElement("meter");
    meter.className = "rating";
    meter.min = 0;
    meter.max = 5;
    meter.value = data.average;
    meter.style.setProperty("--control-value", data.average);
    meter.setAttribute("aria-labelledby", id);
    meter.setAttribute("aria-valuetext", `${data.average.toFixed(1)} / 5`);
    meter.textContent = `${data.average.toFixed(1)} / 5`;
    const text = document.createElement("span");
    text.id = id;
    text.textContent = label;
    summary.append(meter, text);

    const list = document.createElement("ul");
    list.className = "review-list";
    for (const r of data.reviews.slice(0, limit)) {
      const li = document.createElement("li");
      const head = document.createElement("p");
      head.className = "review-head";
      const s = document.createElement("span");
      s.className = "review-stars";
      s.setAttribute("role", "img");
      s.setAttribute("aria-label", `${r.rating} / 5`);
      s.textContent = stars(r.rating);
      const who = document.createElement("b");
      who.textContent = r.name || msg(box, "anon");
      const when = document.createElement("time");
      when.dateTime = r.date;
      when.textContent = dateText(r.date);
      head.append(s, who, when);
      const body = document.createElement("p");
      body.className = "review-body";
      body.textContent = r.text;
      li.append(head, body);
      if (r.reply) {
        const reply = document.createElement("p");
        reply.className = "review-reply";
        const b = document.createElement("b");
        b.textContent = msg(box, "reply");
        reply.append(b, document.createTextNode(" " + r.reply));
        li.append(reply);
      }
      list.append(li);
    }
    summary.hidden = false;
    box.prepend(summary);
    box.append(list);
  }

  function loadReviews() {
    const boxes = document.querySelectorAll("[data-reviews]");
    if (!boxes.length || !ENDPOINT) return;
    fetch(ENDPOINT, { method: "GET" })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((data) => {
        if (!data || typeof data.count !== "number" || !Array.isArray(data.reviews)) throw 0;
        for (const box of boxes) render(box, data);
        // The home page shows its section only when there is something to show.
        const home = document.querySelector("[data-reviews-home]");
        if (home && data.count) home.hidden = false;
      })
      .catch(() => {
        for (const box of boxes) {
          if (box.closest("[data-reviews-home]")) continue;
          const p = box.querySelector(".reviews-empty");
          if (p) {
            p.textContent = msg(box, "load-failed");
            p.hidden = false;
          }
        }
      });
  }

  // ---- The star rating (a range input, as the web guidance says) ----
  function setupRating(range) {
    const sync = () => {
      range.style.setProperty("--control-value", range.value);
      const n = Number(range.value);
      range.setAttribute("aria-valuetext", n ? msg(range, "rate", { n }) : msg(range, "rate-none"));
      range.setCustomValidity(n >= 1 ? "" : msg(range, "rate-none"));
    };
    sync();
    range.addEventListener("input", sync);
    const clear = () => range.style.removeProperty("--pointer-x");
    range.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch" || range.disabled) return;
      const { left, right, width } = range.getBoundingClientRect();
      const x = getComputedStyle(range).direction === "rtl" ? right - e.clientX : e.clientX - left;
      range.style.setProperty("--pointer-x", Math.min(1, Math.max(0, x / width)));
    });
    for (const t of ["pointerleave", "pointercancel", "blur", "input"]) range.addEventListener(t, clear);
    return sync;
  }

  // ---- Errors only after the person is done with a field; aria-invalid follows ----
  const linkError = (el, shown) => {
    const errorId = el.dataset.error;
    if (!errorId) return;
    const ids = (el.getAttribute("aria-describedby") || "").split(/\s+/).filter((i) => i && i !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute("aria-describedby", ids.join(" "));
    else el.removeAttribute("aria-describedby");
  };
  const syncAria = (el) => {
    if (!el.matches?.("input, textarea")) return;
    const bad = el.matches(":user-invalid");
    el.setAttribute("aria-invalid", bad ? "true" : "false");
    linkError(el, bad);
  };

  function setupForm(form) {
    const status = form.querySelector(".fb-status");
    const button = form.querySelector('button[type="submit"]');
    const range = form.querySelector("input.rating");
    const syncRating = range ? setupRating(range) : null;
    form.querySelectorAll("input, textarea").forEach((el) => el.setAttribute("aria-invalid", "false"));
    form.addEventListener("blur", (e) => syncAria(e.target), true);
    form.addEventListener("change", (e) => syncAria(e.target), true);
    form.addEventListener("input", (e) => {
      if (e.target.getAttribute("aria-invalid") === "true") syncAria(e.target);
    });
    form.addEventListener("invalid", (e) => syncAria(e.target), true);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const data = new URLSearchParams(new FormData(form));
      data.set("kind", form.dataset.kind);
      data.set("lang", lang);
      button.disabled = true;
      status.textContent = msg(form, "sending");
      status.dataset.state = "";
      try {
        const r = await fetch(ENDPOINT, { method: "POST", body: data });
        const j = r.ok ? await r.json() : null;
        if (!j || !j.ok) throw 0;
        form.reset();
        if (syncRating) syncRating();
        form.querySelectorAll("input, textarea").forEach((el) => {
          el.setAttribute("aria-invalid", "false");
          linkError(el, false);
        });
        status.textContent = msg(form, form.dataset.kind === "review" ? "sent-review" : "sent-feedback");
        status.dataset.state = "ok";
      } catch {
        status.textContent = msg(form, "failed");
        status.dataset.state = "error";
      } finally {
        button.disabled = false;
      }
    });
  }

  const forms = document.querySelectorAll("form.fb-form");
  if (!ENDPOINT) {
    // Not set up yet: say where to write instead of offering forms that cannot send.
    document.querySelectorAll("[data-closed]").forEach((n) => (n.hidden = false));
    forms.forEach((f) => (f.hidden = true));
    document.querySelectorAll("#write-review, #send-feedback, #reviews, [data-reviews]").forEach((n) => (n.hidden = true));
    return;
  }
  forms.forEach(setupForm);
  loadReviews();
})();
