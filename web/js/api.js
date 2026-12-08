// Thin client for the server's JSON API.

async function req(method, url, body) {
  const opt = { method, headers: { Accept: 'application/json' }, credentials: 'same-origin' };
  if (body !== undefined) {
    opt.headers['Content-Type'] = 'application/json';
    opt.body = JSON.stringify(body);
  }
  const r = await fetch(url, opt);
  let data = null;
  try { data = await r.json(); } catch { /* empty */ }
  if (!r.ok) throw new Error((data && data.error) || `HTTP ${r.status}`);
  return data;
}

export const api = {
  info: () => req('GET', 'api/info'),
  levels: () => req('GET', 'api/levels').then((d) => d.levels),
  scores: (difficulty) => req('GET', difficulty ? `api/scores?difficulty=${encodeURIComponent(difficulty)}` : 'api/scores'),
  session: () => req('POST', 'api/session').then((d) => d.token),
  submit: (entry) => req('POST', 'api/scores', entry),
};
