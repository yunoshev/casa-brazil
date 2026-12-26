import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../v2/app.js', import.meta.url), 'utf8');
const functions = source.split('/* ---- boot ')[0];
const content = JSON.parse(readFileSync(new URL('../content/guides.json', import.meta.url)));
const cols = ['id', 'src', 'bairro', 'end', 'tipo', 'area', 'quartos', 'preco', 'hammer',
  'margin', 'mkt', 'aval', 'avalpct', 'n', 'ring', 'conf', 'jud', 'mod', 'data', 'link', 'promised', 'why'];
const row = fields => cols.map(k => fields[k] ?? null);
const STAMP = '2026-12-26T09:00:00Z';
const ROOT = '/leilao-de-imoveis/guias/';

function summary(n, median, p25, p75, above, over = 20) {
  return { n, median, p25, p75, at_or_above: above, over_40: over };
}
const STUDY = {
  city: 'sao-paulo-sp', measured_at: '2026-10-10T16:38:19Z', data_until: '2026-06-26',
  source_url: 'https://www.prefeitura.sp.gov.br/itbi', min_comps: 5, auction_deeds: 28275,
  building: summary(5169, 26.4, 10.2, 37.6, 15.5, 20.5),
  block: summary(12344, 29.2, 11.6, 42.8, 15.2),
  years: [2024, 2025, 2026].map((year, i) => ({ year, ...summary(200 + i, 25 + i, 15, 38, 9) })),
  periods: [
    { from: 2006, to: 2012, ...summary(1980, 22.2, 4.7, 36.7, 19.9) },
    { from: 2013, to: 2019, ...summary(1388, 27.5, 7.8, 38.7, 18.9) },
    { from: 2020, to: 2026, ...summary(1801, 28.9, 18.3, 37.7, 8.1) },
  ],
  price_thirds: [summary(1727, 22.9, 4.2, 35.4, 21), summary(1733, 28.2, 15, 38, 12), summary(1709, 27.7, 12, 39, 13)],
};

/* `listed` Caixa lots in the newest list, half Venda Direta Online at 50% of
 * the appraisal, half Leilão SFI at 100%; every lot opens above the typical
 * hammer price unless `margin` says otherwise. Plus two court lots. */
function rio({ listed = 60, margin = -10, stamped = true } = {}) {
  const rows = [], lifecycle = {};
  for (let i = 0; i < listed; i++) {
    const id = 'cx' + i, vdo = i % 2 === 0;
    rows.push(row({
      id, src: 'caixa', bairro: i % 3 ? 'COPACABANA' : 'TIJUCA', end: 'Rua Teste, ' + i, tipo: 'apartamento',
      area: 60, preco: 100000, aval: vdo ? 200000 : 100000, mkt: 125000, margin, conf: 'ok', ring: 400,
      mod: vdo ? 'Venda Direta Online' : 'Leilão SFI - Edital Único', data: '2026-12-26',
      link: 'https://venda-imoveis.caixa.gov.br/sistema/detalhe-imovel.asp?hdnimovel=' + (1000 + i),
    }));
    lifecycle[id] = stamped ? {
      status: 'unverified', slug: id, first_seen_at: null, positive_source_observed_at: STAMP,
      first_source_observed_at: STAMP, last_seen_at: STAMP, last_checked_at: STAMP,
      missing_since: null, archived_at: null, history: [],
    } : {};
  }
  for (let i = 0; i < 2; i++) {
    rows.push(row({ id: 'jud' + i, src: 'leilaoimovel', bairro: 'TIJUCA', end: 'Rua Juiz, ' + i,
      tipo: 'apartamento', area: 70, preco: 300000, jud: 1, data: '2026-12-20', link: 'https://example.org/' + i }));
  }
  return {
    slug: 'rio-de-janeiro-rj', uf: 'rj', cslug: 'rio-de-janeiro', nome: 'Rio de Janeiro', cidade: 'RIO DE JANEIRO',
    rows, lifecycle, market: {}, stats: {},
    shapes: { nice: { COPACABANA: 'Copacabana', TIJUCA: 'Tijuca' }, d: {}, at: {}, of: {} },
    chain: { hammer_over_asking: 0.646, basis: 'transferred' },
  };
}
function sp() {
  return {
    slug: 'sao-paulo-sp', uf: 'sp', cslug: 'sao-paulo', nome: 'São Paulo', cidade: 'SAO PAULO',
    rows: [], lifecycle: {}, market: {}, stats: {}, shapes: { nice: {}, d: {}, at: {}, of: {} },
    chain: { hammer_over_asking: 0.604867, n_auction: 5169, basis: 'measured' },
  };
}

function runtime({ cities = [rio(), sp()], study = STUDY, guides = content.guides } = {}) {
  const cat = JSON.parse(readFileSync(new URL('../i18n/pt.json', import.meta.url)));
  const LANG = { code: 'pt', langs: ['pt'], names: { pt: 'Português' }, num: v => String(Math.round(v)), money: String,
    pct: (v, sign) => (v < 0 ? '−' : sign === false ? '' : '+') + Math.abs(v).toFixed(Math.abs(v) < 10 ? 1 : 0) + '%',
    plur: (key, n) => cat[`${key}.${n === 1 ? 'one' : 'other'}`] || key,
    t: (key, vars = {}, fallback) => (cat[key] || fallback || `[${key}]`).replace(/\{(\w+)\}/g, (s, k) => vars?.[k] ?? s) };
  const window = { __D__: { cols, cities, auction_study: study, guides }, __SHIP_LANGS__: ['pt'] };
  const ctx = vm.createContext({ window, LANG, URL, document: {
    createElement: () => ({ innerHTML: '', querySelectorAll: () => [] }),
  } });
  vm.runInContext(functions, ctx);
  ctx.indexCity(cities[0]);
  ctx.dateReference = '2026-12-26';
  return ctx;
}

const path = g => ROOT + g.slug + '/';
const words = html => html.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length;

test('each guide renders its heading, sections, questions, sources and the legal note', () => {
  const ctx = runtime();
  for (const g of content.guides) {
    const html = ctx.screenFor(path(g));
    assert.equal(typeof html, 'string', g.slug);
    assert.equal((html.match(/<h1>/g) || []).length, 1);
    assert.ok(html.includes('<h1>' + ctx.esc(g.h1.pt) + '</h1>'), g.slug);
    assert.doesNotMatch(html, /\[[a-z]+(\.[a-z0-9]+)+\]/, `${g.slug}: a missing i18n key`);
    assert.doesNotMatch(html, /\{\??[a-z_]+\}/, `${g.slug}: an unfilled figure`);
    assert.doesNotMatch(html, /\]\(/, `${g.slug}: a link that did not resolve`);
    // Every section of the copy, then the sources.
    assert.equal((html.match(/<section class="sec study guide"/g) || []).length, g.sections.length + 1);
    assert.equal((html.match(/<h3>/g) || []).length, g.faq.length);
    for (const s of g.sources) assert.ok(html.includes(`href="${ctx.esc(s.url)}"`), `${g.slug}: ${s.id}`);
    assert.equal((html.match(/não é consultoria jurídica/gi) || []).length, 2);
    for (const other of content.guides.filter(x => x.id !== g.id)) assert.ok(html.includes(`href="${path(other)}"`));
    assert.ok(words(html) >= 1200, `${g.slug}: ${words(html)} words`);
  }
});

test('the figures come from the newest Caixa list, not from the copy', () => {
  const ctx = runtime();
  const facts = ctx.guideFacts();
  assert.equal(facts.list_date, '2026-12-26');
  assert.equal(facts.caixa_n, '60');
  assert.equal(facts.cities_n, '2');
  assert.equal(facts.direct_ratio, '50%');
  assert.equal(facts.sfi_ratio, '100%');
  assert.equal(facts.open_ratio, '80%');
  assert.equal(facts.below_pct, '0%');
  assert.equal(facts.hammer_ratio, '60%', 'the measured São Paulo chain, not a transferred factor');
  assert.equal(facts.jud_n, '2');
  assert.equal(facts.study_median, '26%');
  assert.equal(facts.median_above, true);
  assert.equal(facts.median_below, false);
  const html = ctx.screenFor(path(content.guides[0]));
  assert.match(html, /Na lista da Caixa em 2026-12-26, as 2 cidades que acompanhamos somavam 60 imóveis\./);
  assert.match(html, /o imóvel mediano da lista não está barato para um leilão/);
  assert.doesNotMatch(html, /O imóvel mediano da lista abre abaixo/);
  assert.match(html, /<th scope="row">Venda Direta Online<\/th><td>30<\/td><td>50%<\/td><td>50%<\/td>/);
  assert.match(html, /href="\/leilao-de-imoveis\/sp\/sao-paulo\/quanto-desconta-o-leilao\/">veja o estudo<\/a>/);
});

test('the direction sentence follows the median lot', () => {
  const html = runtime({ cities: [rio({ margin: 12 }), sp()] }).screenFor(path(content.guides[0]));
  assert.match(html, /O imóvel mediano da lista abre abaixo/);
  assert.doesNotMatch(html, /não está barato para um leilão/);
});

test('every figure a guide names is one the page computes', () => {
  const facts = runtime().guideFacts();
  const named = new Set(JSON.stringify(content).match(/\{\??[a-z_]+\}/g).map(x => x.slice(1, -1).replace(/^\?/, '')));
  for (const name of named) assert.ok(name in facts, `guides.json names {${name}}, guideFacts never computes it`);
});

test('without a list or a study the paragraphs that need them are left out, never printed with a hole', () => {
  const ctx = runtime({ cities: [rio({ stamped: false }), sp()], study: null });
  const facts = ctx.guideFacts();
  assert.equal(facts.caixa_n, undefined);
  assert.equal(facts.study_median, undefined);
  for (const g of content.guides) {
    const html = ctx.screenFor(path(g));
    assert.doesNotMatch(html, /\{\??[a-z_]+\}/);
    assert.doesNotMatch(html, /quanto-desconta-o-leilao/);
    assert.doesNotMatch(html, /Na lista da Caixa em/);
  }
  assert.match(ctx.screenFor(path(content.guides[0])), /A lista da Caixa não está disponível/);
});

test('head, trail and links: the guides are national pages reached from home and every city', () => {
  const ctx = runtime();
  for (const g of content.guides) {
    const head = ctx.headFor(path(g));
    assert.equal(head.title, g.title.pt);
    assert.equal(head.desc, g.description.pt);
    assert.equal(head.canonical, path(g));
    assert.ok(!head.noindex);
    assert.deepEqual(Array.from(ctx.pageTrail(path(g)), x => x.path), ['/', path(g)]);
    assert.equal(ctx.routeLastmod(path(g)), null);
  }
  const home = ctx.screenFor('/');
  const city = ctx.screenFor(ctx.cityBase());
  for (const g of content.guides) {
    assert.ok(home.includes(`href="${path(g)}"`), 'home links ' + g.slug);
    assert.ok(city.includes(`href="${path(g)}"`), 'city links ' + g.slug);
  }
  assert.equal(ctx.screenFor(ROOT + 'guia-que-nao-existe/'), null);
  assert.equal(ctx.screenFor(ROOT), null);
  assert.equal(ctx.screenFor('/'), home, 'rendering a guide restores the city it indexed');
});

test('no guides in the payload: no block, no page', () => {
  const ctx = runtime({ guides: null });
  assert.doesNotMatch(ctx.screenFor('/'), /guias\//);
  assert.equal(ctx.screenFor(path(content.guides[0])), null);
});
