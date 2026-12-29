import { sb, configured, $, $$, esc, todayStr, addDays, weekday, dayNum, WD, WL, dayLong, hm, toMin, iso, local, money, fmtPhone, waLink, applyAccent, ICON } from './shared.js';

const TITLES = { agenda: 'Agenda', servicos: 'Serviços e preços', horarios: 'Horários e folgas', ajustes: 'Ajustes' };
const COLORS = [['Vermelho', '#E00000'], ['Dourado', '#E0A84E'], ['Azul', '#2563EB'], ['Verde', '#15803D'], ['Roxo', '#7C3AED']];
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const st = {
  tab: 'agenda', shop: null, services: [], hours: {}, day: todayStr(),
  bookings: [], dayBlocks: [], folgas: [], moving: null, confirmCancel: null,
  editSvc: null, draft: null, editDay: null, dayDraft: null, busy: false
};

$$('.ic').forEach((e) => (e.innerHTML = ICON[e.dataset.i]));
const show = (id) => $$('.screen').forEach((s) => s.classList.toggle('on', s.id === id));
const fail = (m) => { $('#loading').hidden = true; $('#errMsg').textContent = m; show('err'); };
let toastTimer;
function toast(html, ok = true, ms = 4000) {
  const t = $('#toast'); t.innerHTML = html; t.classList.toggle('ok', ok); t.hidden = false;
  clearTimeout(toastTimer); if (ms) toastTimer = setTimeout(() => (t.hidden = true), ms);
}
const errText = (e) => (/no_overlap|exclusion/.test(e?.message || '') ? 'Esse horário já está ocupado.' : 'Não foi possível salvar. Verifique a internet e tente de novo.');

// ---------------- Login ----------------
async function start() {
  if (!configured) return fail('Site ainda não configurado: falta preencher o arquivo config.js.');
  const { data } = await sb.auth.getSession();
  $('#loading').hidden = true;
  if (data.session) return enter(data.session.user);
  show('login');
}
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#loginBtn'), err = $('#loginErr');
  err.hidden = true; btn.disabled = true; btn.textContent = 'Entrando…';
  const { data, error } = await sb.auth.signInWithPassword({ email: $('#email').value.trim(), password: $('#senha').value });
  btn.disabled = false; btn.textContent = 'Entrar';
  if (error) { err.textContent = 'E-mail ou senha incorretos.'; err.hidden = false; return; }
  enter(data.user);
});

async function enter(user) {
  show('main');
  $('#content').innerHTML = '<div class="loading">Carregando…</div>';
  const { data: shop, error } = await sb.from('shops').select('*').eq('owner', user.id).maybeSingle();
  if (error) return fail('Não foi possível carregar. Tente de novo.');
  if (!shop) { await sb.auth.signOut(); return fail('Esta conta ainda não tem barbearia cadastrada. Rode o arquivo minha-barbearia.sql no Supabase.'); }
  st.shop = shop; applyAccent(shop.accent);
  $('#shopName').textContent = shop.name;
  await Promise.all([loadServices(), loadHours()]);
  await loadDay();
  render();
}

// ---------------- Dados ----------------
async function loadServices() {
  const { data } = await sb.from('services').select('*').eq('shop_id', st.shop.id).order('sort').order('name');
  st.services = data || [];
}
async function loadHours() {
  const { data } = await sb.from('hours').select('*').eq('shop_id', st.shop.id);
  st.hours = {};
  for (let w = 0; w < 7; w++) st.hours[w] = { shop_id: st.shop.id, weekday: w, is_open: false, open_min: 540, close_min: 1140, lunch_start: null, lunch_end: null };
  (data || []).forEach((h) => (st.hours[h.weekday] = h));
}
async function loadDay() {
  const a = iso(st.day, 0), b = iso(addDays(st.day, 1), 0);
  const [bk, bl] = await Promise.all([
    sb.from('bookings').select('*').eq('shop_id', st.shop.id).eq('status', 'confirmed').gte('starts_at', a).lt('starts_at', b).order('starts_at'),
    sb.from('blocks').select('*').eq('shop_id', st.shop.id).lt('starts_at', b).gt('ends_at', a)
  ]);
  st.bookings = bk.data || []; st.dayBlocks = bl.data || [];
}
async function loadFolgas() {
  const { data } = await sb.from('blocks').select('*').eq('shop_id', st.shop.id).gt('ends_at', new Date().toISOString()).order('starts_at').limit(50);
  st.folgas = data || [];
}

// Intervalos ocupados do dia (em minutos), para achar horários livres
function busy(excludeId) {
  const h = st.hours[weekday(st.day)], out = [];
  if (h.lunch_start != null && h.lunch_end != null) out.push([h.lunch_start, h.lunch_end]);
  st.bookings.forEach((x) => { if (x.id !== excludeId) { const s = local(x.starts_at), e = local(x.ends_at); out.push([s.min, e.date === st.day ? e.min : 1440]); } });
  st.dayBlocks.forEach((x) => { const s = local(x.starts_at), e = local(x.ends_at); out.push([s.date < st.day ? 0 : s.min, e.date > st.day ? 1440 : e.min]); });
  return out;
}
function fits(m, dur, excludeId) {
  const h = st.hours[weekday(st.day)];
  if (!h.is_open || m < h.open_min || m + dur > h.close_min) return false;
  if (st.day === todayStr()) { const n = local(new Date().toISOString()).min; if (m < n) return false; }
  return !busy(excludeId).some(([a, b]) => m < b && m + dur > a);
}
function freeTimes(dur, excludeId) {
  const h = st.hours[weekday(st.day)], out = [];
  if (!h.is_open) return out;
  for (let m = h.open_min; m + dur <= h.close_min; m += st.shop.slot_step) if (fits(m, dur, excludeId)) out.push(m);
  return out;
}

// ---------------- Telas ----------------
function render() {
  $$('#tabs button').forEach((b) => (b.dataset.tab === st.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  $('#tabTitle').textContent = TITLES[st.tab];
  $('#days').hidden = st.tab !== 'agenda';
  $('#agendaFoot').hidden = st.tab !== 'agenda';
  ({ agenda: renderAgenda, servicos: renderServicos, horarios: renderHorarios, ajustes: renderAjustes })[st.tab]();
}

function renderAgenda() {
  const t = todayStr();
  $('#days').innerHTML = Array.from({ length: 21 }, (_, i) => addDays(t, i)).map((d) => {
    const s = d === st.day, off = !st.hours[weekday(d)].is_open;
    return `<button class="day${s ? ' sel' : ''}${off && !s ? ' off' : ''}" data-day="${d}" aria-pressed="${s}" style="flex-basis:56px;height:64px"><span>${d === t ? 'Hoje' : WD[weekday(d)]}</span><b style="font-size:20px">${dayNum(d)}</b></button>`;
  }).join('');
  const h = st.hours[weekday(st.day)], items = [];
  st.bookings.forEach((x) => items.push({ m: local(x.starts_at).min, k: 'b', x }));
  if (h.is_open && h.lunch_start != null) items.push({ m: h.lunch_start, k: 'k', label: 'Almoço · até ' + hm(h.lunch_end) });
  st.dayBlocks.forEach((x) => { const s = local(x.starts_at), e = local(x.ends_at); const a = s.date < st.day ? 0 : s.min, b = e.date > st.day ? 1440 : e.min;
    items.push({ m: Math.max(a, h.open_min || 0), k: 'k', label: (a <= (h.open_min || 0) && b >= (h.close_min || 1440) ? 'Dia bloqueado' : 'Bloqueado até ' + hm(b)) + (x.reason ? ' · ' + x.reason : ''), block: x.id }); });
  const mv = st.moving, dur = mv ? (new Date(mv.ends_at) - new Date(mv.starts_at)) / 60000 : 0;
  let free = 0;
  if (h.is_open) for (let m = h.open_min; m < h.close_min; m += st.shop.slot_step) {
    if (!busy(mv && mv.id).some(([a, b]) => m >= a && m < b) && !(st.day === t && m < local(new Date().toISOString()).min)) {
      free++; items.push({ m, k: 'f', ok: mv ? fits(m, dur, mv.id) : false });
    }
  }
  items.sort((a, b) => a.m - b.m || (a.k === 'b' ? -1 : 1));
  const row = (it) => {
    const time = `<span style="width:44px;flex-shrink:0;padding-top:14px;font-size:14px;font-weight:600;color:var(--mute)">${hm(it.m)}</span>`;
    if (it.k === 'b') {
      const x = it.x, me = mv && mv.id === x.id, cc = st.confirmCancel === x.id;
      const msg = `Olá, ${x.customer_name.split(' ')[0]}! Aqui é da ${st.shop.name}, sobre seu horário de ${x.service_name} (${dayLong(st.day)} às ${hm(it.m)}).`;
      return `<div style="display:flex;gap:12px">${time}<div style="flex:1;background:${me ? '#2A1717' : 'var(--card)'};border:1px solid ${me ? 'var(--accent)' : 'var(--line)'};border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:10px">
        <div style="display:flex;align-items:center;gap:10px">
          <div style="flex:1;display:flex;flex-direction:column;gap:3px"><span style="font-size:15px;font-weight:600">${esc(x.customer_name)}</span>
          <span style="font-size:13px;color:var(--mute)">${esc(x.service_name)} · até ${hm(local(x.ends_at).min)}</span>
          <span style="font-size:13px;color:var(--mute)">${esc(fmtPhone(x.customer_phone))}</span></div>
          <a class="icon" href="${esc(waLink(x.customer_phone, msg))}" target="_blank" rel="noopener" aria-label="Chamar no WhatsApp" style="color:var(--ink)">${ICON.wa}</a>
        </div>
        ${cc ? `<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px"><button class="btn2 sm" data-nocancel>Voltar</button><button class="btn sm" data-docancel="${x.id}" style="text-transform:none">Cancelar horário</button></div>`
             : `<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px"><button class="btn2 sm" data-move="${x.id}" aria-pressed="${!!me}">${ICON.move} ${me ? 'Movendo…' : 'Mover'}</button><button class="btn2 sm" data-askcancel="${x.id}" style="color:var(--mute)">Cancelar</button></div>`}
      </div></div>`;
    }
    if (it.k === 'k') return `<div style="display:flex;gap:12px">${time}<div style="flex:1;min-height:52px;border-radius:14px;background:#191919;color:#8A847C;font-size:14px;display:flex;align-items:center;gap:8px;padding:0 6px 0 14px"><span style="flex:1">${esc(it.label)}</span>${it.block ? `<button class="icon" style="border:0;background:none;color:var(--mute)" data-delblock="${it.block}" aria-label="Remover bloqueio">${ICON.x}</button>` : ''}</div></div>`;
    if (it.ok) return `<div style="display:flex;gap:12px">${time}<button data-drop="${it.m}" style="flex:1;min-height:52px;border-radius:14px;border:1px dashed var(--accent);background:#1D1414;color:var(--soft);font-size:14px;font-weight:600;display:flex;align-items:center;justify-content:space-between;padding:0 14px"><span>Livre</span><span>Mover para cá</span></button></div>`;
    return `<div style="display:flex;gap:12px">${time}<div style="flex:1;min-height:52px;border-radius:14px;border:1px dashed #4A4A4A;color:var(--mute);font-size:14px;display:flex;align-items:center;padding:0 14px">Livre</div></div>`;
  };
  $('#content').innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px">
      <div class="sum" style="padding:12px 14px;gap:2px"><b class="brand" style="font-size:24px">${st.bookings.length}</b><span class="mute" style="font-size:13px">${st.bookings.length === 1 ? 'agendado' : 'agendados'}</span></div>
      <div class="sum" style="padding:12px 14px;gap:2px"><b class="brand" style="font-size:24px">${free}</b><span class="mute" style="font-size:13px">${free === 1 ? 'horário livre' : 'horários livres'}</span></div>
    </div>
    ${mv ? `<div style="background:#2A1717;border:1px solid var(--accent);border-radius:14px;padding:12px 8px 12px 14px;display:flex;align-items:center;gap:10px"><span style="flex:1;font-size:14px">Escolha um horário livre para <b>${esc(mv.customer_name)}</b>. Pode trocar de dia também.</span><button class="btn2 sm" style="width:auto;padding:0 12px" data-cancelmove>Cancelar</button></div>` : ''}
    ${!h.is_open && !st.bookings.length ? '<div class="sum mute" style="text-align:center">Fechado neste dia.</div>' : ''}
    <div style="display:flex;flex-direction:column;gap:8px">${items.map(row).join('')}</div>`;
}

function renderServicos() {
  const card = (x) => {
    const ed = st.editSvc === x.id, d = st.draft;
    return `<div style="background:var(--card);border:1px solid ${ed ? 'var(--accent)' : 'var(--line)'};border-radius:16px">
      <div style="padding:12px 12px 12px 16px;display:flex;align-items:center;gap:10px">
        <div style="flex:1;display:flex;flex-direction:column;gap:3px;opacity:${x.active ? 1 : 0.5}"><span style="font-size:16px;font-weight:600">${esc(x.name || 'Novo serviço')}</span>
        <span style="font-size:13px;color:var(--mute)">${x.duration_min} min · ${x.price != null ? money(x.price) : '<span style="color:var(--soft)">Defina o preço</span>'}</span></div>
        <button class="icon" data-editsvc="${x.id}" aria-label="Editar serviço" style="background:var(--card2)">${ICON.pencil}</button>
        ${x.id === 'new' ? '' : `<button class="switch" role="switch" aria-checked="${x.active}" data-togglesvc="${x.id}" aria-label="Mostrar para clientes"><span></span></button>`}
      </div>
      ${ed ? `<div style="padding:4px 16px 16px;display:flex;flex-direction:column;gap:12px;border-top:1px solid var(--line)">
        <div class="field" style="padding-top:12px"><label for="dName">Nome</label><input id="dName" value="${esc(d.name)}" maxlength="60" placeholder="Ex.: Corte infantil"></div>
        <div class="field"><label for="dPrice">Preço (R$)</label><input id="dPrice" inputmode="decimal" value="${esc(d.price)}" placeholder="0,00"></div>
        <div class="step"><span style="flex:1;font-size:14px;font-weight:600">Duração</span><button data-dur="-5" aria-label="Diminuir 5 minutos">−</button><b>${d.dur} min</b><button data-dur="5" aria-label="Aumentar 5 minutos">+</button></div>
        <div class="msg" id="svcErr" hidden></div>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><button class="btn2 sm" data-cancelsvc>Cancelar</button><button class="btn sm" data-savesvc>Salvar</button></div>
        ${x.id === 'new' ? '' : `<button data-delsvc="${x.id}" style="color:var(--mute);font-size:13px;height:44px">${st.confirmCancel === 'svc' + x.id ? '<b style="color:var(--soft)">Toque de novo para excluir de vez</b>' : 'Excluir serviço'}</button>`}
      </div>` : ''}</div>`;
  };
  const list = st.services.slice();
  if (st.editSvc === 'new') list.push({ id: 'new', name: '', duration_min: st.draft.dur, price: null, active: true });
  $('#content').innerHTML = `<span class="mute" style="font-size:13px">O que estiver ligado aparece para o cliente.</span>
    ${list.map(card).join('')}
    ${st.editSvc === 'new' ? '' : '<button class="btn2" data-newsvc style="border-style:dashed;color:var(--soft)">+ Novo serviço</button>'}`;
}

function dayRow(w) {
  const h = st.hours[w], ed = st.editDay === w, d = st.dayDraft;
  const sum = h.is_open ? `<span style="font-size:15px;font-weight:500">${hm(h.open_min)} – ${hm(h.close_min)}</span><span style="font-size:12px;color:var(--mute)">${h.lunch_start != null ? 'Almoço ' + hm(h.lunch_start) + ' – ' + hm(h.lunch_end) : 'Sem almoço'}</span>` : '<span style="font-size:15px;color:#8A847C">Fechado</span>';
  const stp = (k, label) => `<div class="step"><span style="flex:1;font-size:14px;color:var(--mute)">${label}</span><button data-hstep="${k}" data-v="-30" aria-label="Menos 30 minutos">−</button><b>${hm(d[k])}</b><button data-hstep="${k}" data-v="30" aria-label="Mais 30 minutos">+</button></div>`;
  return `<div><div style="display:flex;align-items:center;gap:10px;padding:8px 8px 8px 16px">
      <span style="width:40px;font-weight:600">${WD[w]}</span>
      ${h.is_open ? `<button data-editday="${w}" aria-expanded="${ed}" style="flex:1;text-align:left;display:flex;align-items:center;gap:8px;min-height:44px"><span style="display:flex;flex-direction:column;gap:2px">${sum}</span><span style="color:var(--soft)">${ICON.pencil}</span></button>` : `<span style="flex:1;display:flex;min-height:44px;align-items:center">${sum}</span>`}
      <button class="switch" role="switch" aria-checked="${h.is_open}" data-openday="${w}" aria-label="Aberto ${WL[w]}"><span></span></button></div>
    ${ed ? `<div style="margin:0 12px 12px;padding:14px;border-radius:14px;background:var(--card2);display:flex;flex-direction:column;gap:12px">
      ${stp('open_min', 'Abre às')}${stp('close_min', 'Fecha às')}
      <div style="display:flex;align-items:center;border-top:1px solid var(--line2);padding-top:8px"><span style="flex:1;font-size:14px;font-weight:600">Pausa para almoço</span><button class="switch" role="switch" aria-checked="${d.lunch}" data-lunch aria-label="Pausa para almoço"><span></span></button></div>
      ${d.lunch ? stp('lunch_start', 'Almoço começa') + stp('lunch_end', 'Almoço termina') : ''}
      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px"><button class="btn2 sm" data-copyweek style="font-size:13px">Salvar em seg–sex</button><button class="btn sm" data-saveday>Salvar</button></div>
    </div>` : ''}</div>`;
}

function renderHorarios() {
  const fol = st.folgas.map((x) => {
    const s = local(x.starts_at), e = local(x.ends_at);
    const whole = s.min === 0 && e.min === 0;
    const when = whole ? (addDays(s.date, 1) === e.date ? 'Dia inteiro' : 'Até ' + dayLong(addDays(e.date, -1))) : hm(s.min) + ' às ' + (e.date === s.date ? hm(e.min) : dayLong(e.date) + ' ' + hm(e.min));
    return `<div style="display:flex;align-items:center;gap:12px;padding:12px 8px 12px 16px"><div style="flex:1;display:flex;flex-direction:column;gap:2px"><span style="font-weight:600">${dayLong(s.date)}${x.reason ? ' · ' + esc(x.reason) : ''}</span><span style="font-size:13px;color:var(--mute)">${when}</span></div>
      <button class="icon" style="border:0;background:none;color:var(--mute)" data-delblock="${x.id}" aria-label="Remover folga">${ICON.x}</button></div>`;
  }).join('');
  $('#content').innerHTML = `
    <span class="mute" style="font-size:13px">Os clientes só veem horários dentro do expediente.</span>
    <b style="font-size:14px">Expediente da semana</b>
    <div class="list">${WEEK.map(dayRow).join('')}</div>
    <b style="font-size:14px">Intervalo entre horários</b>
    <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px">${[15, 30, 60].map((m) => `<button class="chip${st.shop.slot_step === m ? ' sel' : ''}" data-step="${m}" aria-pressed="${st.shop.slot_step === m}">${m} min</button>`).join('')}</div>
    <b style="font-size:14px">Folgas e bloqueios</b>
    ${fol ? `<div class="list">${fol}</div>` : '<span class="mute">Nenhuma folga marcada.</span>'}
    <button class="btn" data-newfolga style="height:52px;font-size:15px;text-transform:none">+ Adicionar folga ou bloqueio</button>`;
}

function renderAjustes() {
  const s = st.shop, link = location.origin + '/' + s.slug;
  $('#content').innerHTML = `
    <div class="field"><label>Link para os clientes</label>
      <div class="sum" style="flex-direction:row;align-items:center;padding:8px 8px 8px 14px"><span style="flex:1;font-weight:600;word-break:break-all">${esc(link.replace(/^https?:\/\//, ''))}</span><button class="btn2 sm" style="width:auto;padding:0 14px" data-copylink>Copiar</button></div>
      <a href="${esc(link)}" target="_blank" rel="noopener" style="font-size:14px">Abrir minha página</a></div>
    <div class="field"><label for="aName">Nome da barbearia</label><input id="aName" value="${esc(s.name)}" maxlength="60"></div>
    <div class="field"><label for="aAddr">Endereço</label><input id="aAddr" value="${esc(s.address)}" maxlength="120"></div>
    <div class="field"><label for="aWa">WhatsApp da barbearia</label><input id="aWa" type="tel" inputmode="numeric" value="${esc(fmtPhone(s.whatsapp))}"><span class="mute" style="font-size:13px">É para esse número que o cliente manda a confirmação.</span></div>
    <div class="field"><label>Cor dos botões</label><div style="display:flex;gap:12px">${COLORS.map(([n, c]) => `<button data-color="${c}" aria-label="${n}" aria-pressed="${s.accent === c}" style="width:44px;height:44px;border-radius:22px;background:${c};border:3px solid ${s.accent === c ? 'var(--ink)' : 'transparent'}"></button>`).join('')}</div></div>
    <button class="btn" data-saveshop>Salvar</button>
    <button class="btn2" data-logout style="color:var(--mute)">Sair da conta</button>`;
}

// ---------------- Formulários (folha de baixo) ----------------
function sheet(html) { $('#sheetBody').innerHTML = html; $('#sheet').hidden = false; }
function closeSheet() { $('#sheet').hidden = true; $('#sheetBody').innerHTML = ''; }
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet' || e.target.closest('[data-closesheet]')) closeSheet(); });
const timeOpts = (list, sel) => list.map((m) => `<option value="${m}"${m === sel ? ' selected' : ''}>${hm(m)}</option>`).join('');

function openAddBooking() {
  const act = st.services.filter((x) => x.active);
  if (!act.length) return toast('Cadastre um serviço antes.', false);
  const draw = (sid) => {
    const s = act.find((x) => x.id === sid) || act[0], times = freeTimes(s.duration_min);
    sheet(`<h2 style="font-size:22px">Agendar · ${esc(dayLong(st.day))}</h2>
      <div class="field"><label for="bSvc">Serviço</label><select id="bSvc">${act.map((x) => `<option value="${x.id}"${x.id === s.id ? ' selected' : ''}>${esc(x.name)} (${x.duration_min} min)</option>`).join('')}</select></div>
      ${times.length ? `<div class="field"><label for="bTime">Horário</label><select id="bTime">${timeOpts(times)}</select></div>
      <div class="field"><label for="bName">Nome do cliente</label><input id="bName" maxlength="80"></div>
      <div class="field"><label for="bPhone">WhatsApp</label><input id="bPhone" type="tel" inputmode="numeric" placeholder="(11) 91234-5678"></div>
      <div class="msg" id="sErr" hidden></div>
      <button class="btn" id="bSave">Agendar</button>` : '<div class="sum mute">Sem horário livre para esse serviço neste dia.</div>'}
      <button class="btn2" data-closesheet>Cancelar</button>`);
    $('#bSvc').onchange = (e) => draw(e.target.value);
    const ph = $('#bPhone'); if (ph) ph.oninput = () => (ph.value = fmtPhone(ph.value));
    const sv = $('#bSave'); if (sv) sv.onclick = async () => {
      const name = $('#bName').value.trim(), phone = $('#bPhone').value.replace(/\D/g, ''), m = Number($('#bTime').value);
      if (name.length < 2 || phone.length < 10) { $('#sErr').textContent = 'Preencha o nome e um WhatsApp com DDD.'; $('#sErr').hidden = false; return; }
      sv.disabled = true;
      const { error } = await sb.from('bookings').insert({ shop_id: st.shop.id, service_id: s.id, service_name: s.name, customer_name: name, customer_phone: phone, starts_at: iso(st.day, m), ends_at: iso(st.day, m + s.duration_min) });
      sv.disabled = false;
      if (error) { $('#sErr').textContent = errText(error); $('#sErr').hidden = false; return; }
      closeSheet(); await loadDay(); render(); toast('Agendado: ' + esc(name) + ' às ' + hm(m) + '.');
    };
  };
  draw(act[0].id);
}

function openBlock(dateDefault) {
  const day = dateDefault || st.day;
  const opts = []; for (let m = 360; m <= 1380; m += 30) opts.push(m);
  sheet(`<h2 style="font-size:22px">Folga ou bloqueio</h2>
    <div class="field"><label for="kDate">Dia</label><input id="kDate" type="date" value="${day}" min="${todayStr()}"></div>
    <div style="display:flex;align-items:center"><span style="flex:1;font-weight:600">Dia inteiro</span><button class="switch" role="switch" aria-checked="${!dateDefault ? 'false' : 'true'}" id="kWhole" aria-label="Dia inteiro"><span></span></button></div>
    <div id="kTimes" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px" ${dateDefault ? 'hidden' : ''}>
      <div class="field"><label for="kFrom">Das</label><select id="kFrom">${timeOpts(opts, 720)}</select></div>
      <div class="field"><label for="kTo">Até</label><select id="kTo">${timeOpts(opts, 780)}</select></div></div>
    <div class="field"><label for="kReason">Motivo (só você vê)</label><input id="kReason" maxlength="60" placeholder="Ex.: Médico, feriado"></div>
    <div class="msg" id="sErr" hidden></div>
    <button class="btn" id="kSave" style="text-transform:none">Bloquear</button>
    <button class="btn2" data-closesheet>Cancelar</button>`);
  $('#kWhole').onclick = (e) => { const b = e.currentTarget, on = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', on); $('#kTimes').hidden = on; };
  $('#kSave').onclick = async () => {
    const d = $('#kDate').value, whole = $('#kWhole').getAttribute('aria-checked') === 'true';
    const a = whole ? 0 : Number($('#kFrom').value), b = whole ? 0 : Number($('#kTo').value);
    if (!d) return;
    if (!whole && b <= a) { $('#sErr').textContent = 'O horário final precisa ser depois do inicial.'; $('#sErr').hidden = false; return; }
    const { error } = await sb.from('blocks').insert({ shop_id: st.shop.id, starts_at: iso(d, a), ends_at: whole ? iso(addDays(d, 1), 0) : iso(d, b), reason: $('#kReason').value.trim() });
    if (error) { $('#sErr').textContent = errText(error); $('#sErr').hidden = false; return; }
    closeSheet(); await Promise.all([loadDay(), loadFolgas()]); render();
    toast('Bloqueado. Clientes não verão esse horário. Agendamentos que já existiam continuam na agenda.', true, 6000);
  };
}

// ---------------- Ações ----------------
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b || !st.shop || b.closest('#sheet')) return;
  const D = b.dataset;
  if (D.tab) { st.tab = D.tab; st.editSvc = null; st.editDay = null; st.confirmCancel = null; if (D.tab === 'horarios') await loadFolgas(); render(); $('#content').scrollTop = 0; return; }
  if (D.day) { st.day = D.day; st.confirmCancel = null; await loadDay(); render(); return; }
  if (b.id === 'addBooking') return openAddBooking();
  if (b.id === 'addBlock') return openBlock();
  if (D.move) { const x = st.bookings.find((y) => y.id === D.move); st.moving = st.moving && st.moving.id === x.id ? null : x; return render(); }
  if ('cancelmove' in D) { st.moving = null; return render(); }
  if (D.drop) {
    const mv = st.moving, dur = (new Date(mv.ends_at) - new Date(mv.starts_at)) / 60000, m = Number(D.drop);
    const { error } = await sb.from('bookings').update({ starts_at: iso(st.day, m), ends_at: iso(st.day, m + dur) }).eq('id', mv.id);
    if (error) { toast(errText(error), false); await loadDay(); return render(); }
    st.moving = null; await loadDay(); render();
    const msg = `Olá, ${mv.customer_name.split(' ')[0]}! Aqui é da ${st.shop.name}. Seu horário de ${mv.service_name} mudou para ${dayLong(st.day)} às ${hm(m)}. Tudo certo pra você?`;
    toast(`Horário movido para ${hm(m)}. <a href="${esc(waLink(mv.customer_phone, msg))}" target="_blank" rel="noopener" style="color:inherit;font-weight:600">Avisar cliente no WhatsApp</a>`, true, 0);
    return;
  }
  if (D.askcancel) { st.confirmCancel = D.askcancel; return render(); }
  if ('nocancel' in D) { st.confirmCancel = null; return render(); }
  if (D.docancel) {
    const x = st.bookings.find((y) => y.id === D.docancel);
    const { error } = await sb.from('bookings').update({ status: 'cancelled' }).eq('id', x.id);
    if (error) return toast(errText(error), false);
    st.confirmCancel = null; await loadDay(); render();
    const msg = `Olá, ${x.customer_name.split(' ')[0]}! Aqui é da ${st.shop.name}. Precisamos cancelar seu horário de ${x.service_name} (${dayLong(st.day)}). Quer remarcar?`;
    return toast(`Horário cancelado. <a href="${esc(waLink(x.customer_phone, msg))}" target="_blank" rel="noopener" style="color:inherit;font-weight:600">Avisar cliente no WhatsApp</a>`, true, 0);
  }
  if (D.delblock) { const { error } = await sb.from('blocks').delete().eq('id', D.delblock); if (error) return toast(errText(error), false); await Promise.all([loadDay(), loadFolgas()]); render(); return toast('Bloqueio removido.'); }

  // Serviços
  if (D.editsvc) {
    if (st.editSvc === D.editsvc) { st.editSvc = null; return render(); }
    const x = st.services.find((y) => y.id === D.editsvc);
    st.editSvc = D.editsvc; st.confirmCancel = null;
    st.draft = { name: x.name, price: x.price != null ? String(x.price).replace('.', ',') : '', dur: x.duration_min };
    return render();
  }
  if ('newsvc' in D) { st.editSvc = 'new'; st.draft = { name: '', price: '', dur: 30 }; render(); $('#dName')?.focus(); return; }
  if ('cancelsvc' in D) { st.editSvc = null; return render(); }
  if (D.dur) { keepDraft(); st.draft.dur = Math.min(480, Math.max(5, st.draft.dur + Number(D.dur))); return render(); }
  if ('savesvc' in D) {
    keepDraft();
    const d = st.draft, name = d.name.trim(), price = d.price.trim() === '' ? null : Number(d.price.replace(',', '.'));
    const err = !name ? 'Dê um nome ao serviço.' : (price !== null && (isNaN(price) || price < 0) ? 'Preço inválido. Ex.: 45,00' : '');
    if (err) { $('#svcErr').textContent = err; $('#svcErr').hidden = false; return; }
    const row = { name, price, duration_min: d.dur };
    const { error } = st.editSvc === 'new'
      ? await sb.from('services').insert({ ...row, shop_id: st.shop.id, sort: st.services.length + 1 })
      : await sb.from('services').update(row).eq('id', st.editSvc);
    if (error) { $('#svcErr').textContent = errText(error); $('#svcErr').hidden = false; return; }
    st.editSvc = null; await loadServices(); render(); return toast(esc(name) + ' salvo.');
  }
  if (D.togglesvc) {
    const x = st.services.find((y) => y.id === D.togglesvc);
    const { error } = await sb.from('services').update({ active: !x.active }).eq('id', x.id);
    if (error) return toast(errText(error), false);
    x.active = !x.active; render(); return toast(esc(x.name) + (x.active ? ' aparece para os clientes.' : ' foi escondido dos clientes.'));
  }
  if (D.delsvc) {
    if (st.confirmCancel !== 'svc' + D.delsvc) { keepDraft(); st.confirmCancel = 'svc' + D.delsvc; return render(); }
    const { error } = await sb.from('services').delete().eq('id', D.delsvc);
    if (error) return toast(errText(error), false);
    st.editSvc = null; st.confirmCancel = null; await loadServices(); render(); return toast('Serviço excluído.');
  }

  // Horários
  if (D.openday) {
    const w = Number(D.openday), h = st.hours[w];
    const row = { ...h, is_open: !h.is_open };
    const { error } = await sb.from('hours').upsert(row);
    if (error) return toast(errText(error), false);
    st.hours[w] = row; if (!row.is_open && st.editDay === w) st.editDay = null; return render();
  }
  if (D.editday) {
    const w = Number(D.editday);
    if (st.editDay === w) { st.editDay = null; return render(); }
    const h = st.hours[w];
    st.editDay = w; st.dayDraft = { open_min: h.open_min, close_min: h.close_min, lunch: h.lunch_start != null, lunch_start: h.lunch_start ?? 720, lunch_end: h.lunch_end ?? 780 };
    return render();
  }
  if (D.hstep) {
    const d = st.dayDraft, k = D.hstep, v = d[k] + Number(D.v);
    const lim = { open_min: [300, d.close_min - 60], close_min: [d.open_min + 60, 1410], lunch_start: [d.open_min + 30, d.lunch_end - 30], lunch_end: [d.lunch_start + 30, d.close_min - 30] }[k];
    if (v >= lim[0] && v <= lim[1]) d[k] = v; return render();
  }
  if ('lunch' in D) { st.dayDraft.lunch = !st.dayDraft.lunch; return render(); }
  if ('saveday' in D || 'copyweek' in D) {
    const d = st.dayDraft, days = 'copyweek' in D ? [1, 2, 3, 4, 5] : [st.editDay];
    const okLunch = d.lunch && d.lunch_start > d.open_min && d.lunch_end < d.close_min;
    const rows = days.map((w) => ({ shop_id: st.shop.id, weekday: w, is_open: true, open_min: d.open_min, close_min: d.close_min, lunch_start: okLunch ? d.lunch_start : null, lunch_end: okLunch ? d.lunch_end : null }));
    const { error } = await sb.from('hours').upsert(rows);
    if (error) return toast(errText(error), false);
    rows.forEach((r) => (st.hours[r.weekday] = r)); st.editDay = null; render();
    return toast(days.length > 1 ? 'Horário salvo de segunda a sexta.' : 'Horário de ' + WL[days[0]] + ' salvo.');
  }
  if (D.step) {
    const v = Number(D.step);
    const { error } = await sb.from('shops').update({ slot_step: v }).eq('id', st.shop.id);
    if (error) return toast(errText(error), false);
    st.shop.slot_step = v; render(); return toast('Intervalo de ' + v + ' minutos salvo.');
  }
  if ('newfolga' in D) return openBlock(todayStr());

  // Ajustes
  if (D.color) { keepShop(); st.shop._accent = D.color; applyAccent(D.color); st.shop.accent = D.color; return render(); }
  if ('copylink' in D) { try { await navigator.clipboard.writeText(location.origin + '/' + st.shop.slug); b.textContent = 'Copiado'; } catch { b.textContent = 'Copie manualmente'; } return; }
  if ('saveshop' in D) {
    keepShop();
    const s = st.shop, row = { name: s.name.trim() || 'Minha barbearia', address: s.address.trim(), whatsapp: String(s.whatsapp).replace(/\D/g, ''), accent: s.accent };
    const { error } = await sb.from('shops').update(row).eq('id', s.id);
    if (error) return toast(errText(error), false);
    Object.assign(s, row); $('#shopName').textContent = s.name; render(); return toast('Dados salvos.');
  }
  if ('logout' in D) { await sb.auth.signOut(); location.reload(); }
});

// Guarda o que foi digitado antes de redesenhar a tela
function keepDraft() { if ($('#dName')) { st.draft.name = $('#dName').value; st.draft.price = $('#dPrice').value; } }
function keepShop() { if ($('#aName')) { st.shop.name = $('#aName').value; st.shop.address = $('#aAddr').value; st.shop.whatsapp = $('#aWa').value; } }
document.addEventListener('input', (e) => { if (e.target.id === 'aWa') e.target.value = fmtPhone(e.target.value); });

start().catch(() => fail('Não foi possível carregar. Tente de novo.'));
