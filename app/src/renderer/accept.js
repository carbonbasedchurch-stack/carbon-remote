/* global cr, icon, esc */
(async function () {
  const $ = id => document.getElementById(id);
  const id = new URLSearchParams(location.search).get('id');
  const r = await cr.call('accept:init', { id });
  if (!r) return window.close();
  $('av').innerHTML = icon('monitor');
  const who = r.from.user ? `${esc(r.from.user)}` : 'Someone';
  $('sub').textContent = `From ${r.from.name} · ID ${String(r.from.deviceId).replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3')}`;
  $('m').innerHTML = `<b>${who}</b> on <b>${esc(r.from.name)}</b> wants to see and control <b>${esc(r.deviceName)}</b>.${r.sameAccount ? ' This computer is on the same Carbon Remote account.' : ''}<br>Only accept if you know and trust this person.`;
  if (r.unattended) $('trustRow').style.display = 'flex';
  let left = 30;
  const tick = () => { $('timer').textContent = `This request will be declined automatically in ${left} seconds.`; if (left-- <= 0) clearInterval(h); };
  const h = setInterval(tick, 1000); tick();
  $('accept').onclick = () => cr.call('accept:respond', { id, accepted: true, trust: $('trust').checked });
  $('decline').onclick = () => cr.call('accept:respond', { id, accepted: false });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') $('decline').click(); });
  $('decline').focus();
})();
