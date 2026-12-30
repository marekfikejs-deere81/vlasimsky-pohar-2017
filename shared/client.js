// Spojení stránek týmů se serverem. Kód týmu jde v hlavičce, nikdy v adrese požadavku.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export async function connect(token) {
  const P = new URLSearchParams(location.search), TEST = P.get('api') === 'test', bar = document.getElementById('testbar');
  if (bar) bar.hidden = !TEST;
  if (TEST) document.querySelectorAll('header a').forEach((a) => { a.href = './?api=test'; });
  const c = await fetch('config.json', { cache: 'no-cache' }).then((r) => r.json()).catch(() => { throw new Error('Stránku se nepodařilo načíst. Zkuste to znovu.'); });
  const api = TEST ? c.apiTest : c.apiBase;
  if (!api) throw new Error('Objednávky a žádosti zatím nejsou spuštěné.');
  const call = async (method, path, body) => {
    const headers = {}; if (token) headers['X-Order-Token'] = token; if (body) headers['Content-Type'] = 'application/json'; if (TEST && P.get('cas')) headers['X-Test-Time'] = P.get('cas');
    let r; try { r = await fetch(api + path, { method, headers, body: body && JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(20000) }); } catch { throw new Error('Server neodpovídá. Zkontrolujte připojení a zkuste to znovu.'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || 'Něco se nepovedlo.'), { status: r.status, data: d });
    return d;
  };
  return { api, call, TEST };
}
