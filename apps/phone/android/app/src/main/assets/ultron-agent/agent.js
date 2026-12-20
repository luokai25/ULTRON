/*
 * Ultron page agent (content script, built into the app).
 *
 * Answers a FIXED list of commands from the app: snapshot, click, type, select, scroll, wait, read, find, box, where. Nothing here is reachable
 * from the page: it is an isolated content script, it registers no page-visible functions, and it only answers the app over the
 * native channel it opened itself. It never reads cookies, storage or the network, and it never reports the value of a password,
 * code or card field. Whether an action is allowed is decided by the app (the safety policy), not here, except that protected
 * fields are always refused.
 */
(function (root) {
  "use strict";

  var LIMITS = { maxElements: 200, maxName: 80, maxText: 6000, maxRead: 6000, maxPage: 80000, maxType: 2000, maxWaitMs: 10000, maxFind: 200, maxOptions: 15, maxImages: 12, minImage: 100, minCapture: 80 };
  var BLOCK = { P: 1, DIV: 1, SECTION: 1, ARTICLE: 1, MAIN: 1, HEADER: 1, FOOTER: 1, NAV: 1, ASIDE: 1, UL: 1, OL: 1, LI: 1, TABLE: 1, TR: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, BLOCKQUOTE: 1, PRE: 1, FORM: 1, FIELDSET: 1, DL: 1, DT: 1, DD: 1, BR: 1, HR: 1, FIGURE: 1, FIGCAPTION: 1, DETAILS: 1, SUMMARY: 1, CAPTION: 1, THEAD: 1, TBODY: 1, TFOOT: 1 };
  var PROTECTED_WORDS = /pass(word|code|phrase)|one[\s_-]?time|\botp\b|2fa|two[\s_-]?factor|verification[\s_-]?code|security[\s_-]?code|card[\s_-]?(number|no)|cvv|cvc|cvn|credit[\s_-]?card|\bpin\b|\bssn\b|social[\s_-]?security/i;
  var INTERACTIVE = 'a[href],button,input,select,textarea,[contenteditable="true"],[contenteditable=""],[role="button"],[role="link"],[role="checkbox"],[role="radio"],[role="switch"],[role="tab"],[role="menuitem"],[role="option"],[role="textbox"],[role="combobox"]';
  var SKIP_TEXT = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, TEXTAREA: 1, INPUT: 1, SELECT: 1, OPTION: 1, SVG: 1, IFRAME: 1 };

  function createAgent(win) {
    var doc = win.document;
    var idOf = new WeakMap();
    var byId = new Map();
    var counter = 0;

    function attr(el, n) { var v = el.getAttribute ? el.getAttribute(n) : null; return v == null ? "" : String(v); }
    function tag(el) { return String(el.tagName || "").toUpperCase(); }
    function clip(s, n) { s = String(s == null ? "" : s).replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n) : s; }

    function styleOf(el) {
      try { if (typeof win.getComputedStyle === "function") { var cs = win.getComputedStyle(el); if (cs && cs.display !== undefined) return cs; } } catch (e) { /* fall through */ }
      return null;
    }
    function inlineHidden(el) {
      var s = attr(el, "style").toLowerCase().replace(/\s+/g, "");
      return s.indexOf("display:none") >= 0 || s.indexOf("visibility:hidden") >= 0;
    }
    function hiddenSelf(el) {
      if (el.hasAttribute && el.hasAttribute("hidden")) return true;
      if (attr(el, "aria-hidden") === "true") return true;
      if (tag(el) === "INPUT" && attr(el, "type").toLowerCase() === "hidden") return true;
      var cs = styleOf(el);
      if (cs) return cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse";
      return inlineHidden(el);
    }
    function isVisible(el) {
      for (var n = el; n && n.nodeType === 1; n = n.parentNode) { if (hiddenSelf(n)) return false; }
      return true;
    }

    function labelText(el) {
      var id = attr(el, "id"), out = "";
      if (id && doc.querySelectorAll) {
        var labels = doc.querySelectorAll("label");
        for (var i = 0; i < labels.length; i++) { if (attr(labels[i], "for") === id) out += " " + (labels[i].textContent || ""); }
      }
      var wrap = el.closest ? el.closest("label") : null;
      if (wrap) out += " " + (wrap.textContent || "");
      return out;
    }

    function isProtected(el) {
      var t = tag(el);
      if (t !== "INPUT" && t !== "TEXTAREA" && attr(el, "contenteditable") === "" && attr(el, "role") !== "textbox") return false;
      if (t !== "INPUT" && t !== "TEXTAREA" && !(el.hasAttribute && el.hasAttribute("contenteditable")) && attr(el, "role") !== "textbox") return false;
      if (attr(el, "type").toLowerCase() === "password") return true;
      var ac = attr(el, "autocomplete").toLowerCase();
      if (/(^|\s)(current-password|new-password|one-time-code)(\s|$)/.test(ac) || /(^|\s)cc-/.test(ac)) return true;
      var cs = styleOf(el);
      if (cs && cs.webkitTextSecurity && cs.webkitTextSecurity !== "none") return true;
      var hints = [attr(el, "name"), attr(el, "id"), attr(el, "placeholder"), attr(el, "aria-label"), attr(el, "title"), labelText(el)].join(" ");
      return PROTECTED_WORDS.test(hints);
    }

    function roleOf(el) {
      var r = attr(el, "role"); if (r) return r;
      var t = tag(el), ty = attr(el, "type").toLowerCase();
      if (t === "A") return "link";
      if (t === "BUTTON") return "button";
      if (t === "SELECT") return "select";
      if (t === "TEXTAREA") return "textbox";
      if (t === "INPUT") {
        if (ty === "checkbox") return "checkbox";
        if (ty === "radio") return "radio";
        if (ty === "submit" || ty === "button" || ty === "reset" || ty === "image") return "button";
        return "textbox";
      }
      return "textbox";
    }

    function nameOf(el) {
      var n = attr(el, "aria-label") || clip(labelText(el), 200) || "";
      if (!n && tag(el) !== "INPUT" && tag(el) !== "TEXTAREA" && tag(el) !== "SELECT") n = clip(el.textContent, 200);
      if (!n) n = attr(el, "placeholder") || attr(el, "title") || attr(el, "alt");
      if (!n && tag(el) === "INPUT") { var ty = attr(el, "type").toLowerCase(); if (ty === "submit" || ty === "button" || ty === "reset") n = attr(el, "value"); }
      if (!n) n = attr(el, "name") || attr(el, "id");
      return clip(n, LIMITS.maxName);
    }

    function rectOf(el) { return typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null; }

    function isDisabled(el) { return !!(el.hasAttribute && (el.hasAttribute("disabled") || attr(el, "aria-disabled") === "true")); }

    function idFor(el) {
      var id = idOf.get(el);
      if (!id) { id = "e" + (++counter); idOf.set(el, id); }
      byId.set(id, el);
      return id;
    }

    /*
     * The visible text of the page with its structure kept: headings as "# ...", list items as "- ...", table cells joined with " | ",
     * and every block on its own line. Scripts, styles, hidden things and the contents of fields are left out.
     */
    function pageText(cap) {
      var buf = "", truncated = false, limit = cap * 2 + 200;
      function nl() { if (buf && buf.charAt(buf.length - 1) !== "\n") buf += "\n"; }
      function walk(node) {
        for (var c = node.firstChild; c; c = c.nextSibling) {
          if (buf.length > limit) { truncated = true; return; }
          if (c.nodeType === 3) {
            var s = String(c.nodeValue || "").replace(/\s+/g, " ");
            if (!s.trim()) { if (buf && !/[\s]$/.test(buf)) buf += " "; continue; }
            if (/^\s/.test(s) && buf && !/[\s]$/.test(buf)) buf += " ";
            buf += s.replace(/^\s+/, "");
          } else if (c.nodeType === 1 && !SKIP_TEXT[tag(c)] && !hiddenSelf(c)) {
            var t = tag(c), level = /^H[1-6]$/.test(t) ? Number(t.charAt(1)) : 0;
            if (BLOCK[t]) nl();
            if (level) { var hashes = ""; for (var i = 0; i < level; i++) hashes += "#"; buf += hashes + " "; }
            else if (t === "LI") buf += "- ";
            else if (t === "TD" || t === "TH") { if (buf && buf.charAt(buf.length - 1) !== "\n") buf = buf.replace(/\s+$/, "") + " | "; }
            walk(c);
            if (BLOCK[t]) nl();
          }
        }
      }
      walk(doc.body || doc.documentElement);
      var lines = buf.split("\n"), out = [];
      for (var j = 0; j < lines.length; j++) { var line = lines[j].replace(/\s+/g, " ").replace(/\s*\|\s*$/, "").trim(); if (line && line !== "#" && line !== "-") out.push(line); }
      var text = out.join("\n");
      if (text.length > cap) { text = text.slice(0, cap); truncated = true; }
      return { text: text, truncated: truncated };
    }

    /** Where a link goes: the site and path only, never the query or fragment. Only ordinary web links. */
    function linkTarget(el) {
      var raw = attr(el, "href");
      if (!raw || raw.charAt(0) === "#") return "";
      try {
        var base = String(win.location && win.location.href || "https://invalid.test/");
        var u = new URL(raw, base);
        if (u.protocol !== "https:" && u.protocol !== "http:") return "";
        return clip(u.host + u.pathname, 90);
      } catch (e) { return ""; }
    }

    function pageUrl() {
      var href = "";
      try { href = String(win.location && win.location.href || ""); } catch (e) { href = ""; }
      return href.split("#")[0].split("?")[0];
    }

    function snapshot() {
      var nodes = doc.querySelectorAll(INTERACTIVE), elements = [], truncated = false;
      byId.forEach(function (el, id) { if (!el.isConnected) byId.delete(id); });
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        if (!isVisible(el)) continue;
        if (elements.length >= LIMITS.maxElements) { truncated = true; break; }
        var state = [];
        var prot = isProtected(el);
        if (prot) state.push("protected");
        if (isDisabled(el)) state.push("disabled");
        if (el.checked === true || attr(el, "aria-checked") === "true") state.push("checked");
        if (el.hasAttribute && el.hasAttribute("required")) state.push("required");
        var item = { id: idFor(el), role: roleOf(el), name: nameOf(el), state: state };
        var box0 = rectOf(el), vh0 = win.innerHeight, vw0 = win.innerWidth;
        if (box0 && typeof vh0 === "number" && typeof vw0 === "number" && vh0 > 0) item.inView = box0.width > 0 && box0.height > 0 && box0.bottom > 0 && box0.top < vh0 && box0.right > 0 && box0.left < vw0;
        if (tag(el) === "A") { var dest = linkTarget(el); if (dest) item.href = dest; }
        if (tag(el) === "INPUT") { var it = attr(el, "type").toLowerCase(); if (it && it !== "text") item.inputType = it; }
        if ((tag(el) === "INPUT" || tag(el) === "TEXTAREA") && attr(el, "placeholder")) item.placeholder = clip(attr(el, "placeholder"), 60);
        if (tag(el) === "SELECT") {
          var opts = el.querySelectorAll("option"), labels = [];
          for (var oi = 0; oi < opts.length && labels.length < LIMITS.maxOptions; oi++) labels.push(clip(opts[oi].textContent, 40));
          item.options = labels;
        }
        if (!prot && (tag(el) === "INPUT" || tag(el) === "TEXTAREA" || tag(el) === "SELECT")) {
          var ty = attr(el, "type").toLowerCase();
          if (ty !== "checkbox" && ty !== "radio" && ty !== "submit" && ty !== "button" && ty !== "reset" && ty !== "image") {
            var v = el.value; if (v != null && String(v) !== "") item.value = clip(v, LIMITS.maxName);
          }
        }
        elements.push(item);
      }
      // Pictures big enough to matter, so a picture can be named by id (to save it).
      var pics = doc.querySelectorAll("img,canvas"), added = 0;
      for (var pi = 0; pi < pics.length && added < LIMITS.maxImages && elements.length < LIMITS.maxElements + LIMITS.maxImages; pi++) {
        var pic = pics[pi], pr = rectOf(pic);
        if (!pr || pr.width < LIMITS.minImage || pr.height < LIMITS.minImage || !isVisible(pic)) continue;
        elements.push({ id: idFor(pic), role: "image", name: clip(attr(pic, "alt") || attr(pic, "aria-label") || attr(pic, "title"), LIMITS.maxName), state: [], size: Math.round(pr.width) + "x" + Math.round(pr.height) });
        added++;
      }
      var pt = pageText(LIMITS.maxText);
      var title = ""; try { title = clip(doc.title, 120); } catch (e) { title = ""; }
      var snapshotResult = { ok: true, source: "page", url: pageUrl(), title: title, elements: elements, text: pt.text, truncated: truncated || pt.truncated };
      var docEl = doc.documentElement, sy = win.scrollY, ih = win.innerHeight, sh = docEl && docEl.scrollHeight;
      if (typeof sy === "number" && typeof ih === "number" && typeof sh === "number") snapshotResult.scroll = { y: Math.round(sy), height: Math.round(sh), view: Math.round(ih) };
      return snapshotResult;
    }

    function target(msg) {
      if (typeof msg.id !== "string" || !msg.id) return { err: "bad_arguments" };
      var el = byId.get(msg.id);
      if (!el || !el.isConnected) { byId.delete(msg.id); return { err: "unknown_id" }; }
      return { el: el };
    }
    function fail(error) { return { ok: false, error: error }; }

    function fire(el, type) { el.dispatchEvent(new win.Event(type, { bubbles: true })); }

    function setValue(el, text) {
      var t = tag(el);
      var proto = t === "TEXTAREA" ? win.HTMLTextAreaElement && win.HTMLTextAreaElement.prototype : win.HTMLInputElement && win.HTMLInputElement.prototype;
      var desc = proto && Object.getOwnPropertyDescriptor(proto, "value");
      if (desc && desc.set) desc.set.call(el, text); else el.value = text;
    }

    function cmdClick(msg) {
      var t = target(msg); if (t.err) return fail(t.err);
      var el = t.el;
      if (!isVisible(el)) return fail("not_visible");
      if (isDisabled(el)) return fail("disabled");
      if (typeof el.scrollIntoView === "function") { try { el.scrollIntoView({ block: "center" }); } catch (e) { /* ignore */ } }
      el.click();
      return { ok: true };
    }

    function cmdType(msg) {
      var t = target(msg); if (t.err) return fail(t.err);
      if (typeof msg.text !== "string") return fail("bad_arguments");
      var el = t.el;
      if (!isVisible(el)) return fail("not_visible");
      if (isProtected(el)) return fail("protected_field");
      if (isDisabled(el)) return fail("disabled");
      var text = msg.text.slice(0, LIMITS.maxType), tg = tag(el);
      if (tg === "INPUT" || tg === "TEXTAREA") {
        var ty = attr(el, "type").toLowerCase();
        if (ty === "checkbox" || ty === "radio" || ty === "submit" || ty === "button" || ty === "reset" || ty === "file" || ty === "image") return fail("not_a_text_field");
        if (typeof el.focus === "function") el.focus();
        setValue(el, text); fire(el, "input"); fire(el, "change");
      } else if (el.isContentEditable === true || attr(el, "contenteditable") !== "" || el.hasAttribute("contenteditable")) {
        if (typeof el.focus === "function") el.focus();
        el.textContent = text; fire(el, "input");
      } else return fail("not_a_text_field");
      if (msg.submit === true) {
        var form = el.closest ? el.closest("form") : null;
        if (form && typeof form.requestSubmit === "function") form.requestSubmit();
        else if (form && typeof form.submit === "function") form.submit();
      }
      return { ok: true };
    }

    function cmdSelect(msg) {
      var t = target(msg); if (t.err) return fail(t.err);
      if (typeof msg.value !== "string") return fail("bad_arguments");
      var el = t.el;
      if (tag(el) !== "SELECT") return fail("not_a_select");
      if (!isVisible(el)) return fail("not_visible");
      if (isDisabled(el)) return fail("disabled");
      var opts = el.querySelectorAll("option"), want = msg.value, hit = null, i;
      for (i = 0; i < opts.length && !hit; i++) { if (attr(opts[i], "value") === want) hit = opts[i]; }
      for (i = 0; i < opts.length && !hit; i++) { if (clip(opts[i].textContent, 200).toLowerCase() === clip(want, 200).toLowerCase()) hit = opts[i]; }
      if (!hit) return fail("no_such_option");
      hit.selected = true;
      fire(el, "input"); fire(el, "change");
      return { ok: true };
    }

    function cmdScroll(msg) {
      if (msg.to === "top") { win.scrollTo({ top: 0 }); return { ok: true }; }
      if (msg.to === "bottom") {
        var h = (doc.documentElement && doc.documentElement.scrollHeight) || (doc.body && doc.body.scrollHeight) || 1e6;
        win.scrollTo({ top: h }); return { ok: true };
      }
      if (typeof msg.by === "number" && isFinite(msg.by)) { win.scrollBy({ top: Math.max(-5000, Math.min(5000, msg.by)) }); return { ok: true }; }
      return fail("bad_arguments");
    }

    function cmdWait(msg) {
      var ms = typeof msg.ms === "number" && isFinite(msg.ms) ? Math.max(0, Math.min(LIMITS.maxWaitMs, msg.ms)) : 1000;
      var text = typeof msg.text === "string" && msg.text ? msg.text.replace(/\s+/g, " ").toLowerCase() : "";
      return new Promise(function (resolve) {
        var start = Date.now();
        (function poll() {
          if (text && pageText(LIMITS.maxPage).text.replace(/\s+/g, " ").toLowerCase().indexOf(text) >= 0) return resolve({ ok: true, found: true });
          if (Date.now() - start >= ms) return resolve({ ok: true, found: !text });
          setTimeout(poll, 25);
        })();
      });
    }

    function cmdRead(msg) {
      var offset = 0;
      if (msg.offset !== undefined) {
        if (typeof msg.offset !== "number" || !isFinite(msg.offset) || msg.offset < 0 || msg.offset > LIMITS.maxPage) return fail("bad_arguments");
        offset = Math.floor(msg.offset);
      }
      var full;
      if (msg.id === undefined) { full = pageText(LIMITS.maxPage).text; }
      else {
        var t = target(msg); if (t.err) return fail(t.err);
        var el = t.el;
        if (!isVisible(el)) return fail("not_visible");
        if (isProtected(el)) return fail("protected_field");
        var tg = tag(el);
        full = (tg === "INPUT" || tg === "TEXTAREA" || tg === "SELECT") ? String(el.value == null ? "" : el.value) : String(el.textContent || "").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
        if (full.length > LIMITS.maxPage) full = full.slice(0, LIMITS.maxPage);
      }
      var part = full.slice(offset, offset + LIMITS.maxRead), end = offset + part.length;
      return { ok: true, source: "page", text: part, total: full.length, next: end < full.length ? end : null, truncated: end < full.length };
    }

    /** Where a word appears, with the words around it. The first place is scrolled into view. */
    function cmdFind(msg) {
      if (typeof msg.text !== "string" || !msg.text || msg.text.length > LIMITS.maxFind) return fail("bad_arguments");
      var hay = pageText(LIMITS.maxPage).text.replace(/\s+/g, " "), low = hay.toLowerCase(), needle = msg.text.replace(/\s+/g, " ").toLowerCase();
      var matches = [], count = 0, from = 0, at;
      while ((at = low.indexOf(needle, from)) >= 0) {
        count++;
        if (matches.length < 8) matches.push(clip(hay.slice(Math.max(0, at - 60), at + needle.length + 60), 160));
        from = at + needle.length;
        if (count >= 500) break;
      }
      if (count) {
        var w = doc.createTreeWalker ? doc.createTreeWalker(doc.body, 4) : null;
        for (var n = w && w.nextNode(); n; n = w.nextNode()) {
          var p = n.parentNode;
          if (!p || SKIP_TEXT[tag(p)] || !isVisible(p)) continue;
          if (String(n.nodeValue || "").replace(/\s+/g, " ").toLowerCase().indexOf(needle) >= 0) { if (typeof p.scrollIntoView === "function") { try { p.scrollIntoView({ block: "center" }); } catch (e) { /* ignore */ } } break; }
        }
      }
      return { ok: true, source: "page", count: count, matches: matches };
    }

    /** Where a picture is on screen (the part in view), so the app can take a picture of exactly that. */
    function cmdBox(msg) {
      var el;
      if (msg.id !== undefined) {
        var t = target(msg); if (t.err) return fail(t.err);
        el = t.el;
        var tg = tag(el);
        if (tg !== "IMG" && tg !== "CANVAS" && tg !== "VIDEO") return fail("not_an_image");
        if (!isVisible(el)) return fail("not_visible");
      } else {
        var all = doc.querySelectorAll("img,canvas,video"), best = null, bestArea = 0;
        for (var i = 0; i < all.length; i++) {
          var c = all[i], r = rectOf(c);
          if (!r || r.width < LIMITS.minImage || r.height < LIMITS.minImage || !isVisible(c)) continue;
          if (r.width * r.height > bestArea) { best = c; bestArea = r.width * r.height; }
        }
        if (!best) return fail("no_image");
        el = best;
      }
      if (typeof el.scrollIntoView === "function") { try { el.scrollIntoView({ block: "center" }); } catch (e) { /* ignore */ } }
      var rect = rectOf(el);
      var docEl = doc.documentElement;
      var viewW = Math.round(win.innerWidth || (docEl && docEl.clientWidth) || 0), viewH = Math.round(win.innerHeight || (docEl && docEl.clientHeight) || 0);
      if (!rect || !viewW || !viewH) return fail("not_visible");
      var left = Math.max(0, rect.left), top = Math.max(0, rect.top), right = Math.min(viewW, rect.left + rect.width), bottom = Math.min(viewH, rect.top + rect.height);
      if (right - left < LIMITS.minCapture || bottom - top < LIMITS.minCapture) return fail(msg.id !== undefined ? "too_small" : "no_image");
      return { ok: true, source: "page", x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top), viewW: viewW, viewH: viewH };
    }

    /** Where a control is on screen (the part in view), so the app can tap it with a real touch, the way a person would. */
    function cmdWhere(msg) {
      var t = target(msg); if (t.err) return fail(t.err);
      var el = t.el;
      if (!isVisible(el)) return fail("not_visible");
      if (isProtected(el)) return fail("protected_field");
      if (typeof el.scrollIntoView === "function") { try { el.scrollIntoView({ block: "center" }); } catch (e) { /* ignore */ } }
      var rect = rectOf(el), docEl = doc.documentElement;
      var viewW = Math.round(win.innerWidth || (docEl && docEl.clientWidth) || 0), viewH = Math.round(win.innerHeight || (docEl && docEl.clientHeight) || 0);
      if (!rect || !viewW || !viewH) return fail("not_visible");
      var left = Math.max(0, rect.left), top = Math.max(0, rect.top), right = Math.min(viewW, rect.left + rect.width), bottom = Math.min(viewH, rect.top + rect.height);
      if (right - left < 4 || bottom - top < 4) return fail("not_visible");
      return { ok: true, source: "page", x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top), viewW: viewW, viewH: viewH };
    }

    var COMMANDS = { snapshot: snapshot, click: cmdClick, type: cmdType, select: cmdSelect, scroll: cmdScroll, wait: cmdWait, read: cmdRead, find: cmdFind, box: cmdBox, where: cmdWhere };

    function handle(msg) {
      try {
        if (!msg || typeof msg !== "object" || typeof msg.cmd !== "string") return Promise.resolve(fail("bad_arguments"));
        if (!Object.prototype.hasOwnProperty.call(COMMANDS, msg.cmd)) return Promise.resolve(fail("unknown_command"));
        return Promise.resolve(COMMANDS[msg.cmd](msg));
      } catch (e) {
        return Promise.resolve(fail("failed"));
      }
    }

    return { handle: handle, limits: LIMITS };
  }

  /*
   * The channel to the app: one named native port opened by this script. Each request carries a number and the answer carries the
   * same number. Requests without a numeric id are ignored. Nothing is exposed to the page.
   */
  function attach(root) {
    var agent = createAgent(root);
    var port = root.browser.runtime.connectNative("ultronagent");
    port.onMessage.addListener(function (msg) {
      if (!msg || typeof msg !== "object" || typeof msg.id !== "number") return undefined;
      return agent.handle(msg.command).then(function (result) { port.postMessage({ id: msg.id, result: result }); });
    });
    return agent;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { createAgent: createAgent, attach: attach };
  } else if (root.browser && root.browser.runtime && root.browser.runtime.connectNative) {
    attach(root);
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
