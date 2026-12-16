// Bakes the Clay County business listings from the published Google Sheet CSV
// into index.html, so search engines and AI crawlers can read them without JavaScript.
// layout.js still loads the live CSV and refreshes the grid for visitors.
//
// Run by .github/workflows/bake-directory.yml. No npm packages needed (Node 20+).

import { readFile, writeFile } from 'node:fs/promises';

const DEFAULT_CSV_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vSOri1Xv-jHW8JnLbK0lBG_Or0e99RcIXqoBHc31HE5RxppszjFz3akDCHXaZxFmrepuCOUTD9jLL0B/pub?gid=0&single=true&output=csv';
const DEFAULT_MEDIA_BASE = 'https://raw.githubusercontent.com/skventuresigns-design/media/main/';
const PLACEHOLDER_IMG = 'https://placehold.co/150?text=SMLC';
const COUPON_IMG = 'https://github.com/skventuresigns-design/media/blob/main/Coupon.png?raw=true';
const PAGE_URL = 'https://clay-county-business-directory.supportmylocalcommunity.com/';

const START = '<!-- DIR-LISTINGS:START -->';
const END = '<!-- DIR-LISTINGS:END -->';
const TOWNS_START = '<!-- DIR-TOWNS:START -->';
const TOWNS_END = '<!-- DIR-TOWNS:END -->';
const CATS_START = '<!-- DIR-CATS:START -->';
const CATS_END = '<!-- DIR-CATS:END -->';

// Read the sheet link and media path from config.js, so there is one source of truth.
const config = await readFile('config.js', 'utf8');
const pick = (re, fallback) => {
  const m = config.match(re);
  return m ? m[1] : fallback;
};
const CSV_URL = pick(/baseCsvUrl\s*=\s*["']([^"']+)["']/, DEFAULT_CSV_URL);
const MEDIA_BASE = pick(/mediaRepoBase\s*=\s*["']([^"']+)["']/, DEFAULT_MEDIA_BASE);

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  if (!rows.length) return [];
  const header = rows.shift().map((h) => h.trim());
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])));
}

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// Same key lookup as layout.js (it accepts two spellings for most columns).
const val = (row, ...keys) => {
  for (const k of keys) {
    if (row[k] && row[k].trim() !== '') return row[k].trim();
  }
  return '';
};

const real = (s) => s !== '' && s.toLowerCase() !== 'n/a';

function fullUrl(u) {
  const s = (u || '').trim();
  if (!real(s)) return '';
  return /^https?:\/\//i.test(s) ? s : 'https://' + s;
}

function imageUrl(id) {
  const s = (id || '').trim();
  if (!real(s)) return PLACEHOLDER_IMG;
  if (/^https?:\/\//i.test(s)) return s;
  return MEDIA_BASE + s.replace(/^\/+/, '');
}

function buildCard(biz) {
  const name = val(biz, 'name', 'Name');
  const town = val(biz, 'town', 'Town') || 'Clay County';
  const tier = (val(biz, 'tier', 'Tier') || 'basic').toLowerCase();
  const phone = val(biz, 'phone', 'Phone');
  const category = val(biz, 'category', 'Category');
  const offer = val(biz, 'offer', 'Offer');
  const hasOffer = real(offer);
  const townClass = town.toLowerCase().replace(/\s+/g, '-');
  const cleanID = name.replace(/[^a-zA-Z0-9]/g, '');
  const logo = imageUrl(val(biz, 'imageid', 'ImageID'));

  const lines = [];
  lines.push(`<div class="card ${esc(tier)}">`);
  if (hasOffer) lines.push(`    <img src="${COUPON_IMG}" class="coupon-badge" alt="Special Offer">`);
  lines.push(`    <div class="logo-box"><img src="${esc(logo)}" alt="${esc(name)} logo"></div>`);
  lines.push(`    <h3>${esc(name)}</h3>`);
  lines.push(`    <div class="town-bar ${esc(townClass)}-bar">${esc(town)}</div>`);
  if (tier !== 'basic' && phone) lines.push(`    <p><b>${esc(phone)}</b></p>`);
  lines.push(`    <p class="category-tag"><i>${esc(category)}</i></p>`);
  if (tier === 'premium') {
    lines.push(`    <button class="read-more-btn" onclick="openPremiumModal('${cleanID}')">Read More</button>`);
  }
  lines.push('</div>');
  return lines.map((l) => '            ' + l).join('\n');
}

function buildJsonLd(items) {
  const list = items.map((biz, i) => {
    const name = val(biz, 'name', 'Name');
    const town = val(biz, 'town', 'Town') || 'Clay County';
    const item = { '@type': 'LocalBusiness', name };

    const desc = val(biz, 'company-bio', 'Bio') || val(biz, 'offer', 'Offer');
    if (real(desc)) item.description = desc;

    const address = { '@type': 'PostalAddress', addressLocality: town, addressRegion: 'IL', addressCountry: 'US' };
    const rawAddress = val(biz, 'address', 'Address');
    if (real(rawAddress)) {
      const parts = rawAddress.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length) address.streetAddress = parts[0];
      const zip = rawAddress.match(/\b\d{5}\b/);
      if (zip) address.postalCode = zip[0];
    }
    item.address = address;

    const phone = val(biz, 'phone', 'Phone');
    if (real(phone)) item.telephone = phone;

    const web = fullUrl(val(biz, 'website', 'Website'));
    if (web) item.url = web;

    const fb = fullUrl(val(biz, 'facebook', 'Facebook'));
    if (fb) item.sameAs = fb;

    const img = imageUrl(val(biz, 'imageid', 'ImageID'));
    if (img !== PLACEHOLDER_IMG) item.image = img;

    return { '@type': 'ListItem', position: i + 1, item };
  });

  const doc = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'Clay County Business Directory',
    url: PAGE_URL,
    numberOfItems: list.length,
    itemListElement: list,
  };
  // Escape "<" so the data can never close the script tag early.
  return JSON.stringify(doc).replace(/</g, '\\u003c');
}

// Replace the content between two markers. If the markers are not there yet,
// fill the empty element (first run) and add the markers.
function fill(html, start, end, content, emptyTag) {
  const a = html.indexOf(start);
  const b = html.indexOf(end);
  if (a !== -1 && b !== -1 && b > a) {
    return html.slice(0, a + start.length) + '\n' + content + '\n' + end + html.slice(b + end.length);
  }
  if (emptyTag && html.includes(emptyTag)) {
    const opened = emptyTag.replace(/(<\/[a-z0-9]+>)$/i, `\n${start}\n${content}\n${end}$1`);
    return html.replace(emptyTag, () => opened);
  }
  throw new Error(`index.html is missing ${start} ... ${end} (and the empty element to fill)`);
}

// ---- Main ----
const res = await fetch(CSV_URL, { redirect: 'follow' });
if (!res.ok) throw new Error(`Could not download the sheet CSV: HTTP ${res.status}`);
const csvText = await res.text();
const items = parseCsv(csvText).filter((r) => val(r, 'name', 'Name'));
if (!items.length) throw new Error('The sheet CSV has no businesses. index.html was not changed.');

const cards = items.map(buildCard).join('\n');

const towns = [...new Set(items.map((b) => val(b, 'town', 'Town')).filter(Boolean))].sort();
const townOptions = [
  '                    <option value="All">📍 All Towns</option>',
  ...towns.map((t) => `                    <option value="${esc(t)}">${esc(t)}</option>`),
].join('\n');

const cats = [...new Set(items.map((b) => val(b, 'category', 'Category')).filter(Boolean))].sort();
const catOptions = [
  '                    <option value="All">📂 All Industries</option>',
  ...cats.map((c) => `                    <option value="${esc(c)}">📁 ${esc(c)}</option>`),
].join('\n');

const ldTag = `<script type="application/ld+json" id="directory-ld">${buildJsonLd(items)}</script>`;

const before = await readFile('index.html', 'utf8');
let html = before;

html = fill(html, START, END, cards, '<div id="directory-grid"></div>');
html = fill(html, TOWNS_START, TOWNS_END, townOptions, '<select id="town-select" onchange="applyFilters()"></select>');
html = fill(html, CATS_START, CATS_END, catOptions, '<select id="cat-select" onchange="applyFilters()"></select>');
html = html.replace(
  /(<div id="listing-count"[^>]*>)[\s\S]*?(<\/div>)/,
  (m, open, close) => `${open}${items.length} Listings Found${close}`,
);

const ldRe = /<script type="application\/ld\+json" id="directory-ld">[\s\S]*?<\/script>/;
if (ldRe.test(html)) {
  html = html.replace(ldRe, () => ldTag);
} else if (html.includes('</head>')) {
  html = html.replace('</head>', () => '    ' + ldTag + '\n</head>');
} else {
  throw new Error('index.html has no </head> tag.');
}

if (html === before) {
  console.log(`No change: ${items.length} listings are already baked in index.html.`);
} else {
  await writeFile('index.html', html);
  console.log(`Baked ${items.length} listings into index.html (${towns.length} towns, ${cats.length} industries).`);
}
