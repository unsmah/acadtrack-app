/* Shared runtime for every signed-in page. DOM is built with textContent only (no stored HTML is ever executed). */
const LANGS = ['en','fr','ar'];
let lang = 'ar';
try { const s = localStorage.getItem('acadtrack-lang'); if (LANGS.includes(s)) lang = s; } catch {}
const L = (en, fr, ar) => [en, fr, ar][LANGS.indexOf(lang)];
const db = supabase.createClient(ACADTRACK_CONFIG.url, ACADTRACK_CONFIG.anonKey);
const PAGE = document.body.dataset.page;
const PAGES = {};

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(2)) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}
function toast(msg, bad) {
  const el = h('div', { class: 'toast' + (bad ? ' bad' : ''), role: 'status' }, msg);
  document.body.append(el); setTimeout(() => el.remove(), 5000);
}
async function q(request) {
  const { data, error } = await request;
  if (error) { toast(error.message, true); throw error; }
  return data;
}
const field = (name, label, props = {}) => h('label', {}, label, h('input', { name, ...props }));
const area = (name, label, props = {}) => h('label', {}, label, h('textarea', { name, rows: 3, ...props }, props.value || ''));
const select = (name, label, options, props = {}) => h('label', {}, label, h('select', { name, ...props },
  options.map(([v, text]) => h('option', { value: v, selected: String(v) === String(props.value ?? '') }, text))));
const table = (heads, rows) => rows.length
  ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map(x => h('th', {}, x)))),
      h('tbody', {}, rows.map(r => h('tr', {}, r.map(c => h('td', {}, c)))))))
  : h('p', { class: 'muted' }, L('Nothing here yet', 'Rien pour le moment', 'لا يوجد شيء بعد'));
const card = (title, ...kids) => h('section', { class: 'card' }, title && h('h2', {}, title), ...kids);
const stats = items => h('div', { class: 'stats' }, items.map(([label, value, href]) =>
  h(href ? 'a' : 'div', { class: 'card stat', href }, h('strong', {}, value), h('span', {}, label))));
function form(fields, button, onsubmit) {
  const f = h('form', { onsubmit: async e => {
    e.preventDefault(); const b = f.querySelector('button[type=submit]'); b.disabled = true;
    try { await onsubmit(Object.fromEntries(new FormData(f)), f); } finally { b.disabled = false; }
  } }, fields, h('button', { type: 'submit' }, button));
  return f;
}
const button = (label, onclick, cls = '') => h('button', { type: 'button', class: cls, onclick }, label);
const del = (tableName, id, after) => button('✕', async () => {
  if (!confirm(L('Delete?', 'Supprimer ?', 'حذف؟'))) return;
  const gone = await q(db.from(tableName).delete().eq('id', id).select('id'));
  if (!gone.length) toast(L('Not allowed', 'Non autorisé', 'غير مسموح'), true);
  await after();
}, 'danger');
const saved = () => toast(L('Saved', 'Enregistré', 'تم الحفظ'));
const fullName = p => p ? `${p.first_name} ${p.last_name}` : '—';
const when = d => new Date(d).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' });
const DAYS = () => [...Array(7)].map((_, i) => new Date(Date.UTC(2027, 0, 3 + i)).toLocaleDateString(lang, { weekday: 'long', timeZone: 'UTC' }));
const STATUS = () => ({ present: L('Present','Présent','حاضر'), absent: L('Absent','Absent','غائب'), late: L('Late','En retard','متأخر'), excused: L('Excused','Justifié','غياب مبرر'),
  pending: L('Pending','En attente','قيد الانتظار'), approved: L('Approved','Acceptée','مقبول'), rejected: L('Rejected','Refusée','مرفوض'),
  active: L('Active','Actif','نشط'), suspended: L('Suspended','Suspendu','موقوف'), disabled: L('Disabled','Désactivé','معطل') });

function downloadFile(name, text, type) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
}
const csvCell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replaceAll('"', '""')}"`; };
const exportCsv = (name, heads, rows) => downloadFile(name + '.csv', '\ufeff' + [heads, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n'), 'text/csv');
const reportCard = (title, name, heads, rows) => card(title, h('div', { class: 'row no-print' },
  button('CSV (Excel)', () => exportCsv(name, heads, rows)), button(L('Print / PDF','Imprimer / PDF','طباعة / PDF'), () => print())), table(heads, rows));

/* Provisional computation: (exam × weight) + (continuous × (1 − weight)), resit replaces the exam if higher. */
function moduleAverage(evals, weight) {
  const n = e => 20 * e.score / e.max_score, mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  const ca = mean(evals.filter(e => !['exam','resit'].includes(e.kind)).map(n));
  let ex = mean(evals.filter(e => e.kind === 'exam').map(n));
  const resit = mean(evals.filter(e => e.kind === 'resit').map(n));
  if (resit != null) ex = Math.max(ex ?? 0, resit);
  if (ex == null) return ca;
  return ca == null ? ex : ex * weight + ca * (1 - weight);
}
const attendanceRate = rows => { const c = rows.filter(a => a.status !== 'excused'); return c.length ? Math.round(100 * c.filter(a => a.status !== 'absent').length / c.length) : null; };
const pct = v => v == null ? '—' : v + '%';
const num = v => v == null ? '—' : v.toFixed(2);

const HOME = { admin: 'dept-admin-dashboard', teacher: 'teacher-dashboard', student: 'student-dashboard' };
const roleOf = roles => roles.some(r => r.role === 'dept_admin' || r.role === 'platform_admin') ? 'admin'
  : roles.some(r => r.role === 'teacher') ? 'teacher' : roles.some(r => r.role === 'student') ? 'student' : null;
const MENU = () => ({
  student: [['dashboard',L('Dashboard','Tableau de bord','الرئيسية')],['modules',L('Modules','Modules','المقاييس')],['grades',L('Grades','Notes','النقاط')],['schedule',L('Schedule','Emploi du temps','الجدول')],['messages',L('Messages','Messages','الرسائل')],['reports',L('Documents','Documents','الوثائق')],['profile',L('Profile','Profil','الملف الشخصي')],['settings',L('Settings','Paramètres','الإعدادات')]].map(([k,v]) => ['student-' + k, v]),
  teacher: [['teacher-dashboard',L('Dashboard','Tableau de bord','الرئيسية')],['teacher-sessions',L('Sessions','Séances','الحصص')],['teacher-grades',L('Grades','Notes','النقاط')],['exams-generator',L('Exams','Examens','الامتحانات')],['teacher-messages',L('Messages','Messages','الرسائل')],['teacher-reports',L('Reports','Rapports','التقارير')],['teacher-profile',L('Profile','Profil','الملف الشخصي')]],
  admin: [['dashboard',L('Dashboard','Tableau de bord','الرئيسية')],['users',L('Users','Utilisateurs','المستخدمون')],['departments',L('Structure','Structure','الهيكلة')],['analytics',L('Analytics','Analyses','التحليلات')],['monitoring',L('Monitoring','Suivi','المتابعة')],['activity-logs',L('Activity log','Journal','سجل النشاط')],['messages',L('Messages','Messages','الرسائل')],['reports',L('Reports','Rapports','التقارير')],['profile',L('Profile','Profil','الملف الشخصي')],['settings',L('Settings','Paramètres','الإعدادات')]].map(([k,v]) => ['dept-admin-' + k, v]).concat([['admin-contact', L('Requests','Demandes','الطلبات')]])
});

async function whoami() {
  const { data: { session } } = await db.auth.getSession();
  if (!session) return null;
  const id = session.user.id;
  const profile = (await q(db.from('profiles').select('*').eq('id', id)))[0];
  if (!profile || profile.status !== 'active') return { id, profile: null, roles: [], role: null };
  const roles = await q(db.from('user_roles').select('role, department_id').eq('user_id', id));
  return { id, profile, roles, role: roleOf(roles), email: session.user.email };
}
const signOut = async () => { await db.auth.signOut(); location.href = 'login.html'; };

function chrome(me, title) {
  document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  const langs = h('select', { 'aria-label': 'Language', onchange: e => { try { localStorage.setItem('acadtrack-lang', e.target.value); } catch {} location.reload(); } },
    [['ar','العربية'],['fr','Français'],['en','English']].map(([v, n]) => h('option', { value: v, selected: v === lang }, n)));
  document.title = `${title} · AcadTrack`;
  document.body.prepend(h('header', { class: 'bar no-print' }, h('a', { href: 'index.html' }, h('strong', {}, 'AcadTrack')),
    h('span', {}, me ? fullName(me.profile) : ''), langs, me && button(L('Sign out','Déconnexion','تسجيل الخروج'), signOut)),
    me && h('nav', { class: 'nav no-print' }, MENU()[me.role].map(([p, label]) => h('a', { href: p + '.html', class: p === PAGE ? 'on' : null }, label))));
}

async function start() {
  const main = document.getElementById('main');
  const page = PAGES[PAGE];
  if (!page) return;
  try {
    let me = null;
    if (page.role) {
      me = await whoami();
      if (!me?.role) { location.replace('login.html'); return; }
      if (me.role !== page.role) { location.replace(HOME[me.role] + '.html'); return; }
    }
    chrome(me, page.title());
    const draw = async () => {
      const out = [h('h1', {}, page.title())];
      out.push(...[await page.render(me, draw)].flat().filter(Boolean));
      main.replaceChildren(...out);
    };
    await draw();
  } catch (e) {
    console.error(e);
    main.append(card(L('Something went wrong','Une erreur est survenue','حدث خطأ'), h('p', {}, e.message || String(e))));
  }
}
