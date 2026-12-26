"use strict";
/* Preço Real — three screens, one file.
 *
 * city -> area -> lot, addressed by hash so every level is a URL the reader can
 * send to someone. The map is the navigation: nothing on it is decorative,
 * every outline is a tap target, and zooming is the route changing.
 *
 * Visible strings come through t() from i18n/<lang>.json, including SEO
 * notices and pagination. */

var D = window.__D__ || { cols: [], cities: [] };
var C = {};
if (D && Array.isArray(D.cols)) D.cols.forEach(function (c, i) { C[c] = i; });

var t = LANG.t, plur = LANG.plur, num = LANG.num, money = LANG.money, pct = LANG.pct;

/* ---- formatting ------------------------------------------------ */

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}
function b(s) { return "<b>" + s + "</b>"; }

/* This is a rendering reference, never a claim that a source was checked. */
var dateReference = new Date().toISOString().slice(0, 10);
function auctionDate(r) {
  var value = r[C.data];
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  var parsed = new Date(value + "T00:00:00Z");
  return !isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}

/* A published auction date is evidence that the page describes a real event.
 * Once that date is more than this many days in the past and nothing else was
 * observed, the page is a stale sales pitch: the catalogue cannot say whether
 * the lot was sold, withdrawn or relisted. Such pages stay reachable from the
 * district lists but leave the index and the sitemap. */
var AUCTION_DATE_GRACE_DAYS = 30;
function auctionDateEvidence(r) {
  var day = auctionDate(r);
  if (!day) return false;
  var at = Date.parse(day + "T00:00:00Z"), ref = Date.parse(dateReference + "T00:00:00Z");
  return !isNaN(at) && !isNaN(ref) && (ref - at) <= AUCTION_DATE_GRACE_DAYS * 24 * 60 * 60 * 1000;
}

function auctionNote(r) {
  var day = auctionDate(r);
  var text = day
    ? t("seo.auction.date", { date: day }) + " "
    : t("seo.auction.unknown") + " ";
  if (day && day < dateReference) {
    text += t("seo.auction.past", { date: dateReference }) + " ";
  }
  var listed = caixaListDay(r);
  return text + (listed ? t("seo.auction.listed", { date: listed }) : t("seo.auction.verify"));
}

/* Portuguese title-casing, and deliberately not translated: this folds the
 * *data* — Brazilian street and district names — not the interface. A Russian
 * or English reader still wants "Rua do Catete", not "Rua Do Catete". */
function title(s) {
  var small = { de: 1, da: 1, do: 1, das: 1, dos: 1, e: 1, em: 1, a: 1, o: 1 };
  return String(s || "").toLowerCase().split(/\s+/).map(function (w, i) {
    return i && small[w] ? w : w.charAt(0).toUpperCase() + w.slice(1);
  }).join(" ");
}
function metaText(value, limit) {
  var text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= limit) return text;
  return text.slice(0, Math.max(1, limit - 1)).replace(/[\s,.;:-]+$/g, "") + "\u2026";
}
function normKey(s) {
  return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "")
    .trim().toUpperCase();
}
function $(id) { return document.getElementById(id); }

/* ---- lot helpers ----------------------------------------------- */

/* A verdict is withheld, never guessed: too few comps, or comps drawn from too
 * far away, describe a district rather than an address. */
function reliable(r) { return r[C.conf] === "ok" && r[C.ring] <= 1000; }

/* Inventory membership and analytical reliability are independent. Older
 * exports remain browsable, but their availability has never been verified. */
function lifecycle(r, c) { return ((c || city).lifecycle || {})[String(r[C.id])] || {}; }
function lotStatus(r, c) {
  var status = lifecycle(r, c).status;
  return ["active", "missing", "archived"].indexOf(status) >= 0 ? status : "unverified";
}
function isCurrent(r, c) { return ["missing", "archived"].indexOf(lotStatus(r, c)) < 0; }
function currentRows(c) {
  c = c || city;
  return c.rows.filter(function (r) { return isCurrent(r, c); });
}
function archiveRows() {
  return city.rows.filter(function (r) { return !isCurrent(r); }).sort(function (a, b) {
    var la = lifecycle(a), lb = lifecycle(b);
    return String(lb.archived_at || lb.missing_since || "").localeCompare(String(la.archived_at || la.missing_since || "")) ||
      String(a[C.id]).localeCompare(String(b[C.id]));
  });
}
function refreshStats(c) {
  var rows = currentRows(c), rel = rows.filter(reliable);
  var loud = rel.filter(function (r) { return (r[C.promised] || 0) >= 45; });
  var promised = rel.map(function (r) { return r[C.promised]; }).filter(function (v) { return v != null; });
  var s = c.stats = c.stats || {};
  s.lots = rows.length;
  s.reliable = rel.length;
  s.below = rel.filter(function (r) { return r[C.margin] > 0; }).length;
  s.promised_med = median(promised);
  s.real_med = rel.length ? -median(rel.map(function (r) { return r[C.margin]; })) : null;
  s.promised_hi_n = loud.length;
  s.above_hammer = loud.filter(function (r) { return r[C.margin] < 0; }).length;
  s.loud_below = loud.filter(function (r) { return r[C.margin] > 0; }).length;
}

var STATUS_KEY = { active: "archive.status.active", unverified: "archive.status.unverified",
  missing: "archive.status.missing", archived: "archive.status.archived" };
var OUTCOME_KEY = { sold: "archive.outcome.sold", withdrawn: "archive.outcome.withdrawn",
  cancelled: "archive.outcome.cancelled", postponed: "archive.outcome.postponed", unsold: "archive.outcome.unsold" };
var HISTORY_KEY = { seeded: "archive.event.seeded", seen: "archive.event.seen",
  historical_price: "archive.event.historical_price",
  price_changed: "archive.event.price_changed", missing: "archive.event.missing",
  archived: "archive.event.archived", reappeared: "archive.event.reappeared", outcome: "archive.event.outcome" };
function httpsSource(value) {
  if (typeof value !== "string" || /[\s<>"'\\]/.test(value)) return null;
  try {
    var u = new URL(value);
    return u.protocol === "https:" && u.hostname && !u.username && !u.password ? value : null;
  } catch (e) { return null; }
}
function confirmedOutcome(r) {
  var outcome = lifecycle(r).outcome;
  return outcome && Object.prototype.hasOwnProperty.call(OUTCOME_KEY, outcome.kind) &&
    httpsSource(outcome.evidence_url) ? outcome : null;
}
function archiveDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)) return null;
  var date = new Date(value);
  var day = new Date(value.slice(0, 10) + "T00:00:00Z");
  return !isNaN(date.getTime()) && !isNaN(day.getTime()) &&
    day.toISOString().slice(0, 10) === value.slice(0, 10) ? value : null;
}
/* Evidence dates keep their time; the availability banner reads as a day. */
function dateFact(key, value, day) {
  var date = archiveDate(value);
  return fact(t(key), date ? (day ? date.slice(0, 10) : date) : t("archive.date.unknown"));
}
function priceKnown(value) { return typeof value === "number" && isFinite(value) && value >= 0; }
function positiveNumber(value) { return typeof value === "number" && isFinite(value) && value > 0; }
function lotPricePerM2(r) {
  return positiveNumber(r[C.preco]) && positiveNumber(r[C.area]) ? r[C.preco] / r[C.area] : null;
}
function lifecycleDate(r) {
  var lc = lifecycle(r);
  return archiveDate(lc.last_checked_at) || archiveDate(lc.last_seen_at) || null;
}
/* Searches ask for "imóveis caixa {bairro}" and "leilão caixa {endereço}"; a
 * title or heading says Caixa only where a Caixa lot is open on the page.
 * "only" when every lot is Caixa's, "some" when part is, "" when none. */
function isCaixaLot(r) { return r[C.src] === "caixa"; }
function caixaPresence(rows) {
  var n = rows.filter(isCaixaLot).length;
  return !n ? "" : n === rows.length ? "only" : "some";
}
function caixaDetailSource(r) {
  if (!isCaixaLot(r)) return null;
  var value = httpsSource(r[C.link]);
  if (!value) return null;
  try {
    var source = new URL(value);
    return source.hostname === "venda-imoveis.caixa.gov.br" &&
      source.pathname === "/sistema/detalhe-imovel.asp" &&
      /^\d+$/.test(source.searchParams.get("hdnimovel") || "") ? value : null;
  } catch (e) { return null; }
}
/* A Caixa list the site still shows after this many days without a newer one
 * is no longer evidence that its lots are on sale (Caixa publishes every few
 * days; the bot reports a source quiet for a week). */
var CAIXA_LIST_MAX_AGE_DAYS = 14;
/* A lot missing from the newest list of its state stays indexable while it
 * is in the list before it. Lots leave a list and come back: of 6 750 exits
 * in the 20 lists of 17 Nov - 17 Dec 2026, 2 575 (38%) returned in the next
 * list. Without this grace each of them left the index and came back two days
 * later. Only indexing uses the grace: the "Na lista da Caixa" banner, the
 * new-lots block and the Caixa wording still need the newest list. */
var CAIXA_LIST_GRACE_LISTS = 1;
var caixaObservations = null;
function caixaObservationsFor(uf) {
  // One import stamps every lot of a state's list with the same instant, so
  // the newest stamp among a state's lots is the list the site shows for it,
  // and the next distinct stamp is the list before it.
  if (!caixaObservations) {
    var seen = {};
    (D.cities || []).forEach(function (c) {
      var key = String(c.uf || "").toLowerCase(), entries = c.lifecycle || {};
      Object.keys(entries).forEach(function (id) {
        var observed = archiveDate((entries[id] || {}).positive_source_observed_at);
        if (observed) (seen[key] = seen[key] || {})[observed] = true;
      });
    });
    caixaObservations = {};
    Object.keys(seen).forEach(function (key) {
      caixaObservations[key] = Object.keys(seen[key]).sort().reverse().slice(0, 1 + CAIXA_LIST_GRACE_LISTS);
    });
  }
  return caixaObservations[String(uf || "").toLowerCase()] || [];
}
function newestCaixaObservationFor(uf) {
  return caixaObservationsFor(uf)[0] || null;
}
function caixaListStamp(r, c) {
  /* A partial capture can prove that its direct source row was present, but
   * cannot prove whether an omitted row is unavailable. The exporter writes
   * this marker for every row a list import sees, so it is deliberately
   * distinct from last_seen_at and does not promote the status to active.
   * An unchanged list is not imported again, so the stamp's age alone says
   * nothing (a three-day expiry took live lots out of the index between
   * lists, Oct 2026); a list two weeks without a newer one stops counting. */
  c = c || city;
  var lc = lifecycle(r, c), observed = archiveDate(lc.positive_source_observed_at);
  if (lotStatus(r, c) !== "unverified" || !observed || !caixaDetailSource(r) ||
      lc.first_seen_at !== null || lc.missing_since !== null || lc.archived_at !== null ||
      lc.last_seen_at !== observed || lc.last_checked_at !== observed ||
      !Array.isArray(lc.history) || lc.history.length) return null;
  var observedDay = observed.slice(0, 10);
  var observedAt = Date.parse(observedDay + "T00:00:00Z");
  var referenceAt = Date.parse(dateReference + "T00:00:00Z");
  // The renderer has a UTC day, not a trusted wall-clock.
  return !isNaN(observedAt) && !isNaN(referenceAt) && observedDay <= dateReference &&
    (referenceAt - observedAt) <= CAIXA_LIST_MAX_AGE_DAYS * 24 * 60 * 60 * 1000 ? observed : null;
}
function observedPartialCaixaPresence(r, c) {
  // In the newest list the site shows for the lot's state: one missing from
  // a newer list keeps an older stamp and stops counting.
  var observed = caixaListStamp(r, c);
  return !!observed && observed === newestCaixaObservationFor((c || city).uf);
}
function recentCaixaListPresence(r, c) {
  // In the newest list or the one before it (CAIXA_LIST_GRACE_LISTS).
  var observed = caixaListStamp(r, c);
  return !!observed && caixaObservationsFor((c || city).uf).indexOf(observed) >= 0;
}
/* A lot of the newest Caixa list that our imports first saw in the week
 * before it. A week, not "this list only": Caixa's new lots come in bursts
 * (321 in the 13 Oct list, none in the 14 Oct one), and a block that is
 * empty most days links nothing. Listed on the city and home pages, which
 * Google revisits, so a new lot's page is found in days rather than waiting
 * in "discovered, not crawled" (3 469 pages, Oct 2026). */
var NEW_LOT_DAYS = 7;
function newInCaixaList(r, c) {
  c = c || city;
  if (!observedPartialCaixaPresence(r, c)) return false;
  var first = Date.parse(archiveDate(lifecycle(r, c).first_source_observed_at) || "");
  var newest = Date.parse(newestCaixaObservationFor(c.uf) || "");
  return !isNaN(first) && !isNaN(newest) && first <= newest &&
    newest - first <= NEW_LOT_DAYS * 24 * 60 * 60 * 1000;
}
function newCaixaRows(c) {
  c = c || city;
  return c.rows.filter(function (r) { return newInCaixaList(r, c); });
}
/* A lot in the newest Caixa list says so, with the list's day. "Not
 * verified" is true of the catalogue, not of a lot Caixa lists today, and it
 * was what an address search landed on (Oct 2026). */
function caixaListDay(r, c) {
  return observedPartialCaixaPresence(r, c)
    ? archiveDate(lifecycle(r, c).positive_source_observed_at).slice(0, 10) : null;
}
function lotStatusText(r) {
  var day = caixaListDay(r);
  return day ? t("lot.caixa.listed", { date: day }) : t(STATUS_KEY[lotStatus(r)]);
}
function newLotsSince(c) {
  var newest = Date.parse(newestCaixaObservationFor((c || city).uf) || "");
  return isNaN(newest) ? null
    : new Date(newest - NEW_LOT_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
function sourceHost(r) {
  var value = httpsSource(r[C.link]);
  if (!value) return null;
  try { return new URL(value).hostname.replace(/^www\./, ""); } catch (e) { return null; }
}
function lastAdvertisedPrice(r) {
  var value = lifecycle(r).last_price_brl;
  return priceKnown(value) ? value : priceKnown(r[C.preco]) ? r[C.preco] : null;
}
function lotReference(r) { return String(r[C.id] == null ? "" : r[C.id]).trim(); }
function lotReferenceLine(r) {
  return '<p class="lot-reference">' + esc(t("lot.reference", { ref: lotReference(r) })) + '</p>';
}

function hasPublishedMarketReport(r) {
  var reports = D.market_reports;
  var report = reports && typeof reports === "object" ? reports[String(r && r[C.id])] : null;
  return !!(report && report.schema === "market-v1");
}

function hasDocumentedHistory(r) {
  var history = lifecycle(r).history;
  return Array.isArray(history) && history.some(function (event) {
    return event && Object.prototype.hasOwnProperty.call(HISTORY_KEY, event.kind) &&
      // `observed_at` alone is a collector timestamp, not independent source
      // evidence. In particular, bootstrap `seeded` events carry it for every
      // inherited row and must not make the whole catalogue indexable again.
      (!!httpsSource(event.source_url) || !!archiveDate(event.source_date));
  });
}

var duplicateContentLotIdsByCity = {};
function contentNumber(value) {
  return typeof value === "number" && isFinite(value) ? String(value) : "";
}
function lotContentFingerprint(r) {
  var address = normKey(r[C.end]), type = normKey(r[C.tipo]);
  if (address.length < 5 || type.length < 2 || !positiveNumber(r[C.preco]) || !httpsSource(r[C.link])) {
    return null;
  }
  return [
    normKey(r[C.src]), address, normKey(sourceDetail(r) || ""), type,
    contentNumber(r[C.area]), contentNumber(r[C.quartos]), contentNumber(r[C.preco]),
    contentNumber(r[C.aval]), auctionDate(r) || "", normKey(r[C.mod]),
  ].join("\u001f");
}
function duplicateContentLotIds(c) {
  c = c || city;
  var cacheKey = String(c.slug || "");
  if (duplicateContentLotIdsByCity[cacheKey]) return duplicateContentLotIdsByCity[cacheKey];
  var groups = {}, duplicates = {};
  c.rows.forEach(function (r) {
    if (!isCurrent(r, c)) return;
    var fingerprint = lotContentFingerprint(r);
    if (!fingerprint) return;
    (groups[fingerprint] = groups[fingerprint] || []).push(String(r[C.id]));
  });
  Object.keys(groups).forEach(function (fingerprint) {
    if (groups[fingerprint].length > 1) groups[fingerprint].forEach(function (id) {
      duplicates[id] = true;
    });
  });
  duplicateContentLotIdsByCity[cacheKey] = duplicates;
  return duplicates;
}
function hasDuplicatePublicContent(r, c) {
  return !!duplicateContentLotIds(c || city)[String(r[C.id])];
}

/* A useful result is not merely a page that happens to have an address. The
 * bootstrap deliberately permits an unverified availability state: inherited
 * rows all have it. It does not, however, permit a bare address, area or bank
 * appraisal to be indexed. A current lot needs the core source facts plus an
 * independent auction date, a reliable valuation, lifecycle evidence, or a
 * reviewed report. A removed lot needs documented history rather than a stale
 * sales page. This leaves a conservative, useful cohort while lifecycle data
 * is progressively collected. */
function lotSeoEligible(r) {
  if (!r) return false;
  var address = String(r[C.end] || "").trim();
  var type = String(r[C.tipo] || "").trim();
  var hasCore = address.length >= 5 && type.length >= 2 && positiveNumber(r[C.preco]) && !!httpsSource(r[C.link]);
  if (!hasCore) return false;
  // A self-canonical cannot make two indistinguishable documents unique.
  // Exclude every member until a bounded source fact actually separates them;
  // never nominate an arbitrary sibling as canonical for the rest.
  if (hasDuplicatePublicContent(r)) return false;
  var sourceObserved = lotStatus(r) === "active" && !!lifecycleDate(r);
  var partialSourceObserved = recentCaixaListPresence(r);
  var evidence = reliable(r) || auctionDateEvidence(r) || sourceObserved || partialSourceObserved || !!confirmedOutcome(r) ||
    hasDocumentedHistory(r) || !!documentReportFor(r[C.id]) || hasPublishedMarketReport(r);
  return isCurrent(r) ? evidence : (!!confirmedOutcome(r) || hasDocumentedHistory(r) ||
    !!documentReportFor(r[C.id]) || hasPublishedMarketReport(r));
}

function streetHasMarket(st) {
  return !!st && [st.f, st.h].some(function (metric) {
    return Array.isArray(metric) && positiveNumber(metric[0]) && Number(metric[1]) >= 12;
  });
}

function streetSeoEligible(code) {
  var st = city.streets && city.streets.d && city.streets.d[code];
  return streetHasMarket(st);
}

function areaSeoEligible(key) {
  // A reviewed editorial note is content in its own right: a district that
  // carries one is indexable even while its inventory is thin.
  // Counts lotSeoEligible, never lotIndexable: the experiment below takes
  // lots out of the index, not the districts that list them.
  return !!districtNote(key) || hasAreaMarket(key) ||
    (byArea[key] || []).concat(historyByArea[key] || []).filter(lotSeoEligible).length >= 10;
}

/* Experiment "fewer, stronger pages" (owner, 26 Dec 2026). Search impressions
 * fell from ~20/day to 0-3 after 4 Dec 2026 while home, Rio and São Paulo
 * stayed indexed and recrawled: a ranking drop, not an indexing one. Lots
 * (~750 words, 41% text shared with other lots) and streets (~390 words,
 * 52-58% shared) read alike; districts share 15%. For four weeks the index
 * keeps only the pages with something of their own: streets go noindex, and
 * a lot stays indexable only while it also shows our verdict. reliable() is
 * exactly what puts the verdict on a current lot (verdict()) and our estimate
 * on an archived one; the 26 Dec 2026 catalogue has no archived lots.
 * Every page is still built, linked and self-canonical (noindex, follow), and
 * district and city pages are judged as before (areaSeoEligible and
 * citySeoEligible count lotSeoEligible). Compare Search Console impressions
 * after four weeks; false restores the previous index in one line. */
var INDEX_ONLY_STRONG_PAGES = true;
function lotIndexable(r) {
  return !!r && lotSeoEligible(r) && (!INDEX_ONLY_STRONG_PAGES || reliable(r));
}
function streetIndexable(code) {
  return !INDEX_ONLY_STRONG_PAGES && streetSeoEligible(code);
}

function citySeoEligible(c) {
  c = c || city;
  var market = c.market || {}, year = String(market.year || "");
  var hasMarket = /^\d{4}$/.test(year) && Number(year) <= Number(dateReference.slice(0, 4)) &&
    Object.keys(market.d || {}).some(function (key) {
      var record = market.d[key] || {};
      return [record.f, record.h, record.r].some(function (metric) {
        return Array.isArray(metric) && positiveNumber(metric[0]) && positiveNumber(metric[1]);
      });
    });
  if (hasMarket || (c.streets && c.streets.d &&
      Object.keys(c.streets.d).some(function (code) { return streetHasMarket(c.streets.d[code]); }))) return true;
  return currentRows(c).filter(function (r) {
    var before = city;
    if (c !== before) city = c;
    var eligible = lotSeoEligible(r);
    city = before;
    return eligible;
  }).length >= 10;
}
function priceText(value) { return priceKnown(value) ? money(value) : t("archive.price.unknown"); }
function inventoryNotice() { return '<p class="note inventory-note">' + esc(t("archive.inventory.notice")) + '</p>'; }
function lifecycleBanner(r) {
  var status = lotStatus(r), lc = lifecycle(r), listed = caixaListDay(r), head = lotStatusText(r);
  return '<section class="lifecycle-banner ' + status + (listed ? " listed" : "") + '" aria-label="' + esc(head) + '">' +
    '<h2>' + esc(head) + '</h2><p>' + esc(t(!isCurrent(r)
      ? "archive.removal.notice" : listed ? "lot.caixa.listed.notice"
      : status === "active" ? "archive.active.notice" : "archive.unverified.notice")) + '</p>' +
    '<div class="facts">' + dateFact("archive.date.last_seen", lc.last_seen_at, true) +
      dateFact("archive.date.checked", lc.last_checked_at, true) +
      (status === "missing" || lc.missing_since ? dateFact("archive.date.missing", lc.missing_since) : "") +
      (status === "archived" ? dateFact("archive.date.archived", lc.archived_at) : "") + '</div></section>';
}

/* The collector accepts only this narrow, source-stated unit form. Validate
 * again at render time so an old or hand-edited payload cannot turn a raw
 * title into public copy. It is a distinguishing fact, never a valuation. */
function sourceDetail(r) {
  var value = C.srcdetail === undefined ? null : r[C.srcdetail];
  return typeof value === "string" &&
    /^(?:SALA|SALAS|APARTAMENTO|CASA|LOJA|UNIDADE) \d{1,5}[A-Z]?(?:\/\d{1,5}[A-Z]?){0,3}$/.test(value)
    ? value : null;
}
function sourceDetailText(r) {
  var value = sourceDetail(r);
  return value ? title(value) : null;
}
function sourceDetailLine(r) {
  var value = sourceDetailText(r);
  return value ? '<p class="source-detail">' + esc(t("lot.source_detail", { detail: value })) + '</p>' : "";
}

/* The summary is intentionally a ledger of source and catalogue facts, not a
 * second valuation. It makes the useful facts scannable while the surrounding
 * warnings retain their full meaning. */
function lotDossier(r) {
  var lc = lifecycle(r), history = Array.isArray(lc.history) ? lc.history : [];
  var entries = [
    ["lot.fact.status", lotStatusText(r)],
    ["lot.fact.checked", lifecycleDate(r) ? lifecycleDate(r).slice(0, 10) : t("archive.date.unknown")],
    ["lot.price.open", priceText(r[C.preco])],
  ];
  var perM2 = lotPricePerM2(r);
  if (perM2) entries.push(["lot.fact.open_m2", money(perM2) + "/" + t("unit.m2")]);
  var date = auctionDate(r);
  if (date) entries.push(["lot.fact.date", date]);
  if (r[C.promised] != null && isFinite(r[C.promised])) entries.push([
    "lot.fact.discount", pct(-Math.abs(r[C.promised]), false),
  ]);
  if (sourceDetailText(r)) entries.push(["lot.fact.source_detail", sourceDetailText(r)]);
  if (sourceHost(r)) entries.push(["lot.fact.source", t("lot.fact.source.value", { host: sourceHost(r) })]);
  if (history.length) entries.push(["lot.fact.history", num(history.length)]);
  return '<section class="mkt lot-dossier"><div class="sechead"><h2>' + esc(t("lot.dossier.h2")) +
    '</h2></div><div class="facts">' + entries.map(function (entry) {
      return fact(t(entry[0]), entry[1]);
    }).join("") + '</div><p class="foot">' + esc(t("lot.dossier.note")) + "</p></section>";
}

function medianKnown(values) {
  var known = values.filter(positiveNumber);
  return known.length ? median(known) : null;
}

/* A scope is a catalogue summary, not a claim about the street or district as
 * a whole. The record counts keep confirmed and unverified availability apart;
 * medians appear only with three source records, avoiding a single listing
 * being presented as an area statistic. */
function scopeDossier(rows) {
  rows = Array.isArray(rows) ? rows : [];
  var current = rows.filter(function (r) { return isCurrent(r); });
  var confirmed = current.filter(function (r) { return lotStatus(r) === "active"; });
  var unverified = current.filter(function (r) { return lotStatus(r) === "unverified"; });
  var archived = rows.length - current.length;
  var priced = current.filter(function (r) { return positiveNumber(r[C.preco]); });
  var perM2 = current.map(lotPricePerM2).filter(positiveNumber);
  var facts = [
    ["scope.current", num(current.length)],
    ["scope.confirmed", num(confirmed.length)],
    ["scope.unverified", num(unverified.length)],
    ["scope.reliable", num(current.filter(reliable).length)],
  ];
  if (priced.length >= 3) facts.push(["scope.median_open", money(medianKnown(priced.map(function (r) { return r[C.preco]; }))) +
    " · " + t("scope.sample", { n: num(priced.length) })]);
  if (perM2.length >= 3) facts.push(["scope.median_open_m2", money(medianKnown(perM2)) + "/" + t("unit.m2") +
    " · " + t("scope.sample", { n: num(perM2.length) })]);
  if (archived) facts.push(["scope.archived", num(archived)]);
  return '<section class="mkt scope-dossier"><div class="sechead"><h2>' + esc(t("scope.dossier.h2")) +
    '</h2></div><div class="facts">' + facts.map(function (entry) {
      return fact(t(entry[0]), entry[1]);
    }).join("") + '</div><p class="foot">' + esc(t("scope.dossier.note")) + "</p></section>";
}

/* Local profiles are a small reviewed editorial layer, not an inference from
 * the catalogue. They are validated at build time, then validated again here
 * because static HTML can outlive a payload change. A partial or malformed
 * profile disappears rather than leaving an unsourced claim on the route. */
function localProfileTimestamp(value) {
  if (typeof value !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(value)) return null;
  var parsed = new Date(value);
  return !isNaN(parsed.getTime()) ? value : null;
}
function localProfile(scope, key) {
  var profiles = D.local_profiles;
  if (!profiles || typeof profiles !== "object" || !profiles[scope] ||
      typeof profiles[scope] !== "object" || !profiles[scope][city.slug] ||
      typeof profiles[scope][city.slug] !== "object") return null;
  var profile = profiles[scope][city.slug][key];
  if (!profile || typeof profile !== "object" || !localProfileTimestamp(profile.observed_at) ||
      !profile.summary || typeof profile.summary !== "object" ||
      !profile.attribution || typeof profile.attribution !== "object" ||
      !profile.limitations || typeof profile.limitations !== "object" ||
      !Array.isArray(profile.citations) || !profile.citations.length) return null;
  var summary = profile.summary[LANG.code] || profile.summary.pt;
  var attribution = profile.attribution[LANG.code] || profile.attribution.pt;
  var limitations = profile.limitations[LANG.code] || profile.limitations.pt;
  if (typeof summary !== "string" || !summary.trim() ||
      typeof attribution !== "string" || !attribution.trim() ||
      typeof limitations !== "string" || !limitations.trim()) return null;
  var citations = [];
  for (var i = 0; i < profile.citations.length; i++) {
    var citation = profile.citations[i] || {};
    if (!citation.label || typeof citation.label !== "object" ||
        !citation.evidence || typeof citation.evidence !== "object" ||
        !httpsSource(citation.url) || !localProfileTimestamp(citation.observed_at) ||
        citation.observed_at > profile.observed_at) return null;
    var label = citation.label[LANG.code] || citation.label.pt;
    var evidence = citation.evidence[LANG.code] || citation.evidence.pt;
    if (typeof label !== "string" || !label.trim() ||
        typeof evidence !== "string" || !evidence.trim()) return null;
    citations.push({ label: label, evidence: evidence, url: citation.url,
      observed_at: citation.observed_at });
  }
  return { observed_at: profile.observed_at, summary: summary, attribution: attribution,
    limitations: limitations, citations: citations };
}
function localProfileBlock(scope, key) {
  var profile = localProfile(scope, key);
  if (!profile) return "";
  var heading = scope === "street" ? "local_profile.street.h2" : "local_profile.area.h2";
  return '<section class="mkt local-profile local-profile-' + esc(scope) + '"><div class="sechead"><h2>' +
    esc(t(heading)) + '</h2><span class="n">' +
    esc(t("local_profile.observed", { date: profile.observed_at.slice(0, 10) })) +
    '</span></div><p>' + esc(profile.summary) + '</p><h3>' +
    esc(t("local_profile.sources.h3")) + '</h3><p class="foot">' + esc(profile.attribution) +
    '</p><ol class="profile-citations">' +
    profile.citations.map(function (citation) {
      return '<li><a href="' + esc(citation.url) + '" target="_blank" rel="noopener noreferrer nofollow">' +
        esc(citation.label) + '</a><p>' + esc(citation.evidence) + '</p><span class="foot">' +
        esc(t("local_profile.citation.observed", { date: citation.observed_at.slice(0, 10) })) +
        '</span></li>';
    }).join("") + '</ol><h3>' + esc(t("local_profile.limitations.h3")) + '</h3><p>' +
    esc(profile.limitations) + '</p><p class="foot">' + esc(t("local_profile.notice")) + "</p></section>";
}

/* Editorial notes for a district: static, reviewed copy shipped with the
 * payload, never generated at render time. A note is only accepted by the
 * build for a district that carries a documented local profile. */
function districtNote(key) {
  var notes = D.district_notes;
  if (!notes || typeof notes !== "object" || !notes[city.slug] ||
      typeof notes[city.slug] !== "object") return null;
  var note = notes[city.slug][key];
  if (!note || typeof note !== "object" || !localProfileTimestamp(note.observed_at)) return null;
  function pick(field) {
    var v = note[field];
    return v && typeof v === "object" ? (v[LANG.code] || v.pt) : null;
  }
  function textList(list) {
    return Array.isArray(list) && list.every(function (s) {
      return typeof s === "string" && s.trim();
    }) ? list : null;
  }
  var body = textList(pick("body")), pros = textList(pick("pros")) || [],
      cons = textList(pick("cons")) || [], teaser = pick("teaser");
  if (!body || !body.length || typeof teaser !== "string" || !teaser.trim()) return null;
  var sources = [];
  (Array.isArray(note.sources) ? note.sources : []).forEach(function (s) {
    var label = s && s.label && typeof s.label === "object" ? (s.label[LANG.code] || s.label.pt) : null;
    if (typeof label === "string" && label.trim() && httpsSource(s.url)) {
      sources.push({ label: label, url: s.url });
    }
  });
  return { observed_at: note.observed_at, body: body, pros: pros, cons: cons,
    teaser: teaser, sources: sources };
}

function districtNoteBlock(key) {
  var note = districtNote(key);
  if (!note) return "";
  function list(items, h3) {
    if (!items.length) return "";
    return '<div><h3>' + esc(t(h3)) + '</h3><ul>' + items.map(function (s) {
      return '<li>' + esc(s) + '</li>';
    }).join("") + '</ul></div>';
  }
  return '<section class="mkt district-note"><div class="sechead"><h2>' +
    esc(t("notes.area.h2", { name: areaName(key) })) + '</h2><span class="n">' +
    esc(t("notes.updated", { date: note.observed_at.slice(0, 10) })) + '</span></div>' +
    note.body.map(function (par) { return '<p>' + esc(par) + '</p>'; }).join("") +
    (note.pros.length || note.cons.length
      ? '<div class="proscons">' + list(note.pros, "notes.pros.h3") + list(note.cons, "notes.cons.h3") + '</div>'
      : "") +
    (note.sources.length ? '<p class="foot">' + esc(t("notes.sources")) + " " +
      note.sources.map(function (s) {
        return '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer nofollow">' +
          esc(s.label) + '</a>';
      }).join(" · ") + '</p>' : "") +
    '<p class="foot">' + esc(t("notes.notice")) + '</p></section>';
}

/* One line per district on the city page: the teaser of its note, written in
 * a different register from the page itself, with the lot count beside it. */
function noteRow(a) {
  var note = districtNote(a.key);
  if (!note) return "";
  return '<a class="row noted" href="' + href("/a/" + encodeURIComponent(a.key)) + '">' +
    '<div class="r1"><span class="nm">' + esc(areaName(a.key)) + '</span>' +
    '<span class="pill mute">' + esc(lots(a.n)) + '</span></div>' +
    '<div class="sub">' + esc(note.teaser) + '</div></a>';
}

function lotHistory(r) {
  var lc = lifecycle(r), outcome = confirmedOutcome(r);
  var history = (Array.isArray(lc.history) ? lc.history : []).filter(function (event) {
    return event && Object.prototype.hasOwnProperty.call(HISTORY_KEY, event.kind);
  });
  return '<section class="mkt lot-history"><h2>' + esc(t("archive.history.h2")) + '</h2>' +
    '<p class="note">' + esc(t("archive.history.notice")) + '</p>' +
    '<div class="facts">' + dateFact("archive.date.first_seen", lc.first_seen_at) +
      fact(t("archive.price.last"), priceText(lastAdvertisedPrice(r))) + '</div>' +
    (outcome ? '<div class="confirmed-outcome"><h3>' + esc(t(OUTCOME_KEY[outcome.kind])) + '</h3>' +
      '<div class="facts">' + dateFact("archive.date.outcome", outcome.effective_at) +
      (outcome.kind === "sold" && priceKnown(outcome.price_brl)
        ? fact(t("archive.price.sale"), priceText(outcome.price_brl)) : "") + '</div>' +
      '<a href="' + esc(outcome.evidence_url) + '" target="_blank" rel="noopener noreferrer">' +
      esc(t("archive.evidence")) + '</a></div>'
      : '<p>' + esc(t("archive.outcome.unknown")) + '</p>') +
    (history.length ? '<ol class="history-events">' + history.map(function (event) {
      var url = httpsSource(event.source_url);
      return '<li><b>' + esc(t(HISTORY_KEY[event.kind], {
        date: archiveDate(event.source_date) || t("archive.date.unknown"),
      })) + '</b><div class="facts">' +
        dateFact(event.kind === "historical_price" || event.kind === "seeded" ? "archive.date.imported" : "archive.date.observed", event.observed_at) +
        fact(t("archive.price.observed"), priceText(event.price_brl)) +
        dateFact("archive.date.source", event.source_date) + '</div>' +
        (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(t("archive.evidence")) + '</a>' : "") + '</li>';
    }).join("") + '</ol>' : '<p>' + esc(t("archive.history.empty")) + '</p>') + '</section>';
}

/* A live lot shows its history only when there is one. Without events, an
 * outcome or a first-seen day the section was ~60 words of the same
 * disclaimers on every lot page (41-50% of two lots' text was shared,
 * 30 Nov 2026), and Google skips pages that read alike. The archive page
 * keeps the full section: there the missing outcome is the news. */
function liveLotHistory(r) {
  var lc = lifecycle(r);
  var events = (Array.isArray(lc.history) ? lc.history : []).filter(function (event) {
    return event && Object.prototype.hasOwnProperty.call(HISTORY_KEY, event.kind);
  });
  if (!events.length && !confirmedOutcome(r) && !archiveDate(lc.first_seen_at)) return "";
  return lotHistory(r);
}

function screenHistoricalLot(r) {
  var key = areaOf(r);
  return '<div class="hero">' + back(key ? href("/a/" + encodeURIComponent(key)) : href(), key ? areaName(key) : city.nome) +
    '<h1><span class="lot-title" title="' + esc(title(r[C.end] || r[C.tipo] || t("lot.fallback"))) + '">' + esc(title(r[C.end] || r[C.tipo] || t("lot.fallback"))) + '</span></h1><p class="lede">' + lotLede(r) + '</p>' +
    sourceDetailLine(r) +
    lotReferenceLine(r) +
    lotBreadcrumb(r) + (documentReportFor(r[C.id]) ? '<p><a class="analysis-cta" href="#document-report">' + esc(t("doc.report.view")) + '</a></p>' : '') + '</div>' +
    lifecycleBanner(r) + lotGallery(r) + lotMapsBlock(r) + '<p class="foot">' + link("/archive", esc(t("archive.nav"))) + ' · ' +
    link("/all", esc(t("archive.current"))) + '</p>' + lotHistory(r) +
    documentReportSlot(r[C.id]) +
    '<section class="mkt historical-analysis"><h2>' + esc(t("archive.analysis.h2")) + '</h2>' +
    '<p>' + esc(t("archive.analysis.notice")) + '</p><div class="facts">' +
    fact(t("archive.price.appraisal"), priceText(r[C.aval])) +
    (reliable(r) ? fact(t("archive.price.estimate"), priceText(r[C.hammer])) +
      fact(t("archive.price.market"), priceText(r[C.mkt])) : '') + '</div></section>' +
    (httpsSource(r[C.link]) ? '<p class="foot"><a href="' + esc(r[C.link]) + '" target="_blank" rel="noopener noreferrer">' +
      esc(t("archive.source.original")) + '</a></p>' : '') + otherLots(sameStreetLots(r) + relatedLots(r)) + footer();
}

/* A city we carry for its paid side only: no comps pipeline, no hammer chain,
 * every verdict withheld. The screens say what the city *does* have — the
 * register — instead of printing zeros against a promise we never made. */
function marketOnly(c) {
  c = c || city;
  return !(c.chain && c.chain.hammer_over_asking);
}

var TIERS = [
  [35, "good", "lot.verdict.much_cheaper"],
  [15, "good", "lot.verdict.cheaper"],
  [-15, "mute", "lot.verdict.normal"],
  [-35, "bad", "lot.verdict.dearer"],
];
function verdict(r) {
  if (!reliable(r)) return null;
  for (var i = 0; i < TIERS.length; i++) if (r[C.margin] >= TIERS[i][0]) return TIERS[i];
  return [-999, "bad", "lot.verdict.much_dearer"];
}

/* Caixa serves a photo for every lot at a URL derived from the listing id.
 * Nothing else in the registry carries images yet, so the slot stays empty and
 * says so rather than showing a stand-in that pretends to be the building. */
function photo(r) {
  var m = /hdnimovel=(\d+)/.exec(r[C.link] || "");
  return m ? "https://venda-imoveis.caixa.gov.br/fotos/F" + m[1] + "21.jpg" : null;
}

/* Media is an additive payload. Older builds do not carry it at all, so the
 * renderer must never make the presence of a gallery a prerequisite for a
 * lot page.  The exporter currently writes `{cities: {slug: {lot_id: ...}}}`;
 * the small set of equivalent lookups below also keeps previews and future
 * payload wrappers readable without fetching anything from the browser. */
function mediaPayload() {
  return D.media || D.lot_media || D.media_payload ||
    (window && window.__MEDIA__) || null;
}
function mediaRecordFor(r) {
  var payload = mediaPayload(), id = String(r[C.id]);
  if (!payload || typeof payload !== "object") return null;
  var has = function (obj, key) {
    return obj && typeof obj === "object" &&
      Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : null;
  };
  var cityKeys = [city.slug, city.cslug, city.uf && (city.uf + ":" + city.cslug)];
  var cities = has(payload, "cities");
  if (cities && typeof cities === "object") {
    for (var i = 0; i < cityKeys.length; i++) {
      var bucket = has(cities, cityKeys[i]);
      var record = has(bucket, id);
      if (record && typeof record === "object") return record;
    }
  }
  var lots = has(payload, "lots");
  var direct = has(lots, id) || has(payload, id);
  if (direct && typeof direct === "object") return direct;
  var records = has(payload, "records");
  if (Array.isArray(records)) {
    for (var j = 0; j < records.length; j++) {
      var item = records[j];
      if (item && typeof item === "object" &&
          String(item.lot_id || item.id || item.registry_uid || "") === id) return item;
    }
  }
  return null;
}
function safeMediaUrl(value) {
  if (typeof value !== "string" || !value || /[\s<>"'\\]/.test(value)) return null;
  try {
    var u = new URL(value);
    return u.protocol === "https:" && u.hostname && !u.username && !u.password && !u.search && !u.hash ? value : null;
  } catch (e) { return null; }
}
function mediaUrls(record) {
  if (!record || typeof record !== "object") return [];
  var out = [], seen = {};
  var add = function (value) {
    var url = safeMediaUrl(value);
    if (url && !seen[url]) { seen[url] = true; out.push(url); }
  };
  var gallery = record.gallery;
  if (Array.isArray(gallery)) {
    gallery.forEach(function (entry) {
      add(entry && typeof entry === "object" ? entry.url : entry);
    });
  }
  /* If a malformed/new gallery contains no usable URLs, use the v1 fields.
   * When gallery has usable entries it is authoritative and its order wins. */
  if (!out.length) {
    (Array.isArray(record.photos) ? record.photos : []).forEach(add);
    add(record.primary_photo);
  }
  return out;
}
function lotPhotos(r) {
  var urls = mediaUrls(mediaRecordFor(r));
  if (!urls.length) {
    var fallback = safeMediaUrl(photo(r));
    if (fallback) urls.push(fallback);
  }
  return urls;
}
function galleryText(kind, index, total) {
  var code = LANG && LANG.code;
  if (kind === "count") {
    return code === "ru" ? index + " из " + total : code === "en" ? index + " of " + total : index + " de " + total;
  }
  if (code === "ru") return kind === "previous" ? "Предыдущее фото" : kind === "next" ? "Следующее фото" : "Фото " + index + " из " + total;
  if (code === "en") return kind === "previous" ? "Previous photo" : kind === "next" ? "Next photo" : "Photo " + index + " of " + total;
  return kind === "previous" ? "Foto anterior" : kind === "next" ? "Próxima foto" : "Foto " + index + " de " + total;
}
/* Every photo says what it shows, even where the text beside it already does:
 * an empty alt is right for a screen reader next to a captioned card, but Bing
 * Site Scan reports it as missing (81 of 100 scanned pages, 2026-10-11), and
 * image search has nothing else to read. */
function photoAlt(r) {
  // Source addresses often end in a comma ("N. 2357,"); it must not dangle before the dash.
  var subject = title(r[C.end] || r[C.tipo] || t("lot.fallback")).replace(/[\s,;.\-–—]+$/, "");
  var place = title(r[C.bairro] || city.nome);
  return subject + " — " + place;
}
function galleryAlt(r, index, total) {
  return photoAlt(r) + ", " + galleryText("count", index, total);
}
function lotGallery(r) {
  var photos = lotPhotos(r);
  if (!photos.length) return "";
  var total = photos.length, label = galleryText("count", 1, total);
  var html = '<section class="lot-gallery" data-gallery data-gallery-total="' + total +
    '" role="region" tabindex="0" aria-label="' + esc(t("lot.gallery.label", null, "Property photos")) + '">' +
    '<div class="gallery-hero"><img class="shot" data-gallery-hero src="' + esc(photos[0]) +
    '" alt="' + esc(galleryAlt(r, 1, total)) + '" decoding="async" fetchpriority="high" width="640" height="480"' +
    ' onerror="this.style.display=\'none\'">' +
    '<span class="gallery-count" data-gallery-count aria-live="polite">' + esc(label) + "</span></div>";
  if (total > 1) {
    html += '<div class="gallery-controls">' +
      '<button type="button" class="gallery-control" data-gallery-prev aria-label="' + esc(galleryText("previous", 1, total)) + '" disabled>‹</button>' +
      '<span class="gallery-hint">' + esc(galleryText("count", 1, total)) + '</span>' +
      '<button type="button" class="gallery-control" data-gallery-next aria-label="' + esc(galleryText("next", 2, total)) + '">›</button>' +
      '</div><div class="gallery-thumbs" role="list" aria-label="' + esc(t("lot.gallery.label", null, "Property photos")) + '">';
    photos.forEach(function (url, i) {
      html += '<button type="button" class="gallery-thumb" data-gallery-index="' + i +
        '" data-gallery-alt="' + esc(galleryAlt(r, i + 1, total)) +
        '" aria-label="' + esc(galleryText("photo", i + 1, total)) + '" aria-current="' + (i === 0 ? "true" : "false") + '">' +
        '<img src="' + esc(url) + '" alt="' + esc(galleryAlt(r, i + 1, total)) + '" decoding="async"' + (i ? ' loading="lazy"' : '') +
        ' width="88" height="66" onerror="this.style.display=\'none\'">' +
        '</button>';
    });
    html += "</div>";
  }
  return html + "</section>";
}

/* ---- colour ---------------------------------------------------- */

/* Colour answers the only question the map is for: is there anything to catch
 * here. That is the *share* of lots opening below the going hammer, not the
 * median margin — by median almost every district in Rio is dear, which paints
 * the whole city one shade of red and hides the districts where a third of the
 * lots are genuinely cheap. The count of those lots rides in the label, so the
 * number and the colour always say the same thing.
 *
 * The pivot sits at 30%: near the city-wide share, so an area reads as better
 * or worse than its city rather than better or worse than nothing. */
/* A class, not a colour.
 *
 * These fills used to be mixed in JavaScript from whatever the stylesheet said
 * at the moment of drawing. That works while the page is drawn in the reader's
 * own browser and breaks the instant it is drawn once, at build time, and
 * shipped flat: the colours of whichever theme the build happened to run under
 * would be baked into the file, and every reader on the other theme would get
 * a map painted for the wrong one.
 *
 * Seven steps either side of the pivot is more than the eye separates anyway,
 * and the markup gets smaller for it. Step 0 stays deliberately tinted rather
 * than pale — an area sitting exactly on the pivot must not come out the
 * colour of "no data", or the map tells the reader nothing while looking like
 * it had. */
var TINTS = 6;

function tint(share, count) {
  if (share == null || !count) return "q-none";
  var k = Math.max(-1, Math.min(1, (share - 0.3) / 0.2));
  var step = Math.round(Math.abs(k) * TINTS);
  return (k > 0 ? "q-up-" : "q-dn-") + step;
}

/* ---- the map --------------------------------------------------- */

/* The union of the boxes we are about to paint. São Paulo traces all the way
 * down to Marsilac, where no lot has ever come up for auction; framing the
 * whole outline spent 40% of a phone screen on empty grey. The ghost layer
 * still draws the rest, so the city keeps its shape at the edges. */
function frame(keys) {
  var at = city.shapes.at, box = null;
  keys.forEach(function (k) {
    var bx = at[k];
    if (!bx) return;
    box = box
      ? [Math.min(box[0], bx[2]), Math.min(box[1], bx[3]),
         Math.max(box[2], bx[4]), Math.max(box[3], bx[5])]
      : [bx[2], bx[3], bx[4], bx[5]];
  });
  return box;
}

function viewBox(box, pad) {
  var w = box[2] - box[0], h = box[3] - box[1];
  var p = pad * Math.max(w, h);
  return [box[0] - p, box[1] - p, w + 2 * p, h + 2 * p];
}

/* `cells` carry a `key` into the outline store plus the numbers to paint with.
 * Anything without an outline is simply not drawn — its lots are still in the
 * list below, which is where the map's coverage gap is admitted, not hidden. */
function drawMap(cells, opts) {
  var sh = city.shapes;
  if (!sh) return "";
  var vb = viewBox(opts.box || sh.box, opts.pad == null ? 0.02 : opts.pad);
  var fs = vb[2] / 34;
  var out = ['<svg class="map shapes" viewBox="' + vb.join(" ") +
    (opts.cover ? '" preserveAspectRatio="xMidYMid slice' : "") +
    '" role="group" aria-label="' + esc(opts.aria) + '">'];

  // Every area we can draw, in the sunk colour, so the painted ones read as
  // part of a city rather than floating in the dark.
  var ghost = [];
  Object.keys(sh.d).forEach(function (k) { ghost.push(sh.d[k]); });
  out.push('<path class="ghost" d="' + ghost.join("") +
    '" stroke-width="' + (vb[2] / 900) + '"/>');

  var labels = [];
  cells.forEach(function (c) {
    var d = sh.d[c.key];
    if (!d) return;
    // A real anchor, not a scripted <g>: on a static page the map has to work
    // before any JavaScript does, and a link is also something a crawler
    // follows into the district pages that carry the site's whole argument.
    out.push('<a class="cell' + (c.key === opts.active ? " on" : "") +
      '" href="' + esc(c.go) + '" aria-label="' + esc(c.aria) +
      '"><path class="area ' + tint(c.share, c.rel) + '" d="' + d +
      '" stroke-width="' + (vb[2] / 700) + '"/></a>');
    var at = sh.at[c.key];
    if (at) labels.push({ w: at[4] - at[2], x: at[0], y: at[1], s: areaName(c.key) });
  });

  // Cap the count as well as the size: a city of 150 areas will happily pass a
  // dozen names that individually fit and collectively are a hedge.
  labels = labels.filter(function (l) { return l.w >= l.s.length * fs * 0.46; });
  if (opts.cover) {
    // The banner is one frame shown through two very different windows, and
    // `slice` crops whichever axis has slack. A desktop banner is far wider
    // than the frame, so it keeps the full width and loses top and bottom; a
    // phone card is nearly square, so it keeps the full height and loses the
    // sides. A name near a cropped edge renders decapitated, and no label
    // beats half a label — so names outside the *desktop* safe area are
    // dropped outright, and those outside the much narrower *phone* one are
    // marked `wide` and hidden by the stylesheet below 900px.
    var cx = vb[0] + vb[2] / 2, cy = vb[1] + vb[3] / 2;
    labels = labels.filter(function (l) {
      if (Math.abs(l.y - cy) >= vb[3] * 0.27) return false;
      l.wide = Math.abs(l.x - cx) >= vb[2] * 0.17;
      return Math.abs(l.x - cx) < vb[2] * 0.44;
    });
  }
  labels.sort(function (x, y) { return y.w - x.w; });
  labels.slice(0, 11).forEach(function (l) {
    out.push('<text class="lbl' + (l.wide ? " wide" : "") + '" x="' + l.x +
      '" y="' + (l.y + fs * 0.34) +
      '" font-size="' + fs.toFixed(2) +
      '" stroke-width="' + (fs * 0.22).toFixed(2) +
      '">' + esc(l.s) + "</text>");
  });
  out.push("</svg>");
  return out.join("");
}

/* Where the outlines came from, in the city's own words. `source` is a key,
 * not a sentence: the build knows which of three very different things it
 * traced, and the page says which one in the reader's language. */
function mapSource() {
  return t(city.shapes.source) +
    (city.shapes.exact ? t("map.legend.exact") : t("map.legend.inferred"));
}

function legend() {
  var mo = marketOnly();
  return '<div class="legend">' +
    (mo ? "" :
      '<span class="sw"><i class="q-up-6"></i>' + t("map.legend.good") + "</span>" +
      '<span class="sw"><i class="q-dn-6"></i>' + t("map.legend.bad") + "</span>" +
      '<span class="sw"><i class="q-none"></i>' + t("map.legend.none") + "</span>") +
    '<span class="sw wide">' + t(mo ? "map.legend.note.market" : "map.legend.note",
      { source: mapSource() }) + "</span>" +
    "</div>";
}

/* ---- aggregation ----------------------------------------------- */

function median(a) {
  if (!a.length) return null;
  var s = a.slice().sort(function (x, y) { return x - y; });
  var h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}

var DEFAULT_CITY = D.cities.filter(function (c) { return c.slug === "sao-paulo-sp"; })[0] || D.cities[0];
var city = DEFAULT_CITY;
var byArea = {};
var historyByArea = {};
var slugToKey = { fwd: {}, rev: {} };
var streetBySlug = {};
var lotById = {};
var lotBySlug = {};
var streetCodeByLotId = {};
var lotsByStreet = {};
var lotsByArea = {};
var lotsByCity = [];
D.cities.forEach(refreshStats);

/* Which area a lot sits in is decided at build time by its coordinates, not by
 * its address text: the auction feeds write GUAIANAZES where São Paulo writes
 * GUAIANASES, and most of that city's lots name a street-level neighbourhood
 * no boundary file has heard of. The name is a fallback for anything the
 * raster could not place. */
/* Which district page a lot belongs on, or nothing.
 *
 * The raster answers first, because it knows what is under a coordinate. Where
 * it could not place the lot, the registry's own spelling stands in — and that
 * spelling is not always a district the map has heard of. Linking to one anyway
 * published a district URL that quietly rendered the city page underneath it,
 * which is the one duplicate this site had left. */
function areaOf(r) {
  var sh = city.shapes;
  var of = sh && sh.of;
  var k = (of && of[String(r[C.id])]) || normKey(r[C.bairro]);
  return sh && sh.nice[k] ? k : null;
}
function areaName(key) {
  var sh = city.shapes;
  return (sh && sh.nice[key]) || title(key);
}
function lots(n) { return num(n) + " " + plur("unit.lot", n); }

function indexCity(c) {
  caixaObservations = null;
  relatedLotCache = {};
  relatedPlaceCache = {};
  relatedCandidates = {};
  streetCodeByLotId = {};
  lotsByStreet = {};
  lotsByArea = {};
  lotsByCity = [];
  city = c;
  byArea = {};
  historyByArea = {};
  lotById = {};
  lotBySlug = {};
  delete duplicateContentLotIdsByCity[String(c.slug || "")];
  refreshStats(c);
  var streets = (c.streets || {}).d || {};
  // A street URL is a promise.  Do not use a row merely because its text
  // resembles an address: the matching street must have one unambiguous,
  // published route in this city's catalogue.
  streetBySlug = {};
  Object.keys(streets).forEach(function (code) {
    var slug = streets[code] && streets[code].slug;
    if (!slug) return;
    if (Object.prototype.hasOwnProperty.call(streetBySlug, slug)) {
      streetBySlug[slug] = null; // Colliding slugs cannot safely be linked.
    } else {
      streetBySlug[slug] = code;
    }
  });
  var streetCodes = Object.keys(streets).filter(publishedStreetCode).sort(function (a, b) {
    return String(c.streets.d[b].name || "").length - String(c.streets.d[a].name || "").length;
  });
  c.rows.forEach(function (r) {
    lotById[String(r[C.id])] = r;
    lotBySlug[lotSlug(r)] = r;
    lotsByCity.push(r);
    var id = String(r[C.id]), street = matchedStreetCode(r[C.end], streetCodes);
    streetCodeByLotId[id] = street;
    if (street) (lotsByStreet[street] = lotsByStreet[street] || []).push(r);
    var k = areaOf(r), place = { area: k || normKey(r[C.bairro]), street: street };
    if (place.area) (lotsByArea[place.area] = lotsByArea[place.area] || []).push(r);
    var target = isCurrent(r) ? byArea : historyByArea;
    if (k) (target[k] = target[k] || []).push(r);
  });
  // Both directions: the URL carries a slug, the data is keyed by the raster
  // key, and a reader arriving from outside has only the slug.  The reverse
  // map above deliberately omits ambiguous slugs.
  slugToKey = { fwd: {}, rev: {} };
  var nice = (c.shapes || {}).nice || {};
  Object.keys(nice).forEach(function (k) {
    var sl = slugify(nice[k]);
    // Two areas that flatten to the same slug would silently share a page.
    if (slugToKey.fwd[sl] && slugToKey.fwd[sl] !== k) sl = sl + "-" + slugify(k).slice(0, 6);
    slugToKey.fwd[sl] = k;
    slugToKey.rev[k] = sl;
  });
  buildRelatedGroups();
  countLotTitles(c);
}

function publishedStreetCode(code) {
  var st = city.streets && city.streets.d && city.streets.d[code];
  return !!(st && st.name && st.slug && streetBySlug[st.slug] === code);
}

/* An address can name a road and then continue with a building name.  That is
 * not enough to call it the catalogue street: after the exact street name we
 * require a conventional house/unit marker or a number.  This consciously
 * leaves some rows unlinked rather than connecting a reader to the wrong Rua.
 */
function certainStreetTail(value) {
  var tail = String(value || "").replace(/^[\s,;:/.-]+/, "");
  return !tail || /^\d/.test(tail) ||
    /^(?:N(?:[.\s]|$)|NO(?:[.\s]|$)|NUM(?:[.\s]|$)|NUMERO\b|S\s*\/?\s*N\b|SN\b|KM\b|LOTE\b|LT\b|QUADRA\b|QD\b|CASA\b|AP(?:T)?\b|BLOCO\b|BL\b|ED(?:IFICIO)?\b)/.test(tail);
}

function streetAddressMatches(address, streetName) {
  var text = normKey(address), name = normKey(streetName);
  if (!text || !name || text.indexOf(name) !== 0) return false;
  if (text === name) return true;
  var boundary = text.charAt(name.length);
  return /[\s,;:/.-]/.test(boundary) && certainStreetTail(text.slice(name.length));
}

function matchedStreetCode(address, codes) {
  if (!address) return null;
  for (var i = 0; i < codes.length; i++) {
    var code = codes[i], st = city.streets.d[code];
    if (st && streetAddressMatches(address, st.name)) return code;
  }
  return null;
}

function areaStat(key) {
  var rs = byArea[key] || [];
  var rel = rs.filter(reliable);
  var below = rel.filter(function (r) { return r[C.margin] > 0; }).length;
  return {
    key: key, n: rs.length, rel: rel.length, below: below,
    share: rel.length ? below / rel.length : null,
    margin: median(rel.map(function (r) { return r[C.margin]; })),
    rows: rs,
  };
}

/* Every area the map knows, not only the ones with a lot open today.
 *
 * An auction district empties out in weeks; a district does not. The page that
 * survives its own inventory is the one that carries what the district is
 * worth — and the largest competitor keeps a district page alive with zero
 * lots for exactly this reason, while the one that publishes only lots is
 * watching 36 530 URLs decay. */
function allAreas() {
  var keys = Object.keys((city.shapes || {}).d || {});
  Object.keys(byArea).forEach(function (k) {
    if (keys.indexOf(k) === -1) keys.push(k);
  });
  return keys.map(areaStat);
}

/* ---- city switching -------------------------------------------- */

/* The public home starts at São Paulo. Approximate network selection for the
 * flat home page lives in parts/geo.js; routes never infer or replace a city. */
function guessCity() {
  return DEFAULT_CITY;
}

/* Anchors, not buttons. Another city is another page, and a page is something
 * a reader can open in a new tab and a crawler can follow — a scripted button
 * is neither. */
function citySub(c) {
  return marketOnly(c)
    ? t("city.pick.sub.market", { lots: lots(c.stats.lots), deals: num(c.stats.paid_deals) })
    : t("city.pick.sub", { lots: lots(c.stats.lots), below: num(c.stats.below) });
}

function cityOrder(first) {
  return D.cities.slice().sort(function (a, b) {
    return (a.slug === first.slug ? -1 : b.slug === first.slug ? 1 : 0);
  });
}

/* The country verdict list is evidence-ranked, independently of the header
 * and current-city controls. Cities without a reliable sample stay in the
 * quiet coverage line below it. */
function homeMeasuredCityOrder() {
  return D.cities.filter(function (c) {
    return !marketOnly(c) && c.stats.reliable > 0;
  }).sort(function (a, b) {
    var shareA = a.stats.below / a.stats.reliable;
    var shareB = b.stats.below / b.stats.reliable;
    if (shareA !== shareB) return shareB - shareA;
    if (a.stats.reliable !== b.stats.reliable) return b.stats.reliable - a.stats.reliable;
    var nameA = String(a.nome || a.slug), nameB = String(b.nome || b.slug);
    if (nameA !== nameB) return nameA < nameB ? -1 : 1;
    return a.slug === b.slug ? 0 : a.slug < b.slug ? -1 : 1;
  });
}

function cityList(kind) {
  return cityOrder(DEFAULT_CITY).map(function (c) {
    var on = c.slug === city.slug;
    // cityBase, not the raw slug: two spellings of one city would become
    // two pages saying the same thing.
    var url = esc(cityBase(c));
    if (kind === "strip") {
      return '<a class="cbtn' + (on ? " on" : "") + '" href="' + url +
        '" data-city="' + esc(c.slug) + '"><b>' + esc(c.nome) + "</b><span>" +
        lots(c.stats.lots) + "</span></a>";
    }
    return '<a class="mi' + (on ? " on" : "") + '" href="' + url +
      '" data-city="' + esc(c.slug) + '" role="option" aria-selected="' + on +
      '"><span class="mn">' + esc(c.nome) + '</span><span class="ms">' +
      citySub(c) + "</span></a>";
  }).join("");
}

/* The header carries the list too, because a district or a lot page has no
 * room for the strip and should still be one tap from another city. */
/* The header's copy of the list is painted by parts/chrome.js, from a small
 * blob the build writes — a static page has no dataset to build it from. This
 * only hands it the shape it expects. */
function paintPick() {
  window.__HERE__ = { city: city.slug };
  window.__CITIES__ = cityOrder(DEFAULT_CITY).map(function (c) {
    return {
      slug: c.slug, uf: c.uf, cslug: c.cslug, nome: c.nome,
      sub: strip(citySub(c)),
    };
  });
  if (window.CHROME) window.CHROME.boot();
}

function strip(html) { return String(html).replace(/<[^>]+>/g, ""); }

/* The anchor navigates by itself; this only records where the reader went, so
 * the next bare visit opens on the same city. */
function wireCity(root) {
  [].forEach.call(root.querySelectorAll("[data-city]"), function (a) {
    a.addEventListener("click", function () {
      try { localStorage.setItem("city", a.dataset.city); } catch (e) { /* private mode */ }
    });
  });
}

/* ---- screens --------------------------------------------------- */

/* The country page, and the only one that is not about a city.
 *
 * It exists because "/" is where a link from anywhere else lands, and because
 * the argument this site makes is national even though the data is not yet:
 * the discount every platform prints is measured against a bank appraisal, and
 * a bank appraisal is a number nobody paid. Everything below is recomputed
 * across all cities rather than borrowed from whichever one the reader was
 * last in — a country page showing Rio's median would be a lie told by a
 * cache. */
function homeMap(main) {
  // The country page opens on the product, not on prose: every city we cover,
  // full width and first — a visitor must see in one glance what exists — and
  // the default city's own map beside them. The default is the biggest city;
  // its page is one tap away and the header menu switches to any other.
  if (city.slug !== main.slug) indexCity(main);
  var areas = allAreas().filter(function (a) { return city.shapes && city.shapes.d[a.key]; });
  var cells = areas.map(function (a) {
    return {
      key: a.key, share: a.share, rel: a.rel, go: href("/a/" + encodeURIComponent(a.key)),
      aria: t("city.area.aria", { name: areaName(a.key), lots: lots(a.n), below: a.below }),
    };
  });
  return cells.length ? '<div class="mapcard home-city-fragment" data-home-city="' + esc(main.slug) + '">' +
    '<div class="maphead"><span class="t">' + esc(main.nome) + " · " +
      t("city.map.tap", { n: cells.length, unit: plur("unit." + city.shapes.unit, cells.length) }) + "</span></div>" +
    drawMap(cells, { aria: t("map.aria.city", { city: main.nome }), box: frame(cells.map(function (c) { return c.key; })), pad: 0.07 }) +
    legend() + '<a class="cta" href="' + esc(cityBase(main)) + '">' +
      t("home.city.open", { city: esc(main.nome) }) + "</a></div>" : "";
}

function homeNewLots() {
  var links = D.cities.map(function (c) {
    var n = newCaixaRows(c).length;
    return n ? '<a href="' + esc(cityBase(c)) + '#novos">' + esc(c.nome) + "</a> " + b(num(n)) : "";
  }).filter(Boolean);
  return links.length
    ? '<p class="foot new-lots">' + t("home.new", { days: NEW_LOT_DAYS, links: links.join(" · ") }) + "</p>"
    : "";
}

function screenHome() {
  var n = national();
  var main = DEFAULT_CITY;
  var featured = homeMap(main);
  var measuredCities = homeMeasuredCityOrder();
  var quietCities = D.cities.filter(function (c) {
    return measuredCities.indexOf(c) === -1;
  });
  return '' +
    '<section class="hero home">' +
      '<p class="kicker"><i></i>' + t("brand.kicker") +
        b(t("brand.kicker.free")) + "</p>" +
      "<h1>" + t("home.h1", { br: '<span class="mark">' + t("home.br") + "</span>" }) + "</h1>" +
      '<p class="lede">' + t("home.lede") + "</p>" + inventoryNotice() + homeNewLots() +
    "</section>" +

    // Only cities with a measured verdict get a slot here: the page's promise
    // is the real discount, and a row answering "no estimate" to that promise
    // sells weakness. The market-only cities keep their pages and their place
    // in the header menu; on the front they are one quiet line, which is what
    // "we hold their deals but not their verdicts yet" actually merits.
    '<section class="sec"><div class="sechead"><h2>' + t("home.cities.h2") +
      '</h2><span class="n">' + t("home.cities.note") + "</span></div>" +
      '<div class="rowlist">' +
        measuredCities.map(cityRow).join("") +
      "</div>" +
      (quietCities.length
        ? '<p class="foot" style="margin-top:10px">' + t("home.more", {
            links: quietCities.map(function (c) {
              return '<a href="' + esc(cityBase(c)) + '">' + esc(c.nome) + "</a>";
            }).join(" · "),
          }) + "</p>"
        : "") +
    "</section>" +

    (featured ? '<div class="side"><div id="home-city-fragment">' + featured + '</div><p class="foot" id="geo-note" aria-live="polite"></p>' +

    catchCard(n) +

    '<div class="tiles">' +
      tile(n.lots, plur("unit.lot", n.lots)) +
      tile(n.deals, plur("city.tile.deals", n.deals)) +
      tile(n.below, t("city.tile.below")) +
    "</div>" +
    "</div>" : "") +

    '<section class="sec"><div class="sechead"><h2>' + t("home.why.h2") + "</h2></div>" +
      '<p class="lede">' + t("home.why.p", { deals: b(num(n.deals)) }) + "</p>" +
      '<p class="foot" style="margin-top:10px">' + t("home.method", {
        links: D.cities.map(function (c) {
          return '<a href="' + esc(cityBase(c) + SEG.honest + "/") + '">' +
            esc(c.nome) + "</a>";
        }).join(" · "),
      }) + "</p>" +
      (studyHref() ? '<p class="foot" style="margin-top:6px">' + t("home.study", {
        n: b(esc(num(auctionStudy().building.n))), link: studyLink(esc(t("study.link"))),
      }) + "</p>" : "") +
    "</section>" +

    guidesBlock() +

    '<p class="foot">' + footNote() + "</p>" + langbar();
}

/* Not a dead end: a lot page that has gone is exactly where a reader arrives
 * from an old link, and the cities are the one thing that never moves. Written
 * as a route like any other so it is drawn by the same code and translated by
 * the same catalogue; the build files it at /404.html, where every static host
 * looks for it. */
function screenNotFound() {
  return '' +
    '<section class="hero">' +
      "<h1>" + t("nf.h1") + "</h1>" +
      '<p class="lede">' + t("nf.p") + "</p>" +
    "</section>" +
    '<section class="sec"><div class="sechead"><h2>' + t("home.cities.h2") + "</h2></div>" +
      '<div class="rowlist">' + D.cities.map(cityRow).join("") + "</div>" +
    "</section>" +
    '<p class="foot">' + footNote() + "</p>" + langbar();
}

/* What was actually paid in this district, from the town hall's own register.
 *
 * This is the block that makes a district page worth having when it holds no
 * lots at all — and 44 of them do. Without it those pages are a name, a map and
 * a search term, which is the definition of a doorway; with it they carry a
 * number about the district itself that nobody else publishes at this
 * granularity. The portals know what sellers ask. The auction houses know what
 * a bank appraised. Only the ITBI knows what someone paid.
 *
 * The comparison is to the same city in the same year, never to another year:
 * the register is nominal back to 2011, so a series would measure inflation as
 * much as property. */
function marketCard(key) {
  var mk = city.market;
  if (!mk || !mk.d) return "";
  var d = mk.d[key];
  if (!d) return "";
  var lines = [];
  if (d.f) lines.push(mktLine("flat", d.f, mk.city.flat));
  if (d.h) lines.push(mktLine("house", d.h, mk.city.house));
  if (d.r) lines.push(mktLine("res", d.r, mk.city.res));
  if (!lines.length) return "";
  return '<section class="mkt"><div class="sechead"><h2>' +
      t("mkt.h2") +
      '</h2><span class="n">' + t("mkt.year", { year: mk.year }) + "</span></div>" +
    lines.join("") +
    '<p class="foot">' + t("mkt.note") +
      (mk.basis === "base_value" ? " " + t("mkt.note.base") : "") + "</p></section>";
}

/* A map or an undated asking-price hint alone does not make an empty district
 * useful for indexing. Historical ITBI remains useful when year and sample
 * are present; its age does not turn it into an empty page. */
function hasAreaMarket(key) {
  var mk = city.market || {}, d = (mk.d || {})[key] || {};
  return /^\d{4}$/.test(String(mk.year || "")) && Number(mk.year) <= Number(dateReference.slice(0, 4)) &&
    [d.f, d.h, d.r].some(function (x) { return x && x[0] > 0 && x[1] > 0; });
}

function emptyAreaText(key) {
  var text = t("seo.area.empty") + " ";
  if ((historyByArea[key] || []).length) return text + t("archive.area.notice");
  return text + (hasAreaMarket(key)
    ? t("seo.area.history") : t("seo.area.nohistory"));
}

function mktLine(kind, own, base) {
  var value = own[0], n = own[1];
  var rel = base ? Math.round(100 * (value / base - 1)) : null;
  return '<div class="mrow">' +
    // Three short lines rather than one crowded one. At 390px the label, the
    // price, the unit and the comparison were four things competing for one
    // row, and the comparison — the only one that needs no arithmetic from the
    // reader — was the one that got clipped.
    '<div class="mtop"><span class="lab">' + t("mkt.kind." + kind) + "</span>" +
      '<span class="grow"></span>' +
      // A neutral pill on purpose. Everywhere else on this site a green pill
      // means "cheaper than the hammer", a verdict about one lot; this is the
      // price level of a whole district, and Leblon being dear is not bad
      // news, it is Leblon.
      (rel === null ? "" : '<span class="pill mute">' +
        t("mkt.vs", { pct: (rel > 0 ? "+" : rel < 0 ? "\u2212" : "") + Math.abs(rel) + "%" }) +
        "</span>") +
    "</div>" +
    '<div class="mval"><b>' + money(value) + '</b><span class="u">' +
      t("mkt.per") + "</span></div>" +
    '<div class="msub">' + t("mkt.deals", { n: num(n) }) + "</div></div>";
}

/* One street, one number. The page exists because the register is street-level
 * and nobody else publishes at that grain: "quanto custa na rua X" has an
 * answer and no competition for it. Same bar as districts — twelve deeds in
 * the last full year or no number — and the comparison is the street's own
 * district in the same year, because the register is nominal and any series
 * would measure inflation. */
function screenStreet(code) {
  var st = city.streets.d[code];
  var year = city.streets.year;
  var dk = st.bairro;
  var mk = city.market && city.market.d ? city.market.d[dk] : null;
  var lines = [];
  if (st.f) lines.push(streetLine("flat", st.f, mk && mk.f ? mk.f[0] : null));
  if (st.h) lines.push(streetLine("house", st.h, mk && mk.h ? mk.h[0] : null));
  return '' +
    '<div class="hero">' + back(href("/a/" + encodeURIComponent(dk)), areaName(dk)) +
      "<h1>" + esc(title(st.name)) + "</h1>" +
      '<p class="lede">' + t("street.lede", {
        district: link("/a/" + encodeURIComponent(dk), esc(areaName(dk))),
        year: year,
      }) + "</p></div>" +
    '<section class="mkt"><div class="sechead"><h2>' + t("mkt.h2") +
      '</h2><span class="n">' + t("mkt.year", { year: year }) + "</span></div>" +
      lines.join("") +
      '<p class="foot">' + t("street.note") + "</p></section>" +
    (st.bairros.length > 1 ? '<p class="foot">' + t("street.spans", {
      list: st.bairros.map(function (k) {
        return link("/a/" + encodeURIComponent(k), esc(areaName(k)));
      }).join(" · "),
    }) + "</p>" : "") +
    scopeDossier(lotsByStreet[code] || []) +
    localProfileBlock("street", code) +
    marketAvailabilityNote(lotsByStreet[code] || []) +
    streetLotLists(code) +
    otherStreets(code) +
    footer();
}

/* Up to eight other streets of the same district with a page of their own,
 * taken from a ring around this street's position in the district list: 486
 * of 594 street pages were reachable from one district page and nothing
 * else. Rotating spreads the links so each street is named by its
 * neighbours, not only by the district. */
var OTHER_STREET_LIMIT = 8;
function otherStreets(code) {
  var sts = city.streets, st = sts && sts.d ? sts.d[code] : null;
  if (!st || !sts.by || !sts.by[st.bairro]) return "";
  var codes = sts.by[st.bairro].filter(publishedStreetCode);
  var at = codes.indexOf(code), picked = [];
  for (var step = 1; step < codes.length && picked.length < OTHER_STREET_LIMIT; step++) {
    var other = codes[(Math.max(at, 0) + step) % codes.length];
    if (other !== code && picked.indexOf(other) < 0) picked.push(other);
  }
  if (!picked.length) return "";
  return '<section class="sec other-streets" aria-labelledby="other-streets-title"><div class="sechead"><h2 id="other-streets-title">' +
    esc(t("street.others.h2", { district: areaName(st.bairro) })) +
    '</h2><span class="n">' + t("mkt.year", { year: sts.year }) + "</span></div>" +
    '<div class="rowlist">' + picked.map(streetRow).join("") + "</div></section>";
}

/* A street statistic and its current inventory answer different questions.
 * The former comes from deeds; the latter is the published catalogue, split
 * so a removed offer is never presented as still available. */
function streetLotLists(code) {
  var rows = lotsByStreet[code] || [];
  var current = rows.filter(function (r) { return isCurrent(r); });
  var archived = rows.filter(function (r) { return !isCurrent(r); });
  function section(key, items) {
    if (!items.length) return "";
    return '<section class="sec street-lots"><div class="sechead"><h2>' +
      esc(t(key)) + '</h2><span class="n">' + esc(num(items.length)) +
      '</span></div><div class="rowlist">' + items.map(lotRow).join("") + "</div></section>";
  }
  return section("street.lots.current", current) + section("street.lots.archive", archived);
}

function streetLine(kind, own, base) {
  var rel = base ? Math.round(100 * (own[0] / base - 1)) : null;
  return '<div class="mrow">' +
    '<div class="mtop"><span class="lab">' + t("mkt.kind." + kind) + "</span>" +
      '<span class="grow"></span>' +
      (rel === null ? "" : '<span class="pill mute">' +
        t("street.vs", { pct: (rel > 0 ? "+" : rel < 0 ? "\u2212" : "") + Math.abs(rel) + "%" }) +
        "</span>") + "</div>" +
    '<div class="mval"><b>' + money(own[0]) + '</b><span class="u">' +
      t("mkt.per") + "</span></div>" +
    '<div class="msub">' + t("mkt.deals", { n: num(own[1]) }) + "</div></div>";
}

/* The district's streets, ranked by how much actually changed hands. Every
 * street page is discovered through this list — the walk follows links, so a
 * street that is on no list is a page that does not exist. */
function streetRow(code) {
  var st = city.streets.d[code];
  var main = st.f || st.h;
  return '<a class="row" href="' + href("/r/" + encodeURIComponent(code)) + '">' +
    '<div class="r1"><span class="nm">' + esc(title(st.name)) + "</span>" +
      (main ? '<span class="pill mute">' + money(main[0]) + "/" + t("unit.m2") + "</span>" : "") + "</div>" +
    '<div class="sub">' + t("mkt.deals", { n: num((st.f ? st.f[1] : 0) + (st.h ? st.h[1] : 0)) }) +
    "</div></a>";
}

/* The city page's own street list. Street pages carry the deed price per m2
 * and are the second-best source of search impressions after lots, yet until
 * Oct 2026 nothing the crawler still visits (home, city) linked to them: they
 * were three clicks deep and 0 of 25 sampled had been crawled. Only streets
 * with deed evidence (streetSeoEligible) are listed, most recorded sales
 * first; the "fewer, stronger pages" experiment makes them noindex but keeps
 * these links (streetIndexable). */
var CITY_STREET_LIMIT = 50;
function cityStreets() {
  var sts = city.streets;
  if (!sts || !sts.d) return "";
  function deals(code) {
    var st = sts.d[code];
    return (st.f ? Number(st.f[1]) || 0 : 0) + (st.h ? Number(st.h[1]) || 0 : 0);
  }
  var codes = Object.keys(sts.d).filter(function (code) {
    return publishedStreetCode(code) && streetSeoEligible(code);
  }).sort(function (x, y) { return deals(y) - deals(x) || (x < y ? -1 : x > y ? 1 : 0); });
  if (!codes.length) return "";
  return '<section class="sec city-streets" aria-labelledby="city-streets-title"><div class="sechead">' +
    '<h2 id="city-streets-title">' + esc(t("city.streets.h2")) + '</h2><span class="n">' +
    t("mkt.year", { year: sts.year }) + "</span></div>" +
    '<div class="rowlist">' + codes.slice(0, CITY_STREET_LIMIT).map(streetRow).join("") + "</div></section>";
}

function streetList(key) {
  var sts = city.streets;
  if (!sts || !sts.by || !sts.by[key]) return "";
  var rows = sts.by[key].map(streetRow);
  return '<section class="sec"><div class="sechead"><h2>' + t("street.list.h2") +
    '</h2><span class="n">' + t("mkt.year", { year: sts.year }) + "</span></div>" +
    '<div class="rowlist">' + rows.join("") + "</div></section>";
}

/* The second price tag: what a flat here costs to keep, per month. A R$300k
 * lot with a R$1,800 condominium is a different deal from the same lot at
 * R$400, and no auction platform prints this next to its discounts. Listings
 * are a fair source for this one number — the fee is a fact about the
 * building, not a seller's position — and the copy says so out loud. */
function upkeepCard(key) {
  var up = city.upkeep;
  if (!up || !up.d) return "";
  var own = up.d[key];
  if (!own) return "";
  var rel = up.city ? Math.round(100 * (own[0] / up.city - 1)) : null;
  return '<section class="mkt"><div class="sechead"><h2>' + t("cost.h2") +
      '</h2><span class="n">' + t("cost.note.head") + "</span></div>" +
    '<div class="mrow">' +
      '<div class="mtop"><span class="lab">' + t("cost.condo") + "</span>" +
        '<span class="grow"></span>' +
        (rel === null ? "" : '<span class="pill mute">' +
          t("mkt.vs", { pct: (rel > 0 ? "+" : rel < 0 ? "\u2212" : "") + Math.abs(rel) + "%" }) +
          "</span>") + "</div>" +
      '<div class="mval"><b>' + money(own[0]) + '</b><span class="u">' +
        t("cost.per") + "</span></div>" +
      '<div class="msub">' + t("cost.ads", { n: num(own[1]) }) + "</div></div>" +
    '<p class="foot">' + t("cost.note") + "</p></section>";
}

/* Same shape as a district row, because it answers the same question one level
 * up: how much of this place is actually below the hammer. */
function cityRow(c) {
  var s = c.stats;
  var share = s.reliable ? s.below / s.reliable : null;
  var has = share != null;
  return '<a class="row" href="' + esc(cityBase(c)) + '" data-city="' + esc(c.slug) + '">' +
    '<div class="r1"><span class="nm">' + esc(c.nome) + "</span>" +
    (has ? '<span class="pill ' + (share >= 0.3 ? "good" : "bad") + '">' +
             t("area.row.pill", { below: s.below, rel: s.reliable }) + "</span>"
         : '<span class="pill mute">' +
             t(marketOnly(c) ? "city.row.market" : "area.row.nodata") + "</span>") + "</div>" +
    '<div class="sub">' + citySub(c) + "</div>" +
    (has ? '<div class="bar"><i class="' + (share >= 0.3 ? "up" : "dn") +
      '" style="width:' + Math.round(100 * share) + '%"></i></div>' : "") + "</a>";
}

/* Every number on the country page, from every row we have. Cheap enough to do
 * on the fly — the whole dataset is already in memory, and doing it here means
 * a fourth city changes the front page by existing, not by being added to a
 * constant. */
function national() {
  var rel = [], n = { lots: 0, deals: 0, listings: 0 };
  D.cities.forEach(function (c) {
    n.lots += c.stats.lots || 0;
    n.deals += c.stats.paid_deals || 0;
    n.listings += c.stats.listings || 0;
    currentRows(c).forEach(function (r) { if (reliable(r)) rel.push(r); });
  });
  var loud = rel.filter(function (r) { return (r[C.promised] || 0) >= 45; });
  var promised = rel.map(function (r) { return r[C.promised]; })
    .filter(function (x) { return x != null; });
  n.reliable = rel.length;
  n.below = rel.filter(function (r) { return r[C.margin] > 0; }).length;
  n.promised_med = promised.length ? med(promised) : null;
  n.real_med = rel.length ? -med(rel.map(function (r) { return r[C.margin]; })) : null;
  n.promised_hi_n = loud.length;
  n.above_hammer = loud.filter(function (r) { return r[C.margin] < 0; }).length;
  n.loud_below = loud.filter(function (r) { return r[C.margin] > 0; }).length;
  return n;
}

function med(xs) {
  var a = xs.slice().sort(function (x, y) { return x - y; });
  var i = a.length >> 1;
  return a.length % 2 ? a[i] : (a[i - 1] + a[i]) / 2;
}

var NEW_LOT_LIMIT = 30;
function cityNewLots() {
  var rows = newCaixaRows();
  if (!rows.length) return "";
  // Newest first; within one import, a reliable estimate before none.
  function rank(r) { return reliable(r) && typeof r[C.margin] === "number" ? r[C.margin] : -Infinity; }
  rows.sort(function (a, b) {
    var fa = String(lifecycle(a).first_source_observed_at), fb = String(lifecycle(b).first_source_observed_at);
    if (fa !== fb) return fb > fa ? 1 : -1;
    var x = rank(a), y = rank(b);
    return x === y ? String(a[C.id]).localeCompare(String(b[C.id])) : y > x ? 1 : -1;
  });
  var shown = rows.slice(0, NEW_LOT_LIMIT);
  return '<section class="sec" id="novos"><div class="sechead"><h2>' + t("city.new.h2") +
      '</h2><span class="n">' + t("city.new.note", { n: num(rows.length), date: newLotsSince() }) +
      "</span></div>" +
    '<div class="rowlist">' + shown.map(lotRow).join("") + "</div>" +
    (rows.length > shown.length ? '<p class="foot" style="margin-top:10px">' +
      t("city.new.more", { n: num(rows.length - shown.length), all: link("/all", t("city.cta")) }) +
      "</p>" : "") +
  "</section>";
}

/* "city.h1" -> "city.h1.caixa" or "city.h1.caixa.only" by the open lots. */
function cityCaixaKey(key) {
  var seen = caixaPresence(currentRows());
  return seen === "only" ? key + ".caixa.only" : seen ? key + ".caixa" : key;
}
function screenCity() {
  var s = city.stats;
  var areas = allAreas().filter(function (a) { return city.shapes && city.shapes.d[a.key]; });
  var cells = areas.map(function (a) {
    return {
      key: a.key, share: a.share, rel: a.rel, go: href("/a/" + encodeURIComponent(a.key)),
      aria: t("city.area.aria", { name: areaName(a.key), lots: lots(a.n), below: a.below }),
    };
  });
  // "Where to look" is the map's own ranking in words: only areas with enough
  // reliable lots to mean anything, best first.
  var best = areas.filter(function (a) { return a.rel >= 5; })
    .sort(function (x, y) { return y.share - x.share || y.below - x.below; })
    .slice(0, 8);
  var top = currentRows().filter(reliable).slice(0, 3);
  var noted = areas.filter(function (a) { return districtNote(a.key); });

  return '' +
    '<section class="hero">' +
      '<p class="kicker"><i></i>' + t("brand.kicker") +
        b(t("brand.kicker.free")) + "</p>" +
      // "em São Paulo" but "no Rio de Janeiro": whether a city name takes an
      // article is a fact about the name, and Portuguese is not the last
      // language that will need one. The catalogue answers per city, so the
      // template never has to.
      "<h1>" + t(cityCaixaKey("city.h1"), {
        prep: cityPrep(),
        city: '<span class="mark">' + esc(city.nome) + "</span>",
      }) +
        "</h1>" +
      '<p class="lede">' + t(marketOnly() ? "city.lede.market" : "city.lede") + "</p>" +
      inventoryNotice() + marketAvailabilityNote(city.rows) + '<p class="foot">' + link("/archive", esc(t("archive.nav"))) + '</p>' +
      '<div class="strip">' + cityList("strip") + "</div>" +
    "</section>" +

    catchCard(s) +

    '<div class="tiles">' +
      tile(s.lots, plur(marketOnly() ? "unit.lot" : "city.tile.lots", s.lots)) +
      (s.paid_deals
        ? tile(s.paid_deals, plur("city.tile.deals", s.paid_deals))
        : tile(s.listings, plur("city.tile.listings", s.listings))) +
      (marketOnly()
        ? tile(mktDistricts(), plur("city.tile.districts", mktDistricts()))
        : tile(s.below, t("city.tile.below"))) +
    "</div>" + lent() +

    (cells.length ? '<div class="side">' +
      '<div class="mapcard">' +
        '<div class="maphead"><span class="t">' +
          t("city.map.tap", {
            n: cells.length, unit: plur("unit." + city.shapes.unit, cells.length),
          }) + "</span>" +
          '<span class="grow"></span>' +
          '<button class="zoomout" id="near">' + t("city.map.near") + "</button></div>" +
        drawMap(cells, {
          aria: t("map.aria.city", { city: city.nome }),
          box: frame(cells.map(function (c) { return c.key; })),
          pad: 0.07,
        }) +
        legend() +
        '<p class="foot" id="nearmsg" style="margin:8px 0 0"></p>' +
      "</div>" +
      (best.length ? '<section class="sec"><div class="sechead"><h2>' +
        t("city.best.h2") + '</h2><span class="n">' + t("city.best.note") + "</span></div>" +
        '<div class="rowlist">' + best.map(areaRow).join("") + "</div></section>" : "") +
    "</div>" : "") +

    cityNewLots() +

    (noted.length ? '<section class="sec district-notes"><div class="sechead"><h2>' +
      t("city.districts.h2") + '</h2><span class="n">' + t("city.districts.note") + "</span></div>" +
      '<div class="rowlist">' + noted.map(noteRow).join("") + "</div></section>" : "") +

    cityStreets() +

    (top.length ? '<section class="sec"><div class="sechead"><h2>' + t("city.top.h2") +
      '</h2><span class="n">' + t("city.top.note", { n: num(s.reliable) }) + "</span></div>" +
      '<div class="rowlist">' + top.map(lotRow).join("") + "</div>" +
      // Said next to the numbers, not on a page nobody opens: the top of any
      // ranking is where a model's own error collects.
      '<p class="foot" style="margin-top:10px">' +
        t("city.top.caveat", { honest: link("/honest", t("nav.honest")) }) + "</p>" +
      '<a class="cta" href="' + href("/all") + '">' + t("city.cta") + "</a>" +
    "</section>" : "") +

    guidesBlock() +

    footer();
}

function link(path, text) {
  return '<a href="' + href(path) + '">' + text + "</a>";
}

/* Only São Paulo measured every link of the chain itself. A city that borrowed
 * one says so under its own numbers, next to them — not on a page nobody
 * opens. */
function lent() {
  var parts = chainParts("chain.premium", "chain.auction");
  if (!parts) return "";
  return '<p class="foot" style="margin:10px 0 0">' +
    t(city.stats.paid_deals ? "chain.some" : "chain.none") + parts +
    t("chain.tail", { honest: link("/honest", t("nav.honest")) }) + "</p>";
}

function chainParts(premiumKey, auctionKey) {
  var bw = city.borrowed || {};
  var parts = [];
  if (bw.premium) parts.push(t(premiumKey, { city: esc(bw.premium) }));
  if (bw.auction) parts.push(t(auctionKey, { city: esc(bw.auction) }));
  return parts.length ? parts.join(t("chain.join")) : "";
}

function mktDistricts() {
  return Object.keys((city.market || {}).d || {}).length;
}

function tile(n, sub) {
  return '<div class="tile"><b>' + num(n) + "</b><span>" + esc(sub) + "</span></div>";
}

function catchCard(s) {
  if (s.promised_med == null) return "";
  var up = s.real_med > 0;
  return '<div class="catch">' +
    '<div><span class="lab">' + t("catch.promised") + "</span>" +
      '<span class="big was">' + pct(-Math.abs(s.promised_med), false) + "</span></div>" +
    '<div class="arr">→</div>' +
    '<div><span class="lab">' + t(up ? "catch.real.up" : "catch.real.dn") + "</span>" +
      '<span class="big now ' + (up ? "up" : "dn") + '">' + pct(Math.abs(s.real_med), false) +
      "</span></div>" +
    '<p class="foot">' + t("catch.foot", {
      loud: b(num(s.promised_hi_n)),
      above: b(num(s.above_hammer)),
      below: b(num(s.loud_below)),
    }) + "</p></div>";
}

function areaRow(a) {
  var has = a.share != null;
  return '<a class="row" href="' + href("/a/" + encodeURIComponent(a.key)) + '">' +
    '<div class="r1"><span class="nm">' + esc(areaName(a.key)) + "</span>" +
    (has ? '<span class="pill ' + (a.share >= 0.3 ? "good" : "bad") + '">' +
             t("area.row.pill", { below: a.below, rel: a.rel }) + "</span>"
         : '<span class="pill mute">' + t("area.row.nodata") + "</span>") + "</div>" +
    '<div class="sub">' + (has
      ? t("area.row.sub", {
          lots: lots(a.n), pct: Math.round(100 * a.share), median: pct(a.margin),
        })
      : lots(a.n)) + "</div>" +
    (has ? '<div class="bar"><i class="' + (a.share >= 0.3 ? "up" : "dn") +
      '" style="width:' + Math.round(100 * a.share) + '%"></i></div>' : "") + "</a>";
}

function screenArea(key) {
  var a = areaStat(key);
  // A district with nothing on offer today still gets its own page, and it is
  // the case this block exists for. Returning the city page here — which is
  // what this did — published sixty verbatim copies of it under sixty
  // district URLs, each declaring itself canonical. Duplicate content is a
  // worse answer than a thin page, and with the register behind it the page
  // is not thin: it says what this district costs and that no lot is up.
  var sh = city.shapes;
  var at = sh && sh.at[key];

  // The district framed with a ring of its neighbours, so the reader can see
  // where they have landed and step sideways.
  var mini = "";
  if (at) {
    var w = at[4] - at[2], h = at[5] - at[3], m = Math.max(w, h) * 0.32;
    var box = [at[2] - m, at[3] - m, at[4] + m, at[5] + m];
    // The map is a banner across the content column, not a sidebar square:
    // widen the frame to ~2.6:1 so the district sits centred with a full ring
    // of neighbours filling the width. The svg crops with `slice`, so a phone
    // simply sees the centre of this same frame.
    var bw = box[2] - box[0], bh = box[3] - box[1], want = bh * 2.6;
    if (bw < want) { box[0] -= (want - bw) / 2; box[2] += (want - bw) / 2; }
    var near = allAreas().filter(function (o) {
      var bx = sh.at[o.key];
      return bx && bx[2] < box[2] && bx[4] > box[0] && bx[3] < box[3] && bx[5] > box[1];
    }).map(function (o) {
      var bx = sh.at[o.key];
      return {
        key: o.key, share: o.share, rel: o.rel, go: href("/a/" + encodeURIComponent(o.key)),
        aria: t("area.aria", { name: areaName(o.key), lots: lots(o.n) }),
        far: Math.pow(bx[0] - at[0], 2) + Math.pow(bx[1] - at[1], 2),
      };
    }).sort(function (x, y) { return x.far - y.far; })
      // A district the size of Santa Cruz has a padded frame covering the whole
      // city; the nearest couple of dozen is a neighbourhood, the rest is a
      // reprint of the front page.
      .slice(0, 26);
    mini = '<div class="mapcard maparea"><div class="maphead"><span class="t">' +
      t("area.map.tap", { name: esc(areaName(key)) }) + "</span></div>" +
      drawMap(near, {
        aria: t("map.aria.area", { name: areaName(key) }), box: box, active: key,
        cover: true,
      }) + "</div>";
  }

  return '' +
    '<div class="hero">' + back(href(), city.nome) +
      "<h1>" + esc(areaName(key)) + (caixaPresence(a.rows)
        ? '<span class="h1-sub">' + esc(t("area.h1.caixa")) + "</span>" : "") + "</h1>" +
      '<p class="lede">' + (!a.n
        ? esc(emptyAreaText(key)) + " " + link("/all", t("area.nolots.cta"))
        : a.rel
          ? t("area.lede", { lots: lots(a.n), rel: a.rel, below: b(a.below) })
          : t(marketOnly() ? "area.lede.market" : "area.lede.nodata",
              { lots: lots(a.n) })) + "</p></div>" + mini +
    districtNoteBlock(key) +
    inventoryNotice() + scopeDossier((byArea[key] || []).concat(historyByArea[key] || [])) +
    localProfileBlock("area", key) +
    marketAvailabilityNote(byArea[key] || []) + marketCard(key) + upkeepCard(key) + streetList(key) +
    (a.n ? '<section class="sec"><div class="rowlist">' +
      a.rows.slice().sort(function (x, y) {
        var rx = reliable(x), ry = reliable(y);
        if (rx !== ry) return rx ? -1 : 1;
        return rx ? y[C.margin] - x[C.margin] : 0;
      // No cap. This is the only page that lists a district in full, and a lot
      // that is on no page is a lot that does not exist.
      }).map(lotRow).join("") + "</div></section>" : "") +
    ((historyByArea[key] || []).length ? '<section class="sec"><h2>' + esc(t("archive.nav")) + '</h2>' +
      '<p>' + esc(t("archive.area.notice")) + '</p><div class="rowlist">' +
      historyByArea[key].slice(0, ALL_PAGE_SIZE).map(lotRow).join("") + '</div><p class="foot">' +
      link("/archive", esc(t("archive.all", { n: num(historyByArea[key].length) }))) + '</p></section>' : '') +
    footer();
}

/* What winning actually costs. The advertised price is never the cheque: the
 * auctioneer's commission, the transfer tax and the notary follow it, and no
 * platform prints them next to its discounts.
 *
 * Every number here is a rate the reader can check, not a valuation of ours —
 * which is why this block appears even on lots where we withhold the estimate.
 * Rates are per city (municipal ITBI) and per sale form: on a leilão the 5%
 * commission is the buyer's by law and custom; on Caixa's direct-sale forms
 * there is no auctioneer to pay. Notary and registry follow state fee tables
 * that step with value; ~1.2% is the honest middle for these price ranges, and
 * the tilde is printed, not hidden. */
var ITBI_RATE = {
  "rio-de-janeiro-rj": 0.03,
  "sao-goncalo-rj": 0.02,
  "sao-paulo-sp": 0.03,
  "fortaleza-ce": 0.03,
  "recife-pe": 0.03,
};
var NOTARY_RATE = 0.012;

function saleForm(r) {
  var mod = String(r[C.mod] || "").toLowerCase();
  if (r[C.jud]) return "judicial";
  if (mod.indexOf("leil\u00e3o") >= 0 || mod.indexOf("leilao") >= 0) return "auction";
  return "direct";
}

function entryCard(r) {
  var base = r[C.preco];
  var rate = ITBI_RATE[city.slug];
  if (!base || !rate) return "";
  var form = saleForm(r);
  var fee = form === "direct" ? 0 : 0.05;
  var rows = [
    ["entry.bid", base, null],
    ["entry.fee", base * fee, fee ? "5%" : null],
    ["entry.itbi", base * rate, Math.round(rate * 100) + "%"],
    ["entry.notary", base * NOTARY_RATE, "~1,2%"],
  ];
  var total = base * (1 + fee + rate + NOTARY_RATE);
  return '<section class="mkt"><div class="sechead"><h2>' + t("entry.h2") +
      '</h2><span class="n">' + t("entry.head") + "</span></div>" +
    '<div class="mrow">' +
      rows.map(function (x) {
        if (!x[1]) return "";
        return '<div class="erow"><span class="el">' + t(x[0]) +
          (x[2] ? ' <em class="ep">' + x[2] + "</em>" : "") + "</span>" +
          '<span class="ev">' + money(Math.round(x[1])) + "</span></div>";
      }).join("") +
      '<div class="erow tot"><span class="el">' + t("entry.total") + "</span>" +
        '<span class="ev">' + money(Math.round(total)) +
        ' <em class="ep">+' + Math.round(100 * (total / base - 1)) + "%</em></span></div>" +
    "</div>" +
    '<p class="foot">' + t(fee ? "entry.note" : "entry.note.direct") +
      (form === "auction" ? " " + t("entry.note.extrajud") : "") + "</p></section>";
}

/* The lot's own headline, assembled from what the registry actually knows:
 * type, size and bedrooms are each absent often enough that a fixed sentence
 * would print empty slots. */
function lotLine(r) {
  var bits = [esc(title(r[C.tipo] || t("lot.fallback")))];
  if (r[C.area]) bits.push(r[C.area] + " " + t("unit.m2"));
  if (r[C.quartos]) bits.push(r[C.quartos] + " " + plur("unit.beds", r[C.quartos]));
  return bits.join(" · ");
}
/* The lot page's own lede names the seller; a row in a list does not repeat it. */
function lotLede(r) {
  return (isCaixaLot(r) ? esc(t("lot.line.caixa")) + " · " : "") + lotLine(r);
}

/* Search snippets use only fields carried by the source row. The stable
 * reference makes two units at the same address distinguishable; the facts
 * make the description useful without claiming an estimate exists. */
/* The hash reference is for people and machines that already hold the page;
 * a search result needs the subject. Each lot walks a ladder of titles, most
 * descriptive first, and takes the first that no other current lot in the city
 * could also produce and that fits TITLE_MAX. Bing Site Scan flags titles over
 * 70 characters (91 of 500 pages, 2026-10-11: two lot titles in three, up to
 * 120 characters with "Apto 403, Pav 04, Bl…"), and Google shows about 60, so
 * the ladder trades the city, the "de imóvel" tail and the area before the
 * street and number that address searches match. A unit (apto, bloco) is added
 * only where two lots in one building would otherwise read the same. */
var TITLE_MAX = 70;
var lotTitleCounts = {};
function fitTitle(options) {
  var list = options.filter(Boolean);
  for (var i = 0; i < list.length; i++) if (list[i].length <= TITLE_MAX) return list[i];
  return metaText(list[list.length - 1], TITLE_MAX);
}
function lotTitlePlace(r) {
  var where = r[C.bairro] ? metaText(title(r[C.bairro]), 32) : "";
  return where ? where + ", " + city.nome : city.nome;
}
/* "RUA DOS SOLARES (ANTIGA RUA A), N. 255, Apto 404, BL 08 LT 02" ->
 * street "Rua dos Solares, 255" and unit "ap. 404, bl. 08". Only the apartment,
 * block, tower, house, room or shop survive into a title: they are what tells
 * two lots of one building apart. Pavement, quadra, lot and a repeated district
 * stay in the page body. */
var ADDRESS_NUMBER = /^(n[º°o]?\.?\s*)?(\d+[a-z]?|s\/?n)$/i;
var ADDRESS_UNITS = [
  [/^ap(?:to|artamento)?\.?\s*(\S+)/i, "ap. "], [/^bl(?:oco)?\.?\s*(\S+)/i, "bl. "],
  [/^torre\s*(\S+)/i, "torre "], [/^casa\s*(\S+)/i, "casa "],
  [/^(?:sala|sl)\.?\s*(\S+)/i, "sala "], [/^(?:loja|lj)\.?\s*(\S+)/i, "loja "],
];
function addressUnit(segments) {
  var out = [];
  segments.join(" ").split(/[\s,]+(?=[a-z])/i).forEach(function (part) {
    if (out.length >= 2) return;
    for (var i = 0; i < ADDRESS_UNITS.length; i++) {
      var m = ADDRESS_UNITS[i][0].exec(part.trim());
      if (m && /\d/.test(m[1])) { out.push(ADDRESS_UNITS[i][1] + m[1].replace(/[,.;]+$/, "")); return; }
    }
  });
  return out.join(", ");
}
function lotAddressParts(r) {
  var segs = String(r[C.end] || "").replace(/\s+/g, " ").split(",").map(function (x) {
    return x.trim();
  }).filter(Boolean);
  if (!segs.length) return null;
  var street = metaText(title(segs[0].replace(/\s*\([^)]*\)/g, "")), 40), rest = segs.slice(1), number = null;
  if (rest.length && ADDRESS_NUMBER.test(rest[0])) {
    number = rest[0].replace(/^n[º°o]?\.?\s*/i, "").toUpperCase();
    rest = rest.slice(1);
  }
  var short = street + (number ? ", " + number : "");
  var unit = addressUnit(rest);
  return { short: short, full: unit ? short + ", " + unit : short };
}
/* "leilão de imóvel" / "leilão", with the seller where it is Caixa: the
 * searches this site answers are "leilão caixa" plus an address. */
function lotSale(r, short) {
  return t("head.lot.sale" + (short ? ".short" : "") + (isCaixaLot(r) ? ".caixa" : ""));
}
function lotTitleLadder(r) {
  var what = lotMetaSubject(r), kind = lotMetaSubject(r, true);
  var district = r[C.bairro] ? metaText(title(r[C.bairro]), 32) : city.nome;
  var full = lotTitlePlace(r), addr = lotAddressParts(r), out = [];
  var sale = lotSale(r), short = lotSale(r, true);
  out.push(t("head.lot.title", { what: what, place: full, sale: sale }));
  if (addr) {
    out.push(t("head.lot.title.address", { what: what, address: addr.short, place: full, sale: sale }));
    out.push(t("head.lot.title.compact", { what: what, address: addr.short, place: district, sale: short }));
    out.push(t("head.lot.title.compact", { what: kind, address: addr.short, place: district, sale: short }));
    out.push(t("head.lot.title.street", { what: what, address: addr.short, sale: short }));
    out.push(t("head.lot.title.street", { what: kind, address: addr.short, sale: short }));
    // One building, many lots: the unit is the identity, the kind gives way first.
    out.push(t("head.lot.title.compact", { what: kind, address: addr.full, place: district, sale: short }));
    out.push(t("head.lot.title.street", { what: kind, address: addr.full, sale: short }));
    out.push(t("head.lot.title.unit", { address: addr.full, place: district, sale: short }));
    out.push(t("head.lot.title.bare", { address: addr.full, sale: short }));
  }
  // A ladder repeats itself when a lot has no unit or no area; counting a
  // repeat twice would make a lot collide with itself.
  return out.filter(function (x, i) { return out.indexOf(x) === i; });
}
/* Every current lot competes for a title, indexable or not: two pages with
 * one title are a defect wherever they sit. */
function countLotTitles(c) {
  lotTitleCounts = {};
  c.rows.filter(function (r) { return isCurrent(r, c); }).forEach(function (r) {
    lotTitleLadder(r).forEach(function (key) { lotTitleCounts[key] = (lotTitleCounts[key] || 0) + 1; });
  });
}
function lotTitle(r) {
  var ladder = lotTitleLadder(r);
  for (var i = 0; i < ladder.length; i++) {
    if ((lotTitleCounts[ladder[i]] || 0) <= 1 && ladder[i].length <= TITLE_MAX) return ladder[i];
  }
  // The reference is unique by construction. Address searches match the
  // street and number, so they lead when they fit; otherwise the kind and area,
  // trimmed area first, never the "leilão" that names the subject.
  var ref = lotReference(r), kind = lotMetaSubject(r, true), addr = lotAddressParts(r);
  var sale = lotSale(r, true);
  var room = TITLE_MAX - t("head.lot.title.ref", { title: "", ref: ref }).length;
  var street = addr && t("head.lot.title.bare", { address: addr.short, sale: sale });
  if (street && street.length <= room) return t("head.lot.title.ref", { title: street, ref: ref });
  var district = r[C.bairro] ? title(r[C.bairro]) : city.nome;
  var head = t("head.lot.title.short", { what: kind, place: district, sale: sale });
  if (head.length > room) {
    var bare = t("head.lot.title.short", { what: kind, place: "", sale: sale }).length;
    district = metaText(district, Math.max(6, room - bare));
    head = t("head.lot.title.short", { what: kind, place: district, sale: sale });
  }
  if (head.length > room) {
    kind = metaText(kind, Math.max(8, kind.length - (head.length - room)));
    head = t("head.lot.title.short", { what: kind, place: district, sale: sale });
  }
  return t("head.lot.title.ref", { title: head, ref: ref });
}

function lotMetaSubject(r, withoutArea) {
  var bits = [];
  if (sourceDetailText(r)) bits.push(sourceDetailText(r));
  bits.push(title(r[C.tipo] || t("lot.fallback")));
  if (!withoutArea && priceKnown(r[C.area]) && r[C.area] > 0) bits.push(r[C.area] + " " + t("unit.m2"));
  return metaText(bits.join(" · "), 52);
}
function lotMetaFacts(r) {
  var facts = [];
  if (sourceDetailText(r)) facts.push(t("lot.fact.source_detail") + ": " + sourceDetailText(r));
  // The list's day leads: in third place the 115-character cut ate the date.
  var listed = caixaListDay(r);
  if (listed) facts.push(lotStatusText(r));
  if (priceKnown(r[C.preco])) facts.push(t("lot.price.open") + ": " + money(r[C.preco]));
  var perM2 = lotPricePerM2(r);
  if (perM2) facts.push(t("lot.fact.open_m2") + ": " + money(perM2) + "/" + t("unit.m2"));
  if (!listed) facts.push(t("lot.fact.status") + ": " + lotStatusText(r));
  if (priceKnown(r[C.aval])) facts.push(t("lot.price.aval") + ": " + money(r[C.aval]));
  var day = auctionDate(r);
  if (day) facts.push(t("seo.auction.date", { date: day }));
  // Keep room for the permanent lot reference in the description. It is the
  // only identifier that distinguishes two otherwise identical addresses.
  return metaText(facts.join(" · ") || lotMetaSubject(r), 115);
}

/* Related lots use only rows already published in this page's payload. A
 * street is usable only when it has a street page, so partial or misspelled
 * addresses cannot manufacture dead links. Tiers describe place, not distance:
 * the dataset does not publish a distance between these records. */
function streetCodeForLot(r) {
  var id = String(r[C.id]);
  if (Object.prototype.hasOwnProperty.call(streetCodeByLotId, id)) return streetCodeByLotId[id];
  if (!r[C.end] || !city.streets || !city.streets.d) return null;
  var codes = Object.keys(city.streets.d).filter(publishedStreetCode).sort(function (a, b) {
    return String(city.streets.d[b].name || "").length - String(city.streets.d[a].name || "").length;
  });
  return matchedStreetCode(r[C.end], codes);
}

function relatedPlace(r) {
  var id = String(r[C.id]);
  if (relatedPlaceCache[id]) return relatedPlaceCache[id];
  var area = areaOf(r), street = streetCodeForLot(r);
  return relatedPlaceCache[id] = { area: area || normKey(r[C.bairro]), street: street };
}

function relatedRelationship(tier) {
  return t(tier === 0 ? "related.street" : tier === 1 ? "related.area" : "related.city");
}

function relatedTrail(place) {
  var bits = ['<a href="' + esc(cityBase()) + '">' + esc(city.nome) + "</a>"];
  if (place.area && slugToKey.rev[place.area]) {
    bits.push('<a href="' + esc(href("/a/" + encodeURIComponent(place.area))) + '">' +
      esc(areaName(place.area)) + "</a>");
  }
  if (place.street && city.streets && city.streets.d[place.street]) {
    var st = city.streets.d[place.street];
    if (streetBySlug[st.slug]) bits.push('<a href="' + esc(href("/r/" + encodeURIComponent(place.street))) + '">' +
      esc(title(st.name)) + "</a>");
  }
  return bits.join(" · ");
}

function relatedPrice(r) {
  var value = isCurrent(r) ? r[C.preco] : lastAdvertisedPrice(r);
  return priceKnown(value) ? money(value) : "";
}

/* A lot page's blocks that list OTHER lots change whenever a neighbour does
 * (its price, its status, a lot joining or leaving the district) while the
 * page says nothing new about its own lot. The page fingerprint behind the
 * sitemap lastmod (seo.page_fingerprint) leaves out what sits between these
 * markers. Between the published catalogues of 20 and 22 Dec 2026 these two
 * blocks were the only change on 2 201 of the 2 779 lot pages that changed. */
function otherLots(html) {
  return html ? "<!--others-->" + html + "<!--/others-->" : "";
}

var RELATED_LOT_LIMIT = 6;
var relatedLotCache = {}, relatedPlaceCache = {}, relatedCandidates = {};
var relatedGroups = { street: {}, area: {}, city: [] };
function relatedOrder(a, b) {
  return (isCurrent(a) ? 0 : 1) - (isCurrent(b) ? 0 : 1) ||
    String(a[C.id]).localeCompare(String(b[C.id]));
}
/* Six neighbours per lot, taken from a ring. Sorting every group by id and
 * always printing its head made the first six ids of each district the only
 * lots anyone linked to: 350 lots carried five or more inbound links while
 * 312 were reachable from nothing but a paginated list. Starting each lot's
 * walk just after its own position (current lots first, then the archive)
 * spreads the same six links over the whole group, so every lot is linked
 * from about six of its neighbours instead of none. */
function ringGroup(rows) {
  var current = [], archive = [], position = {};
  rows.forEach(function (r) { (isCurrent(r) ? current : archive).push(r); });
  current.forEach(function (r, i) { position[String(r[C.id])] = i; });
  archive.forEach(function (r, i) { position[String(r[C.id])] = i; });
  return { rows: rows, current: current, archive: archive, position: position };
}
function walkRing(list, position, originId, visit) {
  var n = list.length;
  if (!n) return;
  var start = Object.prototype.hasOwnProperty.call(position, originId) &&
    list[position[originId]] && String(list[position[originId]][C.id]) === originId
    ? position[originId] + 1 : 0;
  for (var step = 0; step < n; step++) {
    if (visit(list[(start + step) % n]) === false) return;
  }
}
function buildRelatedGroups() {
  var groups = { street: {}, area: {}, city: ringGroup(lotsByCity.slice().sort(relatedOrder)) };
  Object.keys(lotsByStreet).forEach(function (key) {
    groups.street[key] = ringGroup(lotsByStreet[key].slice().sort(relatedOrder));
  });
  Object.keys(lotsByArea).forEach(function (key) {
    groups.area[key] = ringGroup(lotsByArea[key].slice().sort(relatedOrder));
  });
  relatedGroups = groups;

  relatedCandidates = {};
  lotsByCity.forEach(function (origin) {
    var originId = String(origin[C.id]), place = relatedPlace(origin), rows = [], seen = {};
    var add = function (candidate, tier) {
      var id = String(candidate[C.id]);
      if (rows.length >= RELATED_LOT_LIMIT) return false;
      if (id === originId || seen[id]) return true;
      seen[id] = true;
      rows.push({ row: candidate, place: relatedPlace(candidate), tier: tier });
      return rows.length < RELATED_LOT_LIMIT;
    };
    var addGroup = function (group, tier) {
      if (!group) return;
      walkRing(group.current, group.position, originId, function (c) { return add(c, tier); });
      walkRing(group.archive, group.position, originId, function (c) { return add(c, tier); });
    };
    addGroup(place.street ? groups.street[place.street] : null, 0);
    addGroup(place.area ? groups.area[place.area] : null, 1);
    addGroup(groups.city, 2);
    relatedCandidates[originId] = rows;
  });
}
function relatedLots(r) {
  var rows = relatedCandidates[String(r[C.id])] || [];
  if (!rows.length) return "";
  return '<section class="sec related-lots" aria-labelledby="related-lots-title">' +
    '<div class="sechead"><h2 id="related-lots-title">' + esc(t("related.title")) + '</h2></div>' +
    '<div class="rowlist">' + rows.map(function (item) {
      var candidate = item.row, historical = !isCurrent(candidate), price = relatedPrice(candidate);
      var facts = [item.tier === 0 && item.place.street && city.streets.d[item.place.street]
        ? title(city.streets.d[item.place.street].name) : null,
        item.place.area && slugToKey.rev[item.place.area] ? areaName(item.place.area) : null,
        price ? price : null, candidate[C.area] ? candidate[C.area] + " " + t("unit.m2") : null]
        .filter(Boolean).filter(function (value, index, all) { return all.indexOf(value) === index; });
      return '<a class="row related-lot" href="' + esc(href("/l/" + encodeURIComponent(candidate[C.id]))) + '">' +
        '<div class="r1"><div class="nm">' + esc(title(candidate[C.end] || candidate[C.tipo] || t("lot.fallback"))) +
          '</div><span class="pill ' + (historical ? "mute" : "good") + '">' +
          esc(t(historical ? "related.archive" : "related.current")) + "</span></div>" +
        '<div class="sub">' + esc(candidate[C.tipo] || t("lot.fallback")) + " · " +
          esc(relatedRelationship(item.tier)) + "</div>" +
        (facts.length ? '<div class="sub related-facts">' + esc(facts.join(" · ")) + "</div>" : "") +
        '<div class="related-trail" aria-label="' + esc(t("lot.breadcrumb")) + '">' + relatedTrail(item.place) + "</div>" +
      "</a>";
    }).join("") + "</div></section>";
}

/* A reader who has arrived on a property page most often wants the other
 * auctions at this exact address level, not a generic "nearby" list.  Keep
 * that answer short; the street page remains the route to the full catalogue.
 * `streetCodeForLot` only returns a certain match with a real street route.
 */
var SAME_STREET_LOT_LIMIT = 4;
function sameStreetLots(r) {
  var code = streetCodeForLot(r);
  if (!code || !publishedStreetCode(code)) return "";
  var rows = ((relatedGroups.street[code] || {}).rows || []).filter(function (candidate) {
    return String(candidate[C.id]) !== String(r[C.id]);
  }).slice(0, SAME_STREET_LOT_LIMIT);
  if (!rows.length) return "";
  var street = city.streets.d[code];
  return '<section class="sec same-street-lots" aria-labelledby="same-street-lots-title">' +
    '<div class="sechead"><h2 id="same-street-lots-title">' + esc(t("same.street.title")) +
      '</h2><a class="same-street-all" href="' + esc(href("/r/" + encodeURIComponent(code))) + '">' +
      esc(t("same.street.all", { street: title(street.name), count: num((lotsByStreet[code] || []).length) })) +
      '</a></div><div class="rowlist">' + rows.map(function (candidate) {
        var historical = !isCurrent(candidate), price = relatedPrice(candidate);
        var facts = [price, candidate[C.area] ? candidate[C.area] + " " + t("unit.m2") : null].filter(Boolean);
        return '<a class="row same-street-lot" href="' + esc(href("/l/" + encodeURIComponent(candidate[C.id]))) + '">' +
          '<div class="r1"><div class="nm">' + esc(title(candidate[C.end] || candidate[C.tipo] || t("lot.fallback"))) +
            '</div><span class="pill ' + (historical ? "mute" : "good") + '">' +
            esc(t(historical ? "related.archive" : "related.current")) + '</span></div>' +
          (facts.length ? '<div class="sub related-facts">' + esc(facts.join(" · ")) + '</div>' : "") +
        '</a>';
      }).join("") + '</div></section>';
}

/* `i` arrives free from every call site's .map(lotRow). It decides one thing:
 * whether this row's photo waits. Deferring the picture the reader is already
 * looking at is the classic own-goal of lazy loading — it delays the largest
 * paint instead of saving anything — so the two rows that open above the fold
 * on a phone stay eager and everything below them waits. */
function lotRow(r, i) {
  var historical = !isCurrent(r);
  var vd = historical ? null : verdict(r);
  var ph = photo(r);
  var eager = !i || i < 2;
  return '<a class="row lot" href="' + href("/l/" + encodeURIComponent(r[C.id])) + '">' +
    // A real <img>, not a background-image: only an element the browser knows
    // is an image can be deferred. A district list is up to two hundred lots,
    // and every one of them was fetching a full-size photo from Caixa before
    // the reader had scrolled — ten megabytes to read one page. The intrinsic
    // size is stated so the row does not jump when the picture lands.
    '<div class="ph">' + (ph
      ? '<img src="' + esc(ph) + '" alt="' + esc(photoAlt(r)) + '" decoding="async" width="82" height="82"' +
        (eager ? "" : ' loading="lazy"') + ' onerror="this.remove()">'
      : "<span>" + t("lot.nophoto") + "</span>") + "</div>" +
    '<div class="body">' +
      '<div class="r1"><div class="ttl">' + lotLine(r) + "</div>" +
        '<span class="pill ' + (vd ? vd[1] : "mute") + '">' +
          (historical ? esc(t(STATUS_KEY[lotStatus(r)])) : vd ? pct(r[C.margin]) : "?") + "</span></div>" +
      '<div class="meta">' + esc(title(r[C.end] || r[C.bairro] || "")) + "</div>" +
      '<div class="meta">' + esc(historical ? t("archive.removal.notice") : lotStatusText(r) + '. ' + auctionNote(r)) + "</div>" +
      // One line, not two columns: on a phone the two labelled prices sat in
      // 70px each and broke "R$ 33 635" across lines.
      '<div class="nums"><div class="k">' +
        t(historical ? "archive.price.last" : vd ? "lot.nums.both" : "lot.nums.open") + "</div>" +
        '<div class="v">' + (historical ? priceText(lastAdvertisedPrice(r)) : money(r[C.preco])) +
        (vd ? " <em>→</em> " + b(money(r[C.hammer])) : "") +
        "</div></div>" +
    "</div></a>";
}

/* "apartamento-64m2-penha-circular-0e2af7f775f1e45c" -> the id at the end.
   Falls through unchanged for a bare id, so both forms resolve. */
function idFromSlug(sl) {
  if (lotBySlug[sl]) return String(lotBySlug[sl][C.id]);
  if (lotById[sl]) return sl;
  var tail = String(sl).split("-").pop();
  return lotById[tail] ? tail : sl;
}

/* Why a lot carries no verdict, said out loud.
 *
 * "Não damos estimativa" on its own reads as a broken feature. Every silence
 * here has a specific cause the pipeline already knows, so the page names it —
 * and where the reason is a missing measurement rather than a missing market,
 * it hands the reader the district yardstick the estimate would have used.
 *
 * The key maps are written out in full because the build's key scanner and the
 * prerender slice read literal dotted strings: "why." + code would ship a page
 * whose text exists in no language file. */
var WHY_KEY = {
  data_changed: "why.data_changed",
  no_area: "why.no_area",
  no_type: "why.no_type",
  city_only: "why.city_only",
  no_coords: "why.no_coords",
  no_comps: "why.no_comps",
};
var CONF_KEY = {
  restricted: "why.conf.restricted",
  rights: "why.conf.rights",
  price_gap: "why.conf.price_gap",
  appraisal_gap: "why.conf.appraisal_gap",
  no_appraisal: "why.conf.no_appraisal",
};
//: Past this the comps are no longer a neighbourhood (geo_comps.CONTEXT_RING_M).
var CONTEXT_RING_M = 5000;

/* What a property in this district usually is, so "no estimate" still leaves
 * the reader with a yardstick. Asking prices, and the sentence says so. */
function askingHint(r) {
  var by = city.asking_by_district || {};
  var d = by[areaOf(r) || ""] || by[normKey(r[C.bairro])];
  if (d) {
    return '<p class="hint">' + t("why.hint", {
      bairro: esc(title(r[C.bairro] || (areaOf(r) ? areaName(areaOf(r)) : city.nome))),
      area: d[0], m2: money(d[1]), n: num(d[2]),
    }) + "</p>";
  }
  var all = Object.keys(by).map(function (k) { return by[k][1]; });
  if (!all.length) return "";
  all.sort(function (a, b) { return a - b; });
  return '<p class="hint">' + t("why.hint.city", {
    city: esc(city.nome), m2: money(all[Math.floor(all.length / 2)]),
  }) + "</p>";
}

function whyBlock(r) {
  if (reliable(r)) return "";
  var ring = r[C.ring] || 0;
  var out = "";

  // One cause, named. A withheld verdict has either a missing input (why) or a
  // failed cross-check (conf); "ok but the comps are 1-5 km out" is its own case.
  var body = WHY_KEY[r[C.why]] ? t(WHY_KEY[r[C.why]], { tipo: esc(title(r[C.tipo] || t("lot.fallback"))) })
    : CONF_KEY[r[C.conf]] ? t(CONF_KEY[r[C.conf]])
    : (!r[C.why] && ring > 1000 && ring <= CONTEXT_RING_M)
      ? t("why.ring", { ring: num(ring) })
      : "";
  if (body) {
    var hint = (r[C.why] === "no_area" || r[C.why] === "no_comps") ? askingHint(r) : "";
    out += '<div class="why"><div class="wh">' + t("why.h") + "</div><p>" + body + "</p>" +
      hint + "</div>";
  }

  // A number found only by opening the radius to the far side of the city is
  // worth showing and worth flagging in the same breath — and it stacks on top
  // of any cause above, because both are true of the same lot.
  if (ring > CONTEXT_RING_M) {
    var km = Math.round(ring / 1000);
    out += '<div class="why wide"><div class="wh">' + t("why.wide.h", { km: km }) + "</div>" +
      "<p>" + t("why.wide", { km: km, n: num(r[C.n]) }) + "</p>" +
      (body ? "" : askingHint(r)) + "</div>";
  }
  return out;
}

/* Market reports are a separate, already-validated public payload. The AI
 * placeholder below remains owned by analyze.js; this renderer only adds the
 * synchronous human-readable market facts when the build embedded one. */
function marketReportBlock(id) {
  var reports = D.market_reports;
  if (!reports || typeof reports !== "object" ||
      !Object.prototype.hasOwnProperty.call(reports, String(id)) ||
      !window.MARKET || typeof window.MARKET.renderReport !== "function" ||
      typeof document === "undefined") return "";
  var rendered = window.MARKET.renderReport(reports[String(id)], document);
  return rendered && typeof rendered.outerHTML === "string" ? rendered.outerHTML : "";
}

/* A count of qualified lot reports is useful navigation context.  It is not
 * an area/street valuation and never combines individual price ranges. */
function marketAvailabilityCount(rows) {
  var reports = D.market_reports;
  if (!reports || typeof reports !== "object" || !Array.isArray(rows)) return 0;
  var seen = {}, count = 0;
  rows.forEach(function (row) {
    var id = String(row && row[C.id]);
    if (!seen[id] && Object.prototype.hasOwnProperty.call(reports, id)) {
      seen[id] = true;
      count++;
    }
  });
  return count;
}

function marketAvailabilityNote(rows) {
  var count = marketAvailabilityCount(rows);
  return count ? '<p class="foot market-availability">' +
    esc(t("market.availability", { count: num(count) })) + "</p>" : "";
}

function lotBreadcrumb(r) {
  var place = relatedPlace(r), bits = ['<a href="' + esc(cityBase()) + '">' + esc(city.nome) + "</a>"];
  if (place.area && slugToKey.rev[place.area]) {
    bits.push('<a href="' + esc(href("/a/" + encodeURIComponent(place.area))) + '">' +
      esc(areaName(place.area)) + "</a>");
  }
  if (place.street && city.streets && city.streets.d[place.street] && streetBySlug[city.streets.d[place.street].slug]) {
    bits.push('<a href="' + esc(href("/r/" + encodeURIComponent(place.street))) + '">' +
      esc(title(city.streets.d[place.street].name)) + "</a>");
  }
  return '<nav class="lot-breadcrumb" aria-label="' + esc(t("lot.breadcrumb")) + '">' + bits.join(" · ") + "</nav>";
}

/* Static lot pages do not load the application runtime, so the configured
 * public Embed key is rendered directly into the prerendered map iframe.
 * The ordinary Maps link remains available when no key is configured. */
function lotMapQuery(r) {
  var address = String(r[C.end] || "").replace(/\s+/g, " ").trim();
  if (!address) return "";
  return [address, city.nome, city.uf ? String(city.uf).toUpperCase() : "", "Brasil"]
    .filter(Boolean).join(", ");
}
function mapsEmbedKey() {
  var value = window.__MAPS__ && window.__MAPS__.embedKey;
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(value) ? value : "";
}
function lotMapsLink(r) {
  var query = lotMapQuery(r);
  if (!query) return "";
  return '<a class="maps-link" href="https://www.google.com/maps/search/?api=1&amp;query=' +
    esc(encodeURIComponent(query)) + '" target="_blank" rel="noopener noreferrer">' +
    esc(t("lot.maps")) + "</a>";
}
function lotMapsBlock(r) {
  var query = lotMapQuery(r);
  if (!query) return "";
  var key = mapsEmbedKey();
  var iframe = key ? '<div class="lot-map-frame"><iframe src="https://www.google.com/maps/embed/v1/place?key=' +
    esc(encodeURIComponent(key)) + '&amp;q=' + esc(encodeURIComponent(query)) + '" title="' +
    esc(t("lot.maps.embed.title")) + '" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>' : "";
  return '<section class="lot-map">' +
    '<h2>' + esc(t("lot.maps.heading")) + '</h2><div class="lot-map-actions">' +
    lotMapsLink(r) + '</div>' + iframe + '</section>';
}

function documentReportFor(id) {
  var saved = D && D.saved_analyses && D.saved_analyses[String(id)];
  if (saved) return saved;
  var reports = D && D.document_reports;
  var report = reports && reports[String(id)];
  return report && report.reviewed === true && report.source_kind === "browser_screenshots" &&
    report.original_pdf_available === false ? report : null;
}

function documentReportSlot(id) {
  var report = documentReportFor(id);
  if (!report) return '<section class="mkt" data-lot-report="' + esc(id) + '"></section>';
  if (report.analysis) {
    var a = report.analysis;
    var identityNotice = '';
    if (a.contract === 'brazil_matricula_v2') {
      var identityKeys = ['matricula', 'address'];
      var identityLabels = { matricula: 'az.upload.identity.matricula', address: 'az.upload.identity.address',
        match: 'az.upload.identity.match', omitted: 'az.upload.identity.omitted',
        unverified: 'az.upload.identity.unverified', contradiction: 'az.upload.identity.contradiction' };
      if (identityKeys.some(function (key) { return a.identity[key].status !== 'match'; })) {
        identityNotice += '<aside class="note" data-identity-warning><strong>' + esc(t('az.upload.identity.attention')) +
          '</strong><p>' + esc(t('az.upload.identity.scope')) + '</p></aside>';
      }
      identityNotice += identityKeys.map(function (key) {
        var check = a.identity[key];
        return '<section><h3>' + esc(t(identityLabels[key])) + ': ' + esc(t(identityLabels[check.status])) + '</h3>' +
          '<p>' + esc(t('az.upload.identity.catalog')) + ': ' + esc(check.catalog_value || t('az.upload.identity.no_catalog')) + '</p>' +
          (check.document_value ? '<p>' + esc(t('az.upload.identity.document')) + ': ' + esc(check.document_value) + '</p>' : '') +
          check.citations.map(function (c) { return '<blockquote>' + esc(c.quote) + '</blockquote><p class="foot">' +
            esc(t('az.upload.page', { page: c.page })) + '</p>'; }).join('') + '</section>';
      }).join('');
    }
    return '<section class="mkt document-report" id="document-report" data-saved-document-report="' + esc(id) + '" aria-labelledby="document-report-title">' +
      '<details data-document-report-disclosure><summary class="analysis-cta">' + esc(t("doc.report.view")) + '</summary>' +
      '<div data-document-report-text lang="pt"><h2 id="document-report-title" tabindex="-1">' + esc(t("az.h2")) + '</h2>' +
      '<p class="foot">' + esc(t("az.analyzed", { date: report.analyzed_at.slice(0, 10) })) + '</p>' +
      identityNotice + '<p class="say">' + esc(a.summary) + '</p><h3>' + esc(t("az.upload.entries")) + '</h3>' +
      a.entries.map(function (e) {
        return '<article><h4>' + esc(e.kind + '-' + e.number + ' · ' + e.title) + '</h4><p>' + esc(e.summary) + '</p>' +
          '<p class="foot">' + esc(t("az.upload.effect.unclear")) + '</p>' +
          e.citations.map(function (c) { return '<blockquote>' + esc(c.quote) + '</blockquote><p class="foot">' + esc(t("az.upload.page", { page: c.page })) + '</p>'; }).join('') + '</article>';
      }).join('') +
      '<h3>' + esc(t("az.upload.warnings")) + '</h3><ul>' + a.warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul>' +
      '<p class="note">' + esc(a.disclaimer) + '</p><p><a href="' + esc(report.source_url) + '" target="_blank" rel="noopener noreferrer">' + esc(t("doc.report.original")) + '</a></p></div>' +
      '<button type="button" class="analysis-cta" data-copy-document-report>' + esc(t("doc.report.copy")) + '</button>' +
      '<p class="foot" data-document-copy-status role="status" aria-live="polite"></p><textarea data-document-copy-fallback hidden readonly></textarea></details></section>';
  }
  function list(items) { return '<ul>' + items.map(function (item) { return '<li>' + esc(item) + '</li>'; }).join('') + '</ul>'; }
  return '<section class="mkt document-report" id="document-report" data-saved-document-report="' + esc(id) + '" aria-labelledby="document-report-title">' +
    '<details data-document-report-disclosure><summary class="analysis-cta">' + esc(t("doc.report.view")) + '</summary>' +
    '<div data-document-report-text lang="pt"><h2 id="document-report-title" tabindex="-1">' + esc(t("doc.report.title")) + '</h2>' +
    '<p class="note">' + esc(t("doc.report.source")) + '</p>' +
    '<p class="foot">' + esc(t("doc.report.dates", { document: report.document_date, capture: report.captured_at.slice(0, 10) })) + '</p>' +
    '<p class="say">' + esc(report.summary) + '</p><h3>' + esc(t("doc.report.facts")) + '</h3>' +
    report.findings.map(function (f) {
      return '<article><h4>' + esc(f.title) + '</h4><p>' + esc(f.text) + '</p><blockquote>' +
        esc(f.quote) + '</blockquote><p class="foot">' + esc(t("doc.report.page", { page: f.page })) + '</p></article>';
    }).join('') + '<h3>' + esc(t("doc.report.unknowns")) + '</h3>' + list(report.unknowns) +
    '<h3>' + esc(t("doc.report.next")) + '</h3>' + list(report.next_checks) +
    '<h3>' + esc(t("doc.report.limits")) + '</h3>' + list(report.limitations) +
    '<p><a href="' + esc(report.source_url) + '" target="_blank" rel="noopener noreferrer">' + esc(t("doc.report.original")) + '</a></p></div>' +
    '<button type="button" class="analysis-cta" data-copy-document-report>' + esc(t("doc.report.copy")) + '</button>' +
    '<p role="status" aria-live="polite" data-document-copy-status></p>' +
    '<textarea hidden readonly data-document-copy-fallback aria-label="' + esc(t("doc.report.manual")) + '"></textarea></details></section>';
}

function wireDocumentReport(root) {
  var section = root.querySelector("[data-saved-document-report]");
  if (!section) return;
  var disclosure = section.querySelector('[data-document-report-disclosure]');
  root.querySelectorAll('a[href="#document-report"]').forEach(function (link) {
    if (link.getAttribute('data-report-open-wired')) return;
    link.setAttribute('data-report-open-wired', '1');
    link.addEventListener('click', function () { if (disclosure) disclosure.open = true; });
  });
  var button = section.querySelector("[data-copy-document-report]");
  if (!button || button.getAttribute("data-copy-wired")) return;
  button.setAttribute("data-copy-wired", "1");
  button.addEventListener("click", async function () {
    var body = section.querySelector("[data-document-report-text]");
    var status = section.querySelector("[data-document-copy-status]");
    var fallback = section.querySelector("[data-document-copy-fallback]");
    var canonical = document.querySelector('link[rel="canonical"]');
    var raw = canonical && canonical.getAttribute("href");
    var url;
    try {
      url = new URL(raw || location.href);
      if (url.origin !== "https://precodemartelo.com" || !/\/lote\/[^/]+\/$/.test(url.pathname)) throw new Error("invalid canonical");
      url.search = ""; url.hash = "";
    } catch (e) { status.textContent = t("doc.report.copyerror"); return; }
    var value = (body.innerText || body.textContent).trim() + "\n\nFonte: Preço Real\n" + url.href;
    try {
      if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(value);
      fallback.hidden = true;
      status.textContent = t("doc.report.copied");
    } catch (e) {
      fallback.value = value; fallback.hidden = false;
      fallback.focus(); fallback.select();
      status.textContent = t("doc.report.manual");
    }
  });
}

function screenLot(id) {
  var r = null;
  for (var i = 0; i < city.rows.length; i++) {
    if (String(city.rows[i][C.id]) === String(id)) { r = city.rows[i]; break; }
  }
  if (!r) return null;
  if (!isCurrent(r)) return screenHistoricalLot(r);
  var vd = verdict(r);
  var key = areaOf(r);

  // Two of these four are ours and two are published facts. Where the verdict
  // is withheld for want of comparable sales, ours come off the scale too —
  // printing "no estimate" above a green line labelled "real price" says the
  // opposite of what the page means, and the number would be the same kind of
  // invention the site exists to call out.
  var own = reliable(r);
  var pts = [
    { k: "lot.price.open", val: r[C.preco], cls: "c-open" },
    { k: "lot.price.hammer", val: own && r[C.hammer], cls: "c-hammer" },
    { k: "lot.price.market", val: own && r[C.mkt], cls: "c-market" },
    { k: "lot.price.aval", val: r[C.aval], cls: "c-aval" },
  ].filter(function (p) { return p.val; });
  var hi = Math.max.apply(null, pts.map(function (p) { return p.val; })) * 1.06;

  return '' +
    // A lot with no district of its own steps back to the city instead.
    '<div class="hero">' + (key
      ? back(href("/a/" + encodeURIComponent(key)), areaName(key))
      : back(href(), city.nome)) +
      '<h1><span class="lot-title" title="' + esc(title(r[C.end] || r[C.tipo] || t("lot.fallback"))) + '">' + esc(title(r[C.end] || r[C.tipo] || t("lot.fallback"))) + "</span></h1>" +
      '<p class="lede">' + lotLede(r) + " · " +
        esc(title(r[C.bairro] || (key ? areaName(key) : city.nome))) + "</p>" +
      sourceDetailLine(r) +
      lotReferenceLine(r) +
      lotBreadcrumb(r) +
      '<p class="note">' + esc(auctionNote(r)) + "</p></div>" + lifecycleBanner(r) +
    lotDossier(r) +

    // The first exported photo stays in the prerendered HTML. If no media
    // payload is present, lotGallery() falls back to the historical one-photo
    // Caixa URL, preserving the old build's visible behaviour.
    lotGallery(r) + lotMapsBlock(r) +

    '<div class="verdict">' +
      (vd
        ? '<div class="delta ' + (r[C.margin] > 0 ? "up" : "dn") + '">' +
            pct(r[C.margin]) + "</div>" +
          '<p class="word ' + vd[1] + '">' + t(vd[2]) + "</p>" +
          '<p class="say">' + t("lot.say", {
            n: r[C.n], deals: plur("unit.deal", r[C.n]), ring: num(r[C.ring]),
          }) + "</p>"
        : '<p class="word mute">' + t("lot.verdict.none") + "</p>" +
          whyBlock(r)) +

      // Four prices on one scale, but the names live underneath: on a phone the
      // four labels sit within a few pixels of each other whenever two prices
      // are close, and overlapping text is worse than no picture.
      '<div class="scale"><div class="track">' +
        pts.map(function (p) {
          return '<div class="tick" style="left:' + ((p.val / hi) * 100).toFixed(1) + '%">' +
            '<span class="dot ' + p.cls + '"></span></div>';
        }).join("") +
      "</div>" +
      '<div class="keys">' + pts.map(function (p) {
        return '<div class="key"><i class="' + p.cls + '"></i>' +
          '<span class="kk">' + t(p.k) + "</span>" +
          '<b class="' + p.cls + '">' + money(p.val) + "</b></div>";
      }).join("") + "</div></div>" +

      '<div class="facts">' +
        fact(t("lot.fact.auction"), t(r[C.jud] ? "lot.fact.auction.court" : "lot.fact.auction.bank")) +
        fact(t("lot.fact.deals"),
             r[C.n] ? r[C.n] + " / " + num(r[C.ring]) + " " + t("unit.m") : "—") +
        fact(t("lot.fact.aval"),
             r[C.avalpct] != null ? t("lot.fact.aval.val", { pct: pct(r[C.avalpct]) }) : "—") +
        fact(t("lot.fact.conf"), t(reliable(r) ? "lot.fact.conf.hi" : "lot.fact.conf.lo")) +
      "</div>" +

      // Same rule: the platform's promise is theirs to answer for and we quote
      // it either way, but our counter-number only appears when we have one.
      (r[C.promised] != null
        ? '<p class="note">' + t(own ? "lot.note.promised" : "lot.note.promised.noest", {
            promised: b(pct(-Math.abs(r[C.promised]), false)),
            margin: b(pct(r[C.margin])),
          }) + "</p>"
        : "") +

      (r[C.jud] ? '<p class="note">' + t("lot.note.court") + "</p>" : "") +

      entryCard(r) +

      documentReportSlot(r[C.id]) +
      marketReportBlock(r[C.id]) +

      // Caixa publishes an edital PDF for every sale; the worker only trusts
      // Caixa's own domains, so the reader pastes that link and gets the
      // dossiê free. Other sources' documents live behind auctioneers' sites
      // the allowlist does not know — no box rather than a box that fails.
      (r[C.src] === "caixa" && !documentReportFor(r[C.id])
        ? '<section class="mkt azbox" data-az="' + esc(r[C.id]) + '" data-az-source="' +
          esc(r[C.link] || "") + '"></section>' : "") +

      (r[C.link] ? '<a class="cta" href="' + esc(r[C.link]) +
        '" target="_blank" rel="noopener" data-out="' + esc(r[C.src] || "lot") + '">' +
        t("lot.cta") + "</a>" : "") +
    "</div>" + liveLotHistory(r) + otherLots(sameStreetLots(r) + relatedLots(r)) + footer();
}

function fact(k, val) {
  return '<div class="fact"><span class="k">' + esc(k) + '</span><span class="v">' +
    esc(val) + "</span></div>";
}

var ALL_PAGE_SIZE = 200;
function allPageCount() { return Math.max(1, Math.ceil(currentRows().length / ALL_PAGE_SIZE)); }
function allPageHref(page) {
  return href("/all") + (page > 1 ? "pagina/" + page + "/" : "");
}
function allPageNumber(path) {
  if (path === allPageHref(1)) return 1;
  var match = /\/todos-os-lotes\/pagina\/([1-9][0-9]*)\/$/.exec(path);
  var n = match ? Number(match[1]) : 0;
  return Number.isSafeInteger(n) && n >= 2 && n <= allPageCount() && path === allPageHref(n) ? n : 0;
}
function pageLabel(page) { return t("seo.page", { page: page }); }
function allPagination(page) {
  var count = allPageCount();
  if (count < 2) return "";
  return '<nav class="foot" aria-label="' + esc(t("seo.pagination")) + '">' +
    (page > 1 ? '<a rel="prev" href="' + allPageHref(page - 1) + '">' +
      esc(t("seo.previous")) + "</a> · " : "") +
    '<span aria-current="page">' + esc(pageLabel(page)) + " / " + count + "</span>" +
    (page < count ? ' · <a rel="next" href="' + allPageHref(page + 1) + '">' +
      esc(t("seo.next")) + "</a>" : "") + "</nav>";
}

function screenAll(page) {
  page = page == null ? 1 : page;
  if (!Number.isSafeInteger(page) || page < 1 || page > allPageCount()) return null;
  var mo = marketOnly();
  return '<div class="hero">' + back(href(), city.nome) +
    "<h1>" + t(mo ? "all.h1.market" : "all.h1") +
      (page > 1 ? " · " + esc(pageLabel(page)) : "") + "</h1>" +
    '<p class="lede">' + t(mo ? "all.lede.market" : "all.lede") + "</p>" + inventoryNotice() +
    '<p class="foot">' + link("/archive", esc(t("archive.nav"))) + '</p></div>' +
    allPagination(page) +
    '<section class="sec"><div class="rowlist">' +
    currentRows().sort(function (x, y) {
      return mo ? x[C.preco] - y[C.preco] : (y[C.margin] || 0) - (x[C.margin] || 0);
    }).slice((page - 1) * ALL_PAGE_SIZE, page * ALL_PAGE_SIZE).map(lotRow).join("") +
    "</div></section>" + allPagination(page) + footer();
}

function archivePageCount() { return Math.max(1, Math.ceil(archiveRows().length / ALL_PAGE_SIZE)); }
function archivePageHref(page) { return href("/archive") + (page > 1 ? "pagina/" + page + "/" : ""); }
function archivePageNumber(path) {
  if (path === archivePageHref(1)) return 1;
  var match = /\/arquivo\/pagina\/([1-9][0-9]*)\/$/.exec(path);
  var n = match ? Number(match[1]) : 0;
  return Number.isSafeInteger(n) && n >= 2 && n <= archivePageCount() && path === archivePageHref(n) ? n : 0;
}
function archivePagination(page) {
  var count = archivePageCount();
  if (count < 2) return "";
  return '<nav class="foot" aria-label="' + esc(t("seo.pagination")) + '">' +
    (page > 1 ? '<a rel="prev" href="' + archivePageHref(page - 1) + '">' + esc(t("seo.previous")) + '</a> · ' : '') +
    '<span aria-current="page">' + esc(pageLabel(page)) + ' / ' + count + '</span>' +
    (page < count ? ' · <a rel="next" href="' + archivePageHref(page + 1) + '">' + esc(t("seo.next")) + '</a>' : '') + '</nav>';
}
function screenArchive(page) {
  page = page == null ? 1 : page;
  if (!Number.isSafeInteger(page) || page < 1 || page > archivePageCount()) return null;
  var rows = archiveRows();
  return '<div class="hero">' + back(href("/all"), t("archive.current")) +
    '<h1>' + esc(t("archive.h1", { city: city.nome })) + (page > 1 ? ' · ' + esc(pageLabel(page)) : '') + '</h1>' +
    '<p class="lede">' + esc(t("archive.lede", { n: num(rows.length) })) + '</p></div>' + archivePagination(page) +
    '<section class="sec"><div class="rowlist">' + rows.slice((page - 1) * ALL_PAGE_SIZE, page * ALL_PAGE_SIZE).map(lotRow).join("") +
    '</div>' + (!rows.length ? '<p>' + esc(t("archive.empty")) + '</p>' : '') + '</section>' + archivePagination(page) + footer();
}

/* ---- the auction-discount study --------------------------------
 * One question put to São Paulo's own register: when a flat goes at auction,
 * how far below its neighbours does it sell? Every figure is an aggregate
 * computed offline (study_auction_discount.py) and checked by the build. The
 * only live part is "and today's lots", read from the city's own counts.
 * Sentences that depend on a direction (rising, falling) are picked by
 * comparing the numbers, so a refresh can never leave a claim behind. */
var STUDY_FLAT_PP = 2;

function auctionStudy() {
  var s = D.auction_study;
  return s && typeof s === "object" && s.building && Array.isArray(s.years) && s.years.length &&
    Array.isArray(s.periods) && s.periods.length === 3 &&
    Array.isArray(s.price_thirds) && s.price_thirds.length === 3 ? s : null;
}
function studyCity() {
  var s = auctionStudy();
  return s ? D.cities.filter(function (c) { return c.slug === s.city; })[0] || null : null;
}
function studyHref() {
  var c = studyCity();
  return c ? cityBase(c) + SEG.study + "/" : "";
}
function studyLink(text) {
  var url = studyHref();
  return url ? '<a href="' + esc(url) + '">' + text + "</a>" : "";
}
function trendKey(from, to, up, down, flat) {
  return to - from > STUDY_FLAT_PP ? up : from - to > STUDY_FLAT_PP ? down : flat;
}
function studyPartialYear(s) {
  var last = s.years[s.years.length - 1].year;
  return String(s.data_until).slice(0, 4) === String(last) && String(s.data_until).slice(5) < "12-31";
}

/* Drawn as SVG in the page itself, so a crawler, a reader without JS and a
 * screenshot in somebody's article all carry the same chart. */
function studyChart(s) {
  var ys = s.years, W = 520, H = 250, L = 46, R = 12, T = 14, B = 34;
  var top = Math.max(10, Math.ceil(Math.max.apply(null, ys.map(function (r) { return r.p75; })) / 10) * 10);
  var lo = Math.min(0, Math.floor(Math.min.apply(null, ys.map(function (r) { return r.p25; })) / 10) * 10);
  var first = ys[0].year, last = ys[ys.length - 1].year, partial = studyPartialYear(s);
  function x(year) { return L + (W - L - R) * (last === first ? 0.5 : (year - first) / (last - first)); }
  function y(v) { return T + (H - T - B) * (top - v) / (top - lo); }
  function pt(r, key) { return x(r.year).toFixed(1) + "," + y(r[key]).toFixed(1); }
  var grid = "";
  for (var g = lo; g <= top; g += 10) {
    grid += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(g).toFixed(1) + '" y2="' + y(g).toFixed(1) + '"/>' +
      '<text x="' + (L - 8) + '" y="' + (y(g) + 5).toFixed(1) + '" text-anchor="end">' + g + "%</text>";
  }
  var ticks = ys.filter(function (r, i) { return i % 4 === 0 || i === ys.length - 1; }).map(function (r) {
    // The last label ends at the plot edge instead of straddling it.
    var anchor = r.year === last && ys.length > 1 ? "end" : "middle";
    return '<text x="' + (x(r.year) + (anchor === "end" ? R : 0)).toFixed(1) + '" y="' + (H - 10) +
      '" text-anchor="' + anchor + '">' + r.year + "</text>";
  }).join("");
  var band = ys.map(function (r) { return pt(r, "p75"); })
    .concat(ys.slice().reverse().map(function (r) { return pt(r, "p25"); })).join(" ");
  var dots = ys.map(function (r, i) {
    var open = partial && i === ys.length - 1;
    return '<circle' + (open ? ' class="open"' : "") + ' cx="' + x(r.year).toFixed(1) + '" cy="' +
      y(r.median).toFixed(1) + '" r="4"/>';
  }).join("");
  // No <title> inside the SVG: the page carries exactly one title, and the
  // build rejects a second. The table below holds every point's value.
  return '<figure class="study-chart"><svg viewBox="0 0 ' + W + " " + H +
    '" role="img" aria-label="' + esc(t("study.chart.title")) + '">' +
    '<g class="grid">' + grid + ticks + "</g>" +
    '<polygon class="band" points="' + band + '"/>' +
    '<polyline class="med" points="' + ys.map(function (r) { return pt(r, "median"); }).join(" ") + '"/>' +
    dots + "</svg><figcaption>" + esc(t("study.chart.caption")) +
    (partial ? " " + esc(t("study.chart.partial", { year: last, date: s.data_until })) : "") +
    "</figcaption></figure>";
}

function studyTable(s) {
  return '<div class="study-table"><table><thead><tr><th scope="col">' + esc(t("study.table.year")) +
    '</th><th scope="col">' + esc(t("study.table.n")) + '</th><th scope="col">' + esc(t("study.table.median")) +
    '</th><th scope="col">' + esc(t("study.table.iqr")) + '</th><th scope="col">' + esc(t("study.table.above")) +
    "</th></tr></thead><tbody>" + s.years.map(function (r) {
      return '<tr><th scope="row">' + r.year + "</th><td>" + esc(num(r.n)) + "</td><td>" +
        esc(pct(r.median, false)) + "</td><td>" + esc(pct(r.p25, false)) + " – " + esc(pct(r.p75, false)) +
        "</td><td>" + esc(pct(r.at_or_above, false)) + "</td></tr>";
    }).join("") + "</tbody></table></div>";
}

function screenStudy() {
  var s = auctionStudy();
  if (!s || s.city !== city.slug) return null;
  var B = s.building, P = s.periods, Th = s.price_thirds, ch = city.chain || {}, st = city.stats || {};
  var first = s.years[0].year, last = s.years[s.years.length - 1].year;
  var asking = ch.hammer_over_asking > 0 && ch.asking_premium > 0;
  function fig(value, label) {
    return '<div class="fig"><b>' + esc(value) + "</b><span>" + esc(label) + "</span></div>";
  }
  function sec(h2, body, note) {
    return '<section class="sec study"><div class="sechead"><h2>' + esc(h2) + "</h2>" +
      (note ? '<span class="n">' + esc(note) + "</span>" : "") + "</div>" + body + "</section>";
  }
  return '<div class="hero">' + back(href(), city.nome) +
      '<p class="kicker"><i></i>' + esc(t("study.kicker")) + "</p>" +
      "<h1>" + esc(t("study.h1", { city: city.nome })) + "</h1>" +
      '<p class="lede">' + t("study.lede", {
        n: b(esc(num(B.n))), deeds: esc(num(s.auction_deeds)), from: first, to: last, city: esc(city.nome),
      }) + "</p></div>" +
    '<div class="study-figs">' +
      fig(pct(B.median, false), t("study.fig.median")) +
      fig(pct(B.over_40, false), t("study.fig.over40")) +
      fig(pct(B.at_or_above, false), t("study.fig.above")) +
      (asking ? fig(Math.round(ch.hammer_over_asking * 100) + "%", t("study.fig.asking")) : "") +
    "</div>" +
    sec(t("study.year.h2"), studyChart(s) + "<p>" + t("study.year.p", {
        p0: b(esc(pct(P[0].median, false))), from0: P[0].from, to0: P[0].to,
        p1: b(esc(pct(P[1].median, false))), from1: P[1].from, to1: P[1].to,
        p2: b(esc(pct(P[2].median, false))), from2: P[2].from, to2: P[2].to,
      }) + " " +
        t(trendKey(P[0].median, P[2].median, "study.year.up", "study.year.down", "study.year.flat")) + "</p>" + studyTable(s),
      first + "–" + last) +
    sec(t("study.risk.h2"), "<p>" + t("study.risk.p", {
        old: b(esc(pct(P[0].at_or_above, false))), from: P[0].from, to: P[0].to,
        now: b(esc(pct(P[2].at_or_above, false))), from2: P[2].from, to2: P[2].to,
      }) + " " +
        t(trendKey(P[0].at_or_above, P[2].at_or_above, "study.risk.up", "study.risk.down", "study.risk.flat")) + "</p><p>" +
      t("study.risk.floor", { p25: b(esc(pct(P[2].p25, false))), from2: P[2].from, to2: P[2].to }) + "</p>") +
    sec(t("study.thirds.h2"), "<p>" + t("study.thirds.p", {
        cheap: b(esc(pct(Th[0].median, false))), mid: b(esc(pct(Th[1].median, false))),
        rich: b(esc(pct(Th[2].median, false))),
      }) + "</p>") +
    (asking ? sec(t("study.asking.h2"), "<p>" + t("study.asking.p", {
        premium: b(esc(pct((ch.asking_premium - 1) * 100, false))),
        asking: b(Math.round(ch.hammer_over_asking * 100) + "%"),
      }) + " " + t("study.asking.ladder", { honest: link("/honest", t("nav.honest")) }) + "</p>") : "") +
    (st.reliable ? sec(t("study.today.h2"), "<p>" + t("study.today.p", {
        rel: b(esc(num(st.reliable))), below: b(esc(num(st.below))), city: esc(city.nome),
      }) + '</p><a class="cta" href="' + href() + '">' + esc(t("study.today.cta", { city: city.nome })) + "</a>") : "") +
    sec(t("study.method.h2"), "<p>" + t("study.method.p1", { min: s.min_comps }) + "</p><p>" +
      t("study.method.p2") + "</p><p>" + t("study.method.block", {
        n: b(esc(num(s.block.n))), median: b(esc(pct(s.block.median, false))),
      }) + "</p><p>" + t("study.method.caveats") + "</p>" +
      '<p class="foot">' + t("study.method.source", {
        link: '<a href="' + esc(httpsSource(s.source_url) || "") +
          '" target="_blank" rel="noopener noreferrer nofollow">' + esc(t("study.source.label")) + "</a>",
        date: esc(s.data_until),
      }) + "</p>") +
    sec(t("study.cite.h2"), "<p>" + t("study.cite.p") + '</p><blockquote class="cite">' +
      esc(t("study.cite.text", { title: t("study.h1", { city: city.nome }), date: s.measured_at.slice(0, 10) })) +
      "</blockquote>") +
    footer();
}

/* ---- buyer guides ---------------------------------------------- */

/* Long answers to the questions a buyer types: how a Caixa purchase works,
 * who pays old condo and IPTU debts, what to do about an occupied property.
 * The prose is reviewed editorial copy (site/content/guides.json, checked by
 * proto_build.load_guides); every legal statement links its primary source.
 * The numbers are not typed into the prose: a paragraph names a figure
 * (`{caixa_n}`) and this file computes it from the catalogue the page is
 * built from, so a guide says what the newest Caixa list says. A paragraph
 * whose figure cannot be computed honestly — too few lots, no list — is left
 * out, never printed with a hole. National pages: no city in the path. */
var GUIDE_MIN_N = 30;
var GUIDE_ROW_MIN_N = 10;
var GUIDE_DISTRICTS = 3;
/* Caixa's own names for sales of property it already owns, as they appear in
 * the list's "Modalidade de venda" column. "Leilão SFI…" are the auctions of
 * the fiduciary-sale law and are counted apart. */
var GUIDE_DIRECT_MODS = ["Venda Direta Online", "Venda Online", "Licitação Aberta"];

function guides() {
  return (Array.isArray(D.guides) ? D.guides : []).filter(function (g) {
    return g && typeof g.slug === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(g.slug) &&
      g.h1 && g.title && g.description && Array.isArray(g.sections);
  });
}
function guideById(id) { return guides().filter(function (g) { return g.id === id; })[0] || null; }
function guideBySlug(slug) { return guides().filter(function (g) { return g.slug === slug; })[0] || null; }
function guideHref(g) { return ROOT + "/" + SEG.guide + "/" + g.slug + "/"; }
function guideForPath(path) {
  var p = String(path || "").replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  return p.length === 3 && p[0] === ROOT.replace(/^\//, "") && p[1] === SEG.guide ? guideBySlug(p[2]) : null;
}
function guidePick(value) {
  return value && typeof value === "object" ? (value[LANG.code] || value.pt || "") : "";
}
function guideShare(n, total) { return total ? Math.round(100 * n / total) + "%" : null; }
function guideRatio(rows, den) {
  var xs = rows.filter(function (r) { return positiveNumber(r[C.preco]) && positiveNumber(r[den]); })
    .map(function (r) { return r[C.preco] / r[den]; });
  return xs.length ? { n: xs.length, v: median(xs) } : { n: 0, v: null };
}
function isDirectMod(r) { return GUIDE_DIRECT_MODS.indexOf(String(r[C.mod] || "")) >= 0; }
function isSfiMod(r) { return String(r[C.mod] || "").indexOf("Leilão SFI") === 0; }

/* The newest Caixa list per city, plus what the catalogue holds besides it. */
function guideStats() {
  var all = [], cities = [], newest = "";
  (D.cities || []).forEach(function (c) {
    var rows = c.rows.filter(function (r) { return isCaixaLot(r) && observedPartialCaixaPresence(r, c); });
    var stamp = newestCaixaObservationFor(c.uf);
    if (rows.length && stamp && stamp.slice(0, 10) > newest) newest = stamp.slice(0, 10);
    var current = currentRows(c);
    cities.push({
      city: c, rows: rows,
      jud: current.filter(function (r) { return !!r[C.jud]; }).length,
      other: current.filter(function (r) { return !r[C.jud] && !isCaixaLot(r); }).length,
    });
    all = all.concat(rows);
  });
  return { rows: all, cities: cities, date: newest };
}

/* Every figure a guide may name. Raw numbers are decided here; wording stays
 * in the guide's own language, so a figure is formatted, never phrased. */
function guideFacts(stats) {
  var s = stats || guideStats(), f = {}, rows = s.rows;
  var jud = s.cities.reduce(function (sum, x) { return sum + x.jud; }, 0);
  if (jud) f.jud_n = num(jud);
  var study = auctionStudy();
  if (study && studyHref()) {
    f.study_n = num(study.building.n);
    f.study_median = pct(study.building.median, false);
  }
  var measured = (D.cities || []).filter(function (c) {
    return c.chain && c.chain.basis === "measured" && c.chain.hammer_over_asking > 0;
  })[0];
  if (measured) f.hammer_ratio = Math.round(100 * measured.chain.hammer_over_asking) + "%";
  if (!rows.length || !s.date) return f;
  f.list_date = s.date;
  f.caixa_n = num(rows.length);
  f.cities_n = num((D.cities || []).length);
  var mods = guideModalities(rows);
  if (mods.length) {
    f.top_mod = mods[0].name;
    f.top_mod_n = num(mods[0].n);
    f.top_mod_pct = guideShare(mods[0].n, rows.length);
  }
  var direct = guideRatio(rows.filter(isDirectMod), C.aval);
  if (direct.n >= GUIDE_MIN_N) f.direct_ratio = Math.round(100 * direct.v) + "%";
  var sfi = guideRatio(rows.filter(isSfiMod), C.aval);
  if (sfi.n >= GUIDE_MIN_N) f.sfi_ratio = Math.round(100 * sfi.v) + "%";
  var rel = rows.filter(function (r) { return reliable(r) && typeof r[C.margin] === "number"; });
  if (rel.length >= GUIDE_MIN_N) {
    f.rel_n = num(rel.length);
    var open = guideRatio(rel, C.mkt);
    if (open.n >= GUIDE_MIN_N) f.open_ratio = Math.round(100 * open.v) + "%";
    f.below_pct = guideShare(rel.filter(function (r) { return r[C.margin] > 0; }).length, rel.length);
    var mid = median(rel.map(function (r) { return r[C.margin]; }));
    f.median_above = mid < 0;
    f.median_below = mid > 0;
  }
  return f;
}

function guideModalities(rows) {
  var by = {};
  rows.forEach(function (r) {
    var name = String(r[C.mod] || "").trim();
    if (name) (by[name] = by[name] || []).push(r);
  });
  return Object.keys(by).map(function (name) { return { name: name, n: by[name].length, rows: by[name] }; })
    .sort(function (a, b) { return b.n - a.n || a.name.localeCompare(b.name); });
}

/* One paragraph: escaped, links resolved, figures filled — or null when a
 * figure it names is missing or a condition it carries does not hold. */
function guideText(g, s, facts) {
  if (typeof s !== "string") return null;
  var names = (s.match(/\{\??[a-z_]+\}/g) || []).map(function (m) { return m.slice(1, -1); });
  for (var i = 0; i < names.length; i++) {
    var name = names[i];
    if (name.charAt(0) === "?" ? facts[name.slice(1)] !== true : facts[name] == null) return null;
  }
  return esc(s)
    .replace(/\[([^\[\]]+)\]\(([@a-z0-9-]+)\)/g, function (m, label, target) {
      return guideLink(g, target, label);
    })
    .replace(/\{(\??[a-z_]+)\}/g, function (m, name) {
      return name.charAt(0) === "?" ? "" : esc(facts[name]);
    }).trim();
}
function guideLink(g, target, label) {
  if (target === "@study") {
    return studyHref() ? '<a href="' + esc(studyHref()) + '">' + label + "</a>" : label;
  }
  if (target.charAt(0) === "@") {
    var other = guideById(target.slice(1));
    return other ? '<a href="' + esc(guideHref(other)) + '">' + label + "</a>" : label;
  }
  var source = (g.sources || []).filter(function (x) { return x.id === target; })[0];
  var url = source && httpsSource(source.url);
  return url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + label + "</a>" : label;
}

function guideTable(head, body) {
  return '<div class="study-table guide-table"><table><thead><tr>' + head.map(function (h) {
    return '<th scope="col">' + esc(t(h)) + "</th>";
  }).join("") + "</tr></thead><tbody>" + body.join("") + "</tbody></table></div>";
}
function guideRatioCell(rows) {
  var x = guideRatio(rows, C.aval);
  return x.n >= GUIDE_ROW_MIN_N ? Math.round(100 * x.v) + "%" : "—";
}

/* The districts of a city with the most lots in the newest list that are
 * pages in their own right. Indexing a city builds its district slugs; the
 * caller's city is restored before returning. */
function guideDistricts(c, rows) {
  var before = city, links = [];
  if (c.slug !== city.slug) indexCity(c);
  var by = {};
  rows.forEach(function (r) {
    var key = areaOf(r);
    if (key && slugToKey.rev[key] && areaSeoEligible(key)) by[key] = (by[key] || 0) + 1;
  });
  links = Object.keys(by).sort(function (a, b) { return by[b] - by[a] || a.localeCompare(b); })
    .slice(0, GUIDE_DISTRICTS).map(function (key) {
      return '<a href="' + esc(href("/a/" + encodeURIComponent(key))) + '">' + esc(areaName(key)) + "</a>";
    });
  if (before.slug !== city.slug) indexCity(before);
  return links.join(", ");
}

function guideBlock(name, stats) {
  var caption = stats.date
    ? '<p class="foot">' + esc(t("guide.live", { date: stats.date })) + "</p>" : "";
  var listed = stats.cities.filter(function (x) { return x.rows.length; });
  if (name === "caixa_modalities") {
    if (!stats.rows.length) return '<p class="foot">' + esc(t("guide.empty")) + "</p>";
    return guideTable(["guide.col.modality", "guide.col.lots", "guide.col.share", "guide.col.ratio"],
      guideModalities(stats.rows).map(function (m) {
        return '<tr><th scope="row">' + esc(m.name) + "</th><td>" + esc(num(m.n)) + "</td><td>" +
          esc(guideShare(m.n, stats.rows.length)) + "</td><td>" + esc(guideRatioCell(m.rows)) + "</td></tr>";
      })) + caption;
  }
  if (name === "caixa_cities") {
    if (!listed.length) return '<p class="foot">' + esc(t("guide.empty")) + "</p>";
    return guideTable(["guide.col.city", "guide.col.caixa", "guide.col.vdo", "guide.col.directratio", "guide.col.districts"],
      listed.map(function (x) {
        var vdo = x.rows.filter(function (r) { return r[C.mod] === "Venda Direta Online"; }).length;
        return '<tr><th scope="row"><a href="' + esc(cityBase(x.city)) + '">' + esc(x.city.nome) + "</a></th><td>" +
          esc(num(x.rows.length)) + "</td><td>" + esc(guideShare(vdo, x.rows.length)) + "</td><td>" +
          esc(guideRatioCell(x.rows.filter(isDirectMod))) + '</td><td class="guide-districts">' +
          (guideDistricts(x.city, x.rows) || "—") + "</td></tr>";
      })) + caption;
  }
  if (name === "sale_forms") {
    return guideTable(["guide.col.city", "guide.col.caixa", "guide.col.judicial", "guide.col.sellers"],
      stats.cities.map(function (x) {
        return '<tr><th scope="row"><a href="' + esc(cityBase(x.city)) + '">' + esc(x.city.nome) + "</a></th><td>" +
          esc(num(x.rows.length)) + "</td><td>" + esc(num(x.jud)) + "</td><td>" + esc(num(x.other)) + "</td></tr>";
      })) + caption;
  }
  return "";
}

function guideRow(g) {
  return '<a class="row noted" href="' + esc(guideHref(g)) + '">' +
    '<div class="r1"><span class="nm">' + esc(guidePick(g.h1)) + "</span></div>" +
    '<div class="sub">' + esc(guidePick(g.teaser)) + "</div></a>";
}
/* The guides, linked from the pages Google revisits: home and the cities.
 * Not in footer(): that would re-date thirteen thousand pages at once. */
function guidesBlock() {
  var list = guides();
  return list.length ? '<section class="sec guides"><div class="sechead"><h2>' + esc(t("guides.h2")) +
    '</h2><span class="n">' + esc(t("guides.note")) + '</span></div><div class="rowlist">' +
    list.map(guideRow).join("") + "</div></section>" : "";
}

function screenGuide(g) {
  var stats = guideStats(), facts = guideFacts(stats);
  function sec(h2, inner, cls) {
    return '<section class="sec study guide' + (cls ? " " + cls : "") + '"><div class="sechead"><h2>' +
      esc(h2) + "</h2></div>" + inner + "</section>";
  }
  var lede = guideText(g, guidePick(g.lede), facts);
  var body = g.sections.map(function (s) {
    var items = (s.body && (s.body[LANG.code] || s.body.pt) || []).map(function (p) {
      return guideText(g, p, facts);
    }).filter(Boolean);
    var block = s.block ? guideBlock(s.block, stats) : "";
    if (!items.length && !block) return "";
    var text = s.steps
      ? '<ol class="guide-steps">' + items.map(function (p) { return "<li>" + p + "</li>"; }).join("") + "</ol>"
      : items.map(function (p) { return "<p>" + p + "</p>"; }).join("");
    return sec(guidePick(s.h2), text + block);
  }).join("");
  var faq = (g.faq || []).map(function (item) {
    var a = guideText(g, guidePick(item.a), facts);
    return a ? "<h3>" + esc(guidePick(item.q)) + "</h3><p>" + a + "</p>" : "";
  }).join("");
  var sources = (g.sources || []).map(function (s) {
    var url = httpsSource(s.url);
    return url ? '<li><a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' +
      esc(guidePick(s.label)) + '</a> <span class="n">' + esc(t("guide.sources.seen", { date: s.observed_at })) +
      "</span></li>" : "";
  }).join("");
  var others = guides().filter(function (x) { return x.id !== g.id; });
  return '<div class="hero">' + back("/", t("seo.brazil")) +
      '<p class="kicker"><i></i>' + esc(t("guide.kicker")) + "</p>" +
      "<h1>" + esc(guidePick(g.h1)) + "</h1>" +
      (lede ? '<p class="lede">' + lede + "</p>" : "") +
      '<p class="foot">' + esc(t("guide.reviewed", { date: g.reviewed_at })) + "</p>" +
      '<p class="note">' + esc(t("guide.legal")) + "</p>" +
    "</div>" +
    body +
    (faq ? sec(t("guide.faq.h2"), faq, "guide-faq") : "") +
    (sources ? sec(t("guide.sources.h2"), '<ol class="guide-sources">' + sources + "</ol>") : "") +
    (others.length ? '<section class="sec guides"><div class="sechead"><h2>' + esc(t("guide.others.h2")) +
      '</h2></div><div class="rowlist">' + others.map(guideRow).join("") + "</div></section>" : "") +
    '<p class="note">' + esc(t("guide.legal")) + "</p>" +
    '<p class="foot">' + footNote() + "</p>" + langbar();
}

function screenHonest() {
  var s = city.stats;
  var mo = marketOnly();
  var lentParts = chainParts("honest.chain.premium", "honest.chain.auction");
  return '<div class="hero">' + back(href(), city.nome) +
    "<h1>" + t("honest.h1") + "</h1></div>" +
    '<div class="verdict">' +
    (mo
      ? '<p class="say">' + t("honest.basis.market", {
          deals: b(num(s.paid_deals)), year: city.market ? city.market.year : "",
        }) + "</p>" +
        ((city.market || {}).basis === "base_value"
          ? '<p class="say">' + t("honest.base") + "</p>" : "")
      : '<p class="say">' + t("honest.basis", {
          deals: b(num(s.paid_deals)), listings: b(num(s.listings)),
        }) + "</p>" +
        ((city.market || {}).basis === "base_value"
          ? '<p class="say">' + t("honest.base") + "</p>" : "") + ladder() +
        (studyHref() ? '<p class="say">' + t("honest.study", {
          n: b(esc(num(auctionStudy().building.n))), link: studyLink(esc(t("study.link"))),
        }) + "</p>" : "") +
        '<p class="say">' + t("honest.head") + "</p>") +
    (city.shapes ? '<p class="say">' + t("honest.map", {
      source: t(city.shapes.source),
      kind: t(city.shapes.exact ? "honest.map.exact" : "honest.map.inferred"),
    }) + "</p>" : "") +
    (lentParts
      ? '<p class="say">' + t("honest.chain", {
          why: t(s.paid_deals ? "honest.chain.why.some" : "honest.chain.why.none"),
          what: lentParts,
        }) + "</p>"
      : "") +
    '<p class="say">' + t("honest.withheld") + "</p></div>" + footer();
}

/* The method, drawn instead of described.
   A listing price is what the seller asks; ITBI says what was paid; finished
   auctions say what the hammer takes off that. Three numbers on one scale is
   the whole argument against a discount quoted off a bank's appraisal, and it
   is the one thing the first version of this site had that this one did not. */
function ladder() {
  var ch = city.chain || {};
  if (!ch.asking_premium || !ch.auction_factor) return "";
  var paid = 1 / ch.asking_premium;
  var own = ch.zones > 0;

  function rung(lab, share, sub, end) {
    return '<div class="rung' + (end ? " is-end" : "") + '">' +
      '<div class="rl">' + t(lab) + "</div>" +
      '<div class="rv">' + Math.round(share * 100) + "%</div>" +
      '<div class="rs">' + sub + "</div></div>";
  }
  function mul(x, lab) {
    return '<div class="mul"><span>×' + x.toFixed(3) + "</span>" + t(lab) + "</div>";
  }

  return '<div class="ladder">' +
    rung("chain.asking.label", 1,
         own ? t("chain.asking.sub", { zones: num(ch.zones), city: esc(city.nome) })
             : t("chain.asking.sub_borrowed"), false) +
    mul(paid, "chain.step.premium") +
    rung("chain.paid.label", paid,
         own ? t("chain.paid.sub") : t("chain.paid.sub_borrowed"), false) +
    mul(ch.auction_factor, "chain.step.factor") +
    rung("chain.hammer.label", ch.hammer_over_asking,
         t("chain.hammer.sub", { n: num(ch.n_auction) }), true) +
    "</div>";
}

function footer() {
  return '<p class="foot">' +
    link("/all", t("nav.all")) + " · " + link("/archive", esc(t("archive.nav"))) + " · " + link("/honest", t("nav.honest")) +
    (studyHref() ? " · " + studyLink(esc(t("foot.study"))) : "") + "<br>" +
    footNote() + "</p>" + langbar();
}

/* What the data is, and what we count. The second half is short on purpose:
 * a site that measures its readers without cookies can say so in one line
 * instead of sending them to a policy nobody opens. */
function footNote() {
  var stamp = D.generated
    ? t("seo.dataset.date", { date: D.generated }) + " "
    : t("seo.dataset.unknown") + " ";
  return esc(stamp + t("seo.dataset.notice")) + " " + t("foot.privacy") +
    ' <a href="' + (window.__BASE__ || "") + '/privacidade/">' + esc(t("az.queue.privacy")) + '</a>';
}

/* Down here on purpose. The runtime already picks the visitor's language from
   the browser, so this is a correction and not a first move; the header on a
   390px phone has no room for a third control. Each language is a real link to
   a real URL, so it survives a page with no JS. */
function langbar() {
  // What the *shipped page* will carry, not what this build tab happens to
  // hold. The pre-render renders every page in a shell loaded with all three
  // catalogues but writes only one of them into the file, so reading
  // LANG.langs here baked a three-way switcher into 9 318 pages where two of
  // the three links changed nothing: ?lang=ru on a flat page finds no Russian
  // catalogue and re-renders in Portuguese. Dead controls, and an hreflang
  // pointing at a URL that is not in that language, which Search Console
  // reports as an error.
  var all = window.__SHIP_LANGS__ || LANG.langs;
  if (all.length < 2) return "";
  return '<p class="langs">' + all.map(function (c) {
    var name = esc(LANG.names[c]);
    if (c === LANG.code) return '<b lang="' + c + '" aria-current="true">' + name + "</b>";
    return '<a lang="' + c + '" data-lang="' + c + '" hreflang="' + c +
      '" href="?lang=' + c + '">' + name + "</a>";
  }).join('<i aria-hidden="true">·</i>') + "</p>";
}

function back(url, label) {
  return '<a class="back" href="' + url + '">' +
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"' +
    ' stroke-linecap="round" stroke-linejoin="round"><path d="M10 3L5 8l5 5"/></svg>' +
    esc(label) + "</a>";
}

/* ---- routing --------------------------------------------------- */

/* Real paths, not hash fragments.
 *
 *   /leilao-de-imoveis/rio-de-janeiro-rj/copacabana/
 *
 * One page, one URL, one thing a search engine can hold. The keyword sits in
 * the path because that is the phrase a Brazilian types; the UF stays on the
 * city because "são gonçalo" alone names two places.
 *
 * Call sites still pass the short internal forms ("/a/COPACABANA", "/all") and
 * this is the single place that knows what they look like on the wire. */
var ROOT = "/leilao-de-imoveis";
var SEG = { all: "todos-os-lotes", archive: "arquivo", honest: "como-calculamos", lot: "lote", rua: "rua",
  study: "quanto-desconta-o-leilao", guide: "guias" };

/* A lot's URL carries what the lot is, not what the database calls it:
 *   /lote/apartamento-64m2-penha-circular-0e2af7f775f1e45c/
 * The id is the last segment so the address stays unique when two flats in one
 * street share a size, and the words in front of it are the ones somebody
 * would actually type. An opaque id here is the mistake the largest competitor
 * made 36 530 times.
 *
 * These URLs are permanent. When the auction ends the page does not go away —
 * what happened to a lot is the one thing nobody in this market publishes. */
function lotSlug(r) {
  var stable = lifecycle(r).slug;
  if (typeof stable === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(stable)) return stable;
  var bits = [];
  if (r[C.tipo]) bits.push(slugify(String(r[C.tipo]).replace(/s$/, "")));
  if (r[C.area]) bits.push(Math.round(r[C.area]) + "m2");
  if (r[C.bairro]) bits.push(slugify(r[C.bairro]));
  bits.push(String(r[C.id]));
  return bits.filter(Boolean).join("-");
}

function slugify(s) {
  return String(s == null ? "" : s)
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function cityBase(c) {
  var x = c || city;
  return ROOT + "/" + (x.uf ? x.uf + "/" : "") + (x.cslug || x.slug) + "/";
}

function href(path) {
  var base = cityBase();
  var p = path || "/";
  if (p === "/home") return "/";
  if (p === "/" || p === "") return base;
  if (p === "/all") return base + SEG.all + "/";
  if (p === "/archive") return base + SEG.archive + "/";
  if (p === "/honest") return base + SEG.honest + "/";
  var m = /^\/a\/(.*)$/.exec(p);
  if (m) return base + slugOf(decodeURIComponent(m[1])) + "/";
  m = /^\/r\/(.*)$/.exec(p);
  if (m) {
    var st = city.streets && city.streets.d[decodeURIComponent(m[1])];
    return st ? base + SEG.rua + "/" + st.slug + "/" : base;
  }
  m = /^\/l\/(.*)$/.exec(p);
  if (m) {
    var id = decodeURIComponent(m[1]);
    return base + SEG.lot + "/" + (lotById[id] ? lotSlug(lotById[id]) : id) + "/";
  }
  return base;
}

/* An area's URL is its display name, flattened. The raster key is upper-case
 * and accent-stripped for matching; a reader's link should not be. */
function slugOf(key) { return slugToKey.rev[key] || slugify(areaName(key)); }

/* One path in, one screen out. Kept separate from the page it is drawn on so
 * the build can walk every route in a single tab without navigating: the
 * pre-render calls this, takes the markup, and writes a file. */
/* Whether the screen just drawn belongs to a city. The header's picker reads
 * it: on the country page and on the not-found page the answer is no, and a
 * control labelled with whichever city happened to be indexed last would be
 * telling the reader something untrue about where they are. */
var atCity = true;

function screenFor(path) {
  var p = String(path || "/").replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  if (p[0] === ROOT.replace(/^\//, "")) {
    p = p.slice(1);
    if (!p.length) return null; // No catalogue or UF-only landing pages exist.
  }

  // <uf>/<cidade>, with the old glued form still understood so a link that is
  // already out in the world does not break.
  // Nothing before the city: the country page. It is the only screen that does
  // not need one, so it is checked before the lookup that would fail.
  atCity = false;
  if (!p.length) return screenHome();
  if (p.length === 1 && p[0] === "404") return screenNotFound();
  // A guide belongs to no city: /leilao-de-imoveis/guias/<slug>/.
  if (p[0] === SEG.guide) {
    var guide = p.length === 2 ? guideBySlug(p[1]) : null;
    return guide ? screenGuide(guide) : null;
  }
  atCity = true;

  var named = D.cities.filter(function (c) {
    return (c.uf === p[0] && (c.cslug || c.slug) === p[1]) || c.slug === p[0];
  })[0];
  if (!named) return null;
  if (named.uf === p[0]) p = p.slice(1);
  if (named.slug !== city.slug) { indexCity(named); paintPick(); }
  p = p.slice(1);

  if (!p.length) return screenCity();
  if (p[0] === SEG.archive) {
    var archivePage = archivePageNumber(path);
    return archivePage ? screenArchive(archivePage) : null;
  }
  if (p[0] === SEG.all) {
    var page = allPageNumber(path);
    return page ? screenAll(page) : null;
  }
  if (p.length === 1 && p[0] === SEG.honest) return screenHonest();
  if (p.length === 1 && p[0] === SEG.study) return screenStudy();
  if (p.length === 2 && p[0] === SEG.lot) {
    var lot = lotById[idFromSlug(decodeURIComponent(p[1]))];
    return lot && lotSlug(lot) === p[1] ? screenLot(lot[C.id]) : null;
  }
  if (p.length === 2 && p[0] === SEG.rua) {
    var sc = streetBySlug[decodeURIComponent(p[1] || "")];
    return sc ? screenStreet(sc) : null;
  }
  var key = slugToKey.fwd[p[0]];
  return p.length === 1 && key ? screenArea(key) : null;
}

function pageTrail(path) {
  var guide = guideForPath(path);
  if (guide) return [{ path: "/", name: t("seo.brazil") }, { path: path, name: guidePick(guide.h1) }];
  if (!atCity || path === "/404") return [];
  var trail = [{ path: "/", name: t("seo.brazil") },
    { path: cityBase(), name: city.nome }];
  if (path === cityBase()) return trail;
  var archivedPage = archivePageNumber(path);
  if (archivedPage) {
    if (archivedPage > 1) trail.push({ path: archivePageHref(1), name: t("archive.nav") });
    trail.push({ path: path, name: archivedPage > 1 ? pageLabel(archivedPage) : t("archive.nav") });
    return trail;
  }
  var page = allPageNumber(path);
  if (page > 1) {
    trail.push({ path: allPageHref(1), name: t("nav.all") });
    trail.push({ path: path, name: pageLabel(page) });
    return trail;
  }
  var parts = path.split("/").filter(Boolean), last = parts[parts.length - 1];
  var key = null, name = "";
  if (parts[parts.length - 2] === SEG.lot) {
    var r = lotById[idFromSlug(last)];
    if (!r) return [];
    key = areaOf(r);
    name = title(r[C.end] || r[C.tipo] || t("lot.fallback"));
    var lotStreet = streetCodeForLot(r);
  } else if (parts[parts.length - 2] === SEG.rua) {
    var st = city.streets.d[streetBySlug[last]];
    if (!st) return [];
    key = st.bairro;
    name = title(st.name);
  } else if (slugToKey.fwd[last]) {
    name = areaName(slugToKey.fwd[last]);
  } else if (last === SEG.study) {
    name = t("study.nav");
  } else {
    name = t(last === SEG.all ? "nav.all" : "nav.honest");
  }
  if (key && slugToKey.rev[key]) {
    trail.push({ path: href("/a/" + encodeURIComponent(key)), name: areaName(key) });
  }
  if (lotStreet && city.streets && city.streets.d[lotStreet]) {
    var lotSt = city.streets.d[lotStreet];
    if (streetBySlug[lotSt.slug]) {
      trail.push({ path: href("/r/" + encodeURIComponent(lotStreet)), name: title(lotSt.name) });
    }
  }
  trail.push({ path: path, name: name });
  return trail;
}

/* Sitemap dates come only from public lifecycle, evidence and report dates.
 * A scope page can truthfully use the maximum such date among the rows it
 * actually contains; it never falls back to the build timestamp. */
function lotLastmodForRow(r) {
  if (!r) return null;
  var lc = lifecycle(r), dates = [];
  function remember(value) {
    var valid = archiveDate(value), day = valid && valid.slice(0, 10);
    if (day && day <= dateReference) dates.push(day);
  }
  // Only days the page changed: seen, left the list, archived, an event.
  // last_seen_at / last_checked_at move on every import and say nothing new
  // (30 Nov 2026: 5,966 of 7,720 sitemap lots claimed the last import day).
  [lc.first_seen_at, lc.first_source_observed_at, lc.missing_since,
    lc.archived_at].forEach(remember);
  if (lc.outcome) remember(lc.outcome.observed_at);
  var savedAnalysis = documentReportFor(r[C.id]);
  if (savedAnalysis) remember(savedAnalysis.analyzed_at || savedAnalysis.captured_at);
  (Array.isArray(lc.history) ? lc.history : []).forEach(function (event) {
    if (event) remember(event.observed_at);
  });
  dates.sort();
  return dates.length ? dates[dates.length - 1] : null;
}

function scopeLastmod(rows) {
  var dates = (Array.isArray(rows) ? rows : []).map(lotLastmodForRow).filter(Boolean);
  dates.sort();
  return dates.length ? dates[dates.length - 1] : null;
}

function lotLastmod(path) {
  var parts = String(path || "").split("/").filter(Boolean);
  if (parts.length < 2 || parts[parts.length - 2] !== SEG.lot) return null;
  var r = lotById[idFromSlug(parts[parts.length - 1])];
  return r && lotSlug(r) === parts[parts.length - 1] ? lotLastmodForRow(r) : null;
}

function routeLastmod(path) {
  if (guideForPath(path)) return null;
  var parts = String(path || "").split("/").filter(Boolean);
  var last = parts[parts.length - 1] || "";
  if (parts[parts.length - 2] === SEG.lot) return lotLastmod(path);
  if (parts[parts.length - 2] === SEG.rua && streetBySlug[last]) {
    return scopeLastmod(lotsByStreet[streetBySlug[last]] || []);
  }
  if (slugToKey.fwd[last]) {
    var key = slugToKey.fwd[last];
    return scopeLastmod((byArea[key] || []).concat(historyByArea[key] || []));
  }
  if (path === cityBase()) return scopeLastmod(city.rows);
  return null;
}

/* The build's only entry point. Loads once with the whole dataset, is then
 * asked for one path at a time, and hands back everything a file needs: the
 * markup, the head, and the links out. No navigation, no reload — the data is
 * already in memory, so a route costs milliseconds and all of them together
 * cost minutes.
 *
 * It exists because the site's product is a number. A number that is born in
 * this file and never reaches the HTML does not exist for anything that does
 * not run JavaScript — and the crawlers behind ChatGPT, Claude and Perplexity
 * measurably do not. */
window.__render__ = function (path) {
  var html = screenFor(path);
  if (html == null) return null;
  var box = document.createElement("div");
  box.innerHTML = html;
  var links = [];
  [].forEach.call(box.querySelectorAll("a[href^='/']"), function (a) {
    links.push(a.getAttribute("href"));
  });
  return {
    body: html,
    city: atCity ? city.slug : "",
    split: pageUsesSideColumn(path, html),
    lot: isLotRoute(path),
    head: headFor(path),
    breadcrumbs: pageTrail(path),
    lastmod: routeLastmod(path),
    links: links,
  };
};

function isLotRoute(path) {
  var parts = String(path || "/").split("/").filter(Boolean);
  return parts.length >= 2 && parts[parts.length - 2] === SEG.lot;
}

/* A lot gallery contains an image with class `shot`, but it is content, not a
 * sidebar.  The former broad selector saw that nested image and created a
 * second desktop grid column with nothing in it.  Only screens that explicitly
 * emit `.side` may use the split layout; lot pages keep the available width.
 */
function pageUsesSideColumn(path, html) {
  return !isLotRoute(path) && /class="side(?:\s|")/.test(String(html || ""));
}

window.__homeCityFragment__ = function (slug) {
  var chosen = D.cities.filter(function (c) { return c.slug === slug; })[0];
  if (!chosen) return null;
  var before = city;
  var html = homeMap(chosen);
  indexCity(before);
  return html;
};

/* What the head of this page should say. Kept next to the screens so a new
 * screen cannot quietly ship with the site-wide title. */
function cityPrep() { return t("city.prep." + city.slug, null, t("city.prep")); }

function headFor(path) {
  var p = String(path || "/").replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  var last = p[p.length - 1] || "";
  var base = { title: t("meta.title"), desc: t("meta.desc"), canonical: path };
  if (p.length === 1 && p[0] === "404") {
    return { title: t("head.nf.title"), desc: t("nf.p"), canonical: path, noindex: true };
  }
  if (!p.length) {
    var n = national();
    base.title = t("head.home.title");
    base.desc = t("head.home.desc", {
      lots: lots(n.lots),
      cities: num(D.cities.length) + " " + plur("unit.city", D.cities.length),
    });
    return base;
  }
  var guide = guideForPath(path);
  if (guide) {
    base.title = guidePick(guide.title);
    base.desc = guidePick(guide.description);
    return base;
  }
  if (!city) return base;
  var name = city.nome;
  if (p[p.length - 2] === SEG.rua && streetBySlug[last]) {
    var stx = city.streets.d[streetBySlug[last]];
    var main = stx.f || stx.h;
    base.title = fitTitle([
      t("head.street.title", { street: title(stx.name), city: name }),
      t("head.street.title.short", { street: title(stx.name), city: name }),
    ]);
    base.desc = main ? t("head.street.desc", {
      street: title(stx.name), district: areaName(stx.bairro),
      year: city.streets.year, value: money(main[0]), n: num(main[1]),
    }) : title(stx.name) + ", " + name + ". " + t("scope.dossier.note");
    if (!streetIndexable(streetBySlug[last])) base.noindex = true;
  } else if (slugToKey.fwd[last]) {
    var st = areaStat(slugToKey.fwd[last]);
    var av = { name: areaName(st.key), city: name };
    base.title = fitTitle(caixaPresence(st.rows) ? [
      t("head.area.title.caixa", av), t("head.area.title.caixa.short", av), t("head.area.title.caixa.bare", av),
    ] : [t("head.area.title", av), t("head.area.title.short", av)]);
    base.desc = t("head.area.desc", {
      name: areaName(st.key), city: name,
      lots: lots(st.n), below: num(st.below), rel: num(st.rel),
    });
    if (!areaSeoEligible(st.key)) base.noindex = true;
    if (st.n && !st.rel) {
      // "0 of 0 with a reliable estimate" is true and useless; say what the
      // page does carry instead.
      base.desc = t(hasAreaMarket(st.key) ? "head.area.desc.norel.market" : "head.area.desc.norel.catalog", {
        name: areaName(st.key), city: name, lots: lots(st.n),
      });
    }
    if (!st.n) {
      base.desc = areaName(st.key) + ", " + name + ". " + emptyAreaText(st.key);
    }
    var note = districtNote(st.key);
    if (note) {
      base.desc = t("head.area.desc.note", {
        teaser: note.teaser, lots: lots(st.n), name: areaName(st.key), city: name,
      });
    }
  } else if (last === SEG.study && auctionStudy()) {
    var sb = auctionStudy().building, sy = auctionStudy().years;
    base.title = t("head.study.title", { city: name, median: pct(sb.median, false) });
    base.desc = t("head.study.desc", {
      n: num(sb.n), from: sy[0].year, to: sy[sy.length - 1].year,
      median: pct(sb.median, false), above: pct(sb.at_or_above, false),
    });
  } else if (last === SEG.honest) {
    base.title = t("head.honest.title", { city: name });
    base.desc = t("head.honest.desc", { city: name });
  } else if (p[p.length - 2] === SEG.lot) {
    var r = lotById[idFromSlug(last)];
    var what = r ? lotMetaSubject(r) : t("lot.fallback");
    var where = r && r[C.bairro] ? metaText(title(r[C.bairro]), 32) : name;
    var ref = r ? lotReference(r) : "";
    var address = r ? metaText(title(r[C.end] || where), 88) : where;
    var facts = r ? lotMetaFacts(r) : what;
    base.title = r ? lotTitle(r) : t("head.lot.title", { what: what, place: name, sale: t("head.lot.sale") });
    base.desc = metaText(t("head.lot.desc", {
      what: what, where: where, city: name, address: address, facts: facts, ref: ref,
      reftext: t("lot.reference", { ref: ref }),
    }), 245);
    if (r && !isCurrent(r)) {
      base.title = t(STATUS_KEY[lotStatus(r)]) + ' · ' + what + ' · ' + ref;
      base.desc = address + ', ' + name + '. ' + t("archive.removal.notice") + ' ' +
        t("archive.price.last") + ': ' + priceText(lastAdvertisedPrice(r)) + '. ' +
        t("lot.reference", { ref: ref });
    }
    if (!lotIndexable(r)) base.noindex = true;
  } else if (archivePageNumber(path)) {
    var archivePage = archivePageNumber(path);
    base.title = t("archive.h1", { city: name });
    base.desc = t("archive.lede", { n: num(archiveRows().length) });
    if (archivePage > 1) {
      base.title += ' · ' + pageLabel(archivePage);
      base.desc = pageLabel(archivePage) + ' / ' + archivePageCount() + '. ' + base.desc;
    }
  } else if (allPageNumber(path)) {
    var page = allPageNumber(path);
    base.title = t("head.all.title", { city: name });
    base.desc = t("head.all.desc", { city: name, lots: lots(city.stats.lots) });
    if (page > 1) {
      base.title += " · " + pageLabel(page);
      base.desc = pageLabel(page) + " / " + allPageCount() + ". " + base.desc;
    }
  } else {
    base.title = fitTitle([
      t(cityCaixaKey("head.city.title"), { prep: cityPrep(), city: name }),
      t("head.city.title", { prep: cityPrep(), city: name }),
    ]);
    base.desc = marketOnly()
      ? t("head.city.desc.market", {
          city: name, lots: lots(city.stats.lots), districts: num(mktDistricts()),
        })
      : t("head.city.desc", {
          city: name, lots: lots(city.stats.lots), below: num(city.stats.below),
        });
    if (!citySeoEligible(city)) base.noindex = true;
  }
  return base;
}

function render() {
  var html = screenFor(location.pathname);
  if (html == null) {
    // Nothing here names a city — send the reader to the remembered one rather
    // than to an empty page.
    location.replace(cityBase());
    return;
  }
  var view = $("view");
  view.innerHTML = html;
  // A gallery image is not a desktop sidebar.  Keep a lot page wide unless
  // the renderer deliberately emitted a `.side` column.
  view.className = "wrap" + (isLotRoute(location.pathname) ? " lot-page" : "") +
    (pageUsesSideColumn(location.pathname, html) ? " split" : "");
  window.scrollTo(0, 0);
  wire();
}

function wireGallery(root) {
  var gallery = root && root.querySelector ? root.querySelector("[data-gallery]") : null;
  if (!gallery) return;
  var hero = gallery.querySelector("[data-gallery-hero]");
  var thumbs = [].slice.call(gallery.querySelectorAll("[data-gallery-index]"));
  var prev = gallery.querySelector("[data-gallery-prev]");
  var next = gallery.querySelector("[data-gallery-next]");
  var count = gallery.querySelector("[data-gallery-count]");
  var total = Number(gallery.getAttribute("data-gallery-total")) || thumbs.length;
  if (!hero || total < 2 || thumbs.length < 2) return;
  gallery.setAttribute("tabindex", "0");

  function select(index, moveFocus) {
    index = Math.max(0, Math.min(total - 1, index));
    var button = thumbs[index], image = button && button.querySelector("img");
    if (!button || !image) return;
    hero.setAttribute("src", image.getAttribute("src") || "");
    hero.setAttribute("alt", button.getAttribute("data-gallery-alt") || button.getAttribute("aria-label") || "");
    thumbs.forEach(function (item, i) {
      item.setAttribute("aria-current", i === index ? "true" : "false");
    });
    if (count) count.textContent = galleryText("count", index + 1, total);
    if (prev) prev.disabled = index === 0;
    if (next) next.disabled = index === total - 1;
    if (moveFocus) button.focus();
  }
  thumbs.forEach(function (button, index) {
    button.addEventListener("click", function () { select(index, false); });
  });
  if (prev) prev.addEventListener("click", function () {
    var current = thumbs.findIndex(function (item) { return item.getAttribute("aria-current") === "true"; });
    select(current - 1, true);
  });
  if (next) next.addEventListener("click", function () {
    var current = thumbs.findIndex(function (item) { return item.getAttribute("aria-current") === "true"; });
    select(current + 1, true);
  });
  gallery.addEventListener("keydown", function (event) {
    var current = thumbs.findIndex(function (item) { return item.getAttribute("aria-current") === "true"; });
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault(); select(current - 1, true);
    } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault(); select(current + 1, true);
    } else if (event.key === "Home") {
      event.preventDefault(); select(0, true);
    } else if (event.key === "End") {
      event.preventDefault(); select(total - 1, true);
    }
  });
  select(0, false);
}

function wire() {
  if (window.ANALYZE) window.ANALYZE.wire();
  var near = $("near");
  if (near) near.addEventListener("click", askNear);
  wireCity($("view"));
  wireGallery($("view"));
  wireDocumentReport($("view"));
}

/* Asked for only on a tap, used only in the browser, never sent anywhere. */
function askNear() {
  var msg = $("nearmsg");
  if (!navigator.geolocation) { msg.textContent = t("near.nogeo"); return; }
  msg.textContent = t("near.asking");
  navigator.geolocation.getCurrentPosition(function (pos) {
    var la = pos.coords.latitude, lo = pos.coords.longitude, best = null, bd = 1e9;
    Object.keys(byArea).forEach(function (k) {
      var rs = byArea[k].filter(function (r) { return r[C.lat]; });
      if (!rs.length) return;
      var d = Math.pow(rs[0][C.lat] - la, 2) + Math.pow((rs[0][C.lon] - lo) * 0.9, 2);
      if (d < bd) { bd = d; best = k; }
    });
    if (!best || bd > 0.09) {
      msg.textContent = t("near.outside", { city: city.nome });
      return;
    }
    msg.textContent = "";
    location.assign(href("/a/" + encodeURIComponent(best)));
  }, function () {
    msg.textContent = t("near.denied");
  }, { timeout: 8000, maximumAge: 600000 });
}

/* ---- boot ------------------------------------------------------ */

if (window.__D__ && Array.isArray(D.cities)) {
  var saved = null;
  try { saved = localStorage.getItem("city"); } catch (e) { /* private mode */ }
  indexCity(D.cities.filter(function (c) { return c.slug === saved; })[0] || guessCity());
  paintPick();

  // No client-side router: every link is a real URL and every URL is a real
  // file. The brand is an anchor like any other.
  var brand = document.querySelector(".brand");
  if (brand) brand.setAttribute("href", "/");
  render();
} else {
  /* Generated pages already contain their body and their SSR map iframe. The
   * static runtime only attaches gallery behavior; it never re-renders the
   * page or touches map/network state. */
  wireGallery(document);
  wireDocumentReport(document);
}
