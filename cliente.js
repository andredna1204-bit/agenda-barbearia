import { sb, configured, DEFAULT_SLUG, $, $$, esc, todayStr, addDays, weekday, dayNum, WD, dayLong, hm, toMin, money, fmtPhone, waLink, applyAccent, ICON } from './shared.js';

const LABELS = ['Passo 1 de 3 · Serviço', 'Passo 2 de 3 · Dia e horário', 'Passo 3 de 3 · Seus dados', 'Agendamento confirmado'];
const path = decodeURIComponent(location.pathname.replace(/^\/+|\/+$/g, ''));
const slug = /^[a-z0-9-]+$/.test(path) && path !== 'index' ? path : DEFAULT_SLUG;
const st = { step: 0, svc: null, day: null, time: null, shop: null, services: [], hours: [], days: [], slots: [], slotsFor: '', loadingSlots: false, sending: false };

$$('.back').forEach((b) => (b.innerHTML = ICON.back));
$('#okIcon').innerHTML = ICON.check('currentColor', 36);

function fail(msg) {
  $('#loading').hidden = true;
  $('#errMsg').textContent = msg;
  show('err');
}
function show(id) { $$('.screen').forEach((s) => s.classList.toggle('on', s.id === id)); }
const svc = () => st.services.find((x) => x.id === st.svc);

async function init() {
  if (!configured) return fail('Site ainda não configurado: falta preencher o arquivo config.js.');
  if (!slug) return fail('Endereço incompleto.');
  const { data: shop, error } = await sb.from('shops').select('id,slug,name,address,whatsapp,accent,cover_url,logo_url').eq('slug', slug).maybeSingle();
  if (error) return fail('Não foi possível carregar agora. Tente de novo em instantes.');
  if (!shop) return fail('Barbearia não encontrada. Confira o link.');
  const [s, h] = await Promise.all([
    sb.from('services').select('id,name,price,duration_min').eq('shop_id', shop.id).eq('active', true).order('sort').order('name'),
    sb.from('hours').select('*').eq('shop_id', shop.id)
  ]);
  st.shop = shop; st.services = s.data || []; st.hours = h.data || [];
  applyAccent(shop.accent);
  document.title = shop.name + ' · Agendar horário';
  $$('.shopName').forEach((e) => (e.textContent = shop.name));
  $('#shopAddr').textContent = shop.address || '';
  if (shop.cover_url) $('#cover').innerHTML = `<img src="${esc(shop.cover_url)}" alt="">`;
  $('#coverPh').innerHTML = ICON.scissors.replace(/22/g, '48');
  $('#logo').textContent = shop.name.split(/\s+/).filter((w) => w.length > 2).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || shop.name[0];
  if (shop.logo_url) $('#logo').innerHTML = `<img src="${esc(shop.logo_url)}" alt="Logo de ${esc(shop.name)}">`;
  const open = new Set(st.hours.filter((x) => x.is_open).map((x) => x.weekday));
  const t = todayStr();
  for (let i = 0; st.days.length < 14 && i < 60; i++) { const d = addDays(t, i); if (open.has(weekday(d))) st.days.push(d); }
  st.day = st.days[0] || null;
  $('#loading').hidden = true;
  show('home');
  render();
}

async function loadSlots() {
  const key = st.svc + '|' + st.day;
  if (!st.svc || !st.day || st.slotsFor === key) return;
  st.slotsFor = key; st.loadingSlots = true; st.slots = []; render();
  const { data, error } = await sb.rpc('free_slots', { p_slug: slug, p_date: st.day, p_service: st.svc });
  if (st.slotsFor !== key) return;
  st.loadingSlots = false;
  st.slots = error ? [] : (data || []).map((r) => r.slot);
  if (error) st.slotsFor = '';
  render(error ? 'Não foi possível carregar os horários. Toque no dia de novo.' : '');
}

function okStep() {
  return [!!st.svc, !!st.time, $('#nome').value.trim().length > 1 && $('#whats').value.replace(/\D/g, '').length >= 10, true][st.step];
}

function render(slotErr = '') {
  const svcRow = (x, sel) => `<div style="flex:1"><div style="font-weight:600">${esc(x.name)}</div><div class="mute" style="font-size:13px">${x.duration_min} min${x.price != null ? ' · ' + money(x.price) : ''}</div></div>`;
  $('#svcList').innerHTML = st.services.map((x) => `<button class="card" data-book="${x.id}" style="border-width:1px">${svcRow(x)}${ICON.chev}</button>`).join('') || '<p class="mute">Nenhum serviço disponível no momento.</p>';
  $('#svcPick').innerHTML = st.services.map((x) => { const s = st.svc === x.id; return `<button class="card${s ? ' sel' : ''}" data-svc="${x.id}" aria-pressed="${s}">${svcRow(x)}<div class="dot">${s ? ICON.check('var(--on-accent)') : ''}</div></button>`; }).join('');
  const t = todayStr();
  $('#days').innerHTML = st.days.map((d) => { const s = st.day === d; return `<button class="day${s ? ' sel' : ''}" data-day="${d}" aria-pressed="${s}"><span>${d === t ? 'Hoje' : WD[weekday(d)]}</span><b>${dayNum(d)}</b></button>`; }).join('');
  $('#times').innerHTML = st.slots.map((x) => `<button class="time${st.time === x ? ' sel' : ''}" data-time="${x}" aria-pressed="${st.time === x}">${x}</button>`).join('');
  const nt = $('#noTimes');
  nt.hidden = st.slots.length > 0;
  nt.textContent = slotErr || (st.loadingSlots ? 'Buscando horários…' : (st.days.length ? 'Sem horários livres neste dia. Tente outro dia.' : 'A agenda está fechada no momento.'));
  const s = svc();
  $$('.vSvc').forEach((e) => (e.textContent = s ? s.name : ''));
  $$('.vDur').forEach((e) => (e.textContent = s ? s.duration_min : ''));
  $$('.vDay').forEach((e) => (e.textContent = st.day ? dayLong(st.day) : ''));
  $$('.vTime').forEach((e) => (e.textContent = st.time || ''));
  $('#vFirst').textContent = $('#nome').value.trim().split(' ')[0];
  $('#vAddr').textContent = st.shop?.address || ''; $('#kvAddr').hidden = !st.shop?.address;
  $('#vPrice').textContent = s && s.price != null ? money(s.price) + ' · pague na hora' : ''; $('#kvPrice').hidden = !(s && s.price != null);
  [0, 1, 2, 3].forEach((i) => ($('#s' + i).hidden = st.step !== i));
  $$('#bars i').forEach((b, i) => b.classList.toggle('on', i <= st.step));
  $('#bars').hidden = st.step === 3; $('#backBtn').hidden = st.step === 3;
  $('#stepLabel').textContent = LABELS[st.step];
  const c = $('#cta');
  c.hidden = st.step === 3;
  c.textContent = st.sending ? 'Confirmando…' : ['Continuar', 'Continuar', 'Confirmar agendamento'][st.step] || '';
  c.setAttribute('aria-disabled', String(!okStep() || st.sending));
  $('#again').hidden = $('#waBtn').hidden = $('#calBtn').hidden = st.step !== 3;
}

function done() {
  const s = svc(), name = $('#nome').value.trim();
  const msg = `Olá! Acabei de agendar pelo link:\n${s.name} — ${dayLong(st.day)} às ${st.time}\nNome: ${name}`;
  $('#waBtn').href = st.shop.whatsapp ? waLink(st.shop.whatsapp, msg) : '#';
  $('#waBtn').hidden = !st.shop.whatsapp;
  const start = toMin(st.time), d = st.day.replace(/-/g, '');
  const g = (m) => d + 'T' + hm(m).replace(':', '') + '00';
  $('#calBtn').href = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(s.name + ' · ' + st.shop.name) +
    '&dates=' + g(start) + '/' + g(start + s.duration_min) + '&ctz=America/Sao_Paulo&location=' + encodeURIComponent(st.shop.address || '');
}

async function confirmBooking() {
  st.sending = true; render();
  $('#bookErr').hidden = true;
  const { error } = await sb.rpc('book', { p_slug: slug, p_service: st.svc, p_date: st.day, p_time: st.time, p_name: $('#nome').value.trim(), p_phone: $('#whats').value });
  st.sending = false;
  if (error) {
    if (/HORARIO_OCUPADO/.test(error.message)) {
      st.step = 1; st.time = null; st.slotsFor = '';
      render(); loadSlots();
      $('#noTimes').hidden = false;
      $('#noTimes').textContent = 'Esse horário acabou de ser ocupado. Escolha outro, por favor.';
      return;
    }
    $('#bookErr').textContent = 'Não foi possível confirmar agora. Verifique a internet e tente de novo.';
    $('#bookErr').hidden = false;
    render();
    return;
  }
  st.step = 3; done(); render(); $('#s3').scrollTop = 0;
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || !st.shop) return;
  if (b.dataset.go) { if (b.dataset.go === 'book') st.step = 0; show(b.dataset.go); render(); }
  else if (b.dataset.book) { st.svc = b.dataset.book; st.step = 1; st.time = null; show('book'); render(); loadSlots(); }
  else if (b.dataset.svc) { st.svc = b.dataset.svc; st.time = null; render(); }
  else if (b.dataset.day) { st.day = b.dataset.day; st.time = null; render(); loadSlots(); }
  else if (b.dataset.time) { st.time = b.dataset.time; render(); }
  else if (b.id === 'backBtn') { if (st.step === 0) show('home'); else st.step--; render(); }
  else if (b.id === 'cta') {
    if (!okStep() || st.sending) return;
    if (st.step === 2) return confirmBooking();
    st.step++; render(); $('#s' + st.step).scrollTop = 0;
    if (st.step === 1) loadSlots();
  }
  else if (b.id === 'again') { Object.assign(st, { step: 0, svc: null, time: null, slotsFor: '' }); st.day = st.days[0] || null; show('home'); render(); }
});
$('#whats').addEventListener('input', (e) => { e.target.value = fmtPhone(e.target.value); render(); });
$('#nome').addEventListener('input', () => render());
$('#s2').addEventListener('submit', (e) => e.preventDefault());

init().catch(() => fail('Não foi possível carregar agora. Tente de novo em instantes.'));
