/**
 * Сервер талд үүсгэх хуудсууд: зарын хуудас (Open Graph preview-тэй), 404, sitemap.
 */
import { config } from './config.js';
import { money, fullMoney, listingUrl } from './listings.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function layout({ title, description = '', image = '', url = '', body, cfg }) {
  return `<!DOCTYPE html>
<html lang="mn">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
${image ? `<meta property="og:image" content="${esc(image)}">` : ''}
${url ? `<meta property="og:url" content="${esc(url)}"><link rel="canonical" href="${esc(url)}">` : ''}
<meta name="theme-color" content="#1d3fd1">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/assets/site.css">
</head>
<body>
<header class="site-head"><div class="wrap">
  <a class="brand" href="/"><span class="logo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg></span><span>${esc(cfg.siteTitle)}${cfg.agentName ? `<small>${esc(cfg.agentName)}</small>` : ''}</span></a>
  ${cfg.agentPhone ? `<a class="btn primary" href="tel:${esc(cfg.agentPhone.replace(/\s/g, ''))}">📞 ${esc(cfg.agentPhone)}</a>` : ''}
</div></header>
${body}
<footer class="site-foot"><div class="wrap">© ${new Date().getFullYear()} ${esc(cfg.agentName || cfg.siteTitle)}</div></footer>
</body>
</html>`;
}

export function listingPage(x, cfg) {
  const rent = x.deal === 'Түрээслэх';
  const url = listingUrl(x);
  const loc = [x.district, x.khoroo].filter(Boolean).join(', ');
  const priceShort = money(x.price) + (rent ? '/сар' : '');
  const desc = [priceShort, x.area ? x.area + 'м²' : '', x.rooms ? x.rooms + ' өрөө' : '', loc, x.project].filter(Boolean).join(' · ');
  const kv = [
    ['Гүйлгээ', x.deal], ['Төрөл', x.type], ['Талбай', x.area ? x.area + ' м²' : ''],
    ['1 м² үнэ', x.ppm ? fullMoney(x.ppm) : ''], ['Өрөө', x.rooms], ['Давхар', x.floor],
    ['Ашиглалтад орсон', x.year], ['Дүүрэг / Сум', x.district], ['Хороо', x.khoroo],
    ['Хотхон / Төсөл', x.project], ['Зарын ID', x.listingId]
  ].filter(([, v]) => v !== '' && v != null);
  const mme = cfg.pageUsername ? `https://m.me/${encodeURIComponent(cfg.pageUsername)}?ref=${encodeURIComponent(x.listingId || 'no' + x.no)}` : '';

  const body = `
<main class="wrap listing">
  <a class="back" href="/">← Бүх зарууд</a>
  <div class="l-grid">
    <div>
      <div class="l-img">${x.image ? `<img src="${esc(x.image)}" alt="${esc(x.title)}">` : '<div class="noimg">🏠</div>'}
        <span class="badge ${rent ? 'rent' : 'sale'}">${esc(x.deal)}</span></div>
      <h1>${esc(x.title)}</h1>
      ${loc || x.project ? `<p class="l-loc">📍 ${esc([loc, x.project].filter(Boolean).join(' · '))}</p>` : ''}
      <div class="kv">${kv.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
      ${x.link ? `<p class="muted" style="margin-top:14px"><a href="${esc(x.link)}" target="_blank" rel="noopener">remax.mn дээрх зарыг үзэх ↗</a></p>` : ''}
    </div>
    <aside class="l-side">
      <div class="panel">
        <div class="l-price">${esc(fullMoney(x.price))}${rent ? ' <small>/ сар</small>' : ''}</div>
        <div class="muted">${esc(priceShort)}${x.ppm ? ` · ${esc(money(x.ppm))}/м²` : ''}</div>
        <div class="l-actions">
          ${cfg.agentPhone ? `<a class="btn primary block" href="tel:${esc(cfg.agentPhone.replace(/\s/g, ''))}">📞 Залгах: ${esc(cfg.agentPhone)}</a>` : ''}
          ${mme ? `<a class="btn block" href="${esc(mme)}" target="_blank" rel="noopener">💬 Messenger-ээр асуух</a>` : ''}
        </div>
      </div>
      <form class="panel" id="inq" data-no="${esc(x.no)}">
        <h3>Үзлэгт бүртгүүлэх / асуух</h3>
        <label>Нэр<input name="name" maxlength="100" autocomplete="name"></label>
        <label>Утас *<input name="phone" required inputmode="tel" maxlength="30" autocomplete="tel" placeholder="9911-2233"></label>
        <label>Мессеж<textarea name="message" rows="3" maxlength="1500" placeholder="Хэзээ үзэх боломжтой вэ?"></textarea></label>
        <input name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
        <button class="btn primary block">Илгээх</button>
        <p class="form-msg" role="status"></p>
      </form>
    </aside>
  </div>
</main>
<script src="/assets/inquiry.js" defer></script>`;
  return layout({ title: `${x.title} — ${priceShort}`, description: desc, image: x.image, url, body, cfg });
}

export function notFoundPage(cfg) {
  return layout({
    title: 'Зар олдсонгүй', cfg,
    body: '<main class="wrap" style="padding:60px 16px;text-align:center"><h1>Зар олдсонгүй</h1><p class="muted">Энэ зар зарагдсан эсвэл идэвхгүй болсон байна.</p><p><a class="btn primary" href="/">Бусад заруудыг үзэх</a></p></main>'
  });
}

export function sitemap(listings) {
  const urls = [`${config.publicBaseUrl}/`, ...listings.map(listingUrl)];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url><loc>${esc(u)}</loc></url>`).join('\n')}\n</urlset>\n`;
}
