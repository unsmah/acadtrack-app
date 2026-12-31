/* Shared helpers. All DOM is built with textContent (no innerHTML), so stored names cannot inject script. */
const T = {
 signin:['Sign in','Se connecter','تسجيل الدخول'], email:['Email','E-mail','البريد الإلكتروني'], password:['Password','Mot de passe','كلمة المرور'],
 signout:['Sign out','Déconnexion','تسجيل الخروج'], newpass:['New password (8+ characters)','Nouveau mot de passe (8+)','كلمة مرور جديدة (8 أحرف على الأقل)'],
 change:['Change password','Changer le mot de passe','تغيير كلمة المرور'], save:['Save','Enregistrer','حفظ'], add:['Add','Ajouter','إضافة'], saved:['Saved','Enregistré','تم الحفظ'],
 norole:['This account has no active role. Contact your department.','Ce compte n’a aucun rôle actif. Contactez le département.','لا يوجد دور نشط لهذا الحساب. اتصل بالقسم.'],
 modules:['My modules','Mes modules','مقاييسي'], grades:['Grades','Notes','النقاط'], attendance:['Attendance','Présence','الحضور'], teacher:['Teacher','Enseignant','الأستاذ'],
 module:['Module','Module','المقياس'], group:['Group','Groupe','الفوج'], student:['Student','Étudiant','الطالب'], score:['Score','Note','النقطة'], empty:['Nothing yet','Rien pour le moment','لا يوجد شيء بعد'],
 present:['Present','Présent','حاضر'], absent:['Absent','Absent','غائب'], late:['Late','En retard','متأخر'], excused:['Excused','Justifié','غياب مبرر'],
 session:['Session','Séance','الحصة'], newsession:['New session (date and time)','Nouvelle séance (date et heure)','حصة جديدة (التاريخ والوقت)'], room:['Room','Salle','القاعة'],
 evaluation:['Evaluation','Évaluation','التقييم'], neweval:['New evaluation','Nouvelle évaluation','تقييم جديد'], title:['Title','Intitulé','العنوان'], max:['Maximum','Barème','العلامة القصوى'],
 publish:['Visible to students','Visible aux étudiants','ظاهر للطلبة'], users:['Users','Utilisateurs','المستخدمون'], adduser:['Add user','Ajouter un utilisateur','إضافة مستخدم'],
 adduserhint:['First create the login in Supabase → Authentication → Users, then register the same email here.','Créez d’abord le compte dans Supabase → Authentication, puis enregistrez le même e-mail ici.','أنشئ الحساب أولًا في Supabase ← Authentication، ثم سجّل البريد نفسه هنا.'],
 first:['First name','Prénom','الاسم'], last:['Last name','Nom','اللقب'], number:['Student number','Matricule','رقم التسجيل'], year:['Enrollment year','Année d’inscription','سنة التسجيل'],
 specialty:['Specialty','Spécialité','التخصص'], role:['Role','Rôle','الدور'], status:['Status','Statut','الحالة'], active:['Active','Actif','نشط'], suspended:['Suspended','Suspendu','موقوف'],
 structure:['Groups and modules','Groupes et modules','الأفواج والمقاييس'], name:['Name','Nom','التسمية'], code:['Code','Code','الرمز'], semester:['Semester','Semestre','السداسي'],
 coef:['Coefficient','Coefficient','المعامل'], credits:['Credits','Crédits','الأرصدة'], assign:['Assign teacher','Affecter un enseignant','إسناد أستاذ'], assignments:['Assignments','Affectations','الإسنادات'],
 newgroup:['New group','Nouveau groupe','فوج جديد'], newmodule:['New module','Nouveau module','مقياس جديد']
};
const LANGS = ['en','fr','ar'];
let lang = LANGS.includes(localStorage.getItem('acadtrack-lang')) ? localStorage.getItem('acadtrack-lang') : 'ar';
const t = k => T[k] ? T[k][LANGS.indexOf(lang)] : k;
const db = supabase.createClient(ACADTRACK_CONFIG.url, ACADTRACK_CONFIG.anonKey);

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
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
const select = (name, label, options, props = {}) =>
  h('label', {}, label, h('select', { name, ...props }, options.map(([v, text]) => h('option', { value: v }, text))));
const table = (heads, rows) => rows.length
  ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map(x => h('th', {}, x)))),
      h('tbody', {}, rows.map(r => h('tr', {}, r.map(c => h('td', {}, c)))))))
  : h('p', { class: 'muted' }, t('empty'));
const card = (title, ...kids) => h('section', { class: 'card' }, h('h2', {}, title), ...kids);
function form(fields, button, onsubmit) {
  const f = h('form', { onsubmit: async e => {
    e.preventDefault(); const b = f.querySelector('button'); b.disabled = true;
    try { await onsubmit(Object.fromEntries(new FormData(f))); } finally { b.disabled = false; }
  } }, fields, h('button', { type: 'submit' }, button));
  return f;
}
const fullName = p => p ? `${p.first_name} ${p.last_name}` : '—';

function header(title) {
  document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  const pick = h('select', { 'aria-label': 'Language', onchange: e => { localStorage.setItem('acadtrack-lang', e.target.value); location.reload(); } },
    [['ar','العربية'],['fr','Français'],['en','English']].map(([v, n]) => h('option', { value: v, selected: v === lang }, n)));
  const bar = h('header', { class: 'bar' }, h('strong', {}, 'AcadTrack'), h('span', {}, title), pick);
  document.body.prepend(bar);
  return bar;
}

const HOME = { dept_admin: 'admin.html', platform_admin: 'admin.html', teacher: 'teacher.html', student: 'student.html' };
/** Resolve the signed-in user from the DATABASE (never from browser storage). */
async function whoami() {
  const { data: { session } } = await db.auth.getSession();
  if (!session) return null;
  const id = session.user.id;
  const profile = (await q(db.from('profiles').select('*').eq('id', id)))[0];
  if (!profile || profile.status !== 'active') return { id, profile: null, roles: [] };
  const roles = await q(db.from('user_roles').select('role, department_id').eq('user_id', id));
  return { id, profile, roles };
}
const signOut = async () => { await db.auth.signOut(); location.href = 'index.html'; };
async function requireRole(allowed, titleKey) {
  const me = await whoami();
  const mine = me?.roles.find(r => allowed.includes(r.role));
  if (!mine) { location.href = 'index.html'; return new Promise(() => {}); }
  const bar = header(`${t(titleKey)} · ${fullName(me.profile)}`);
  bar.append(h('button', { onclick: () => {
    const p = prompt(t('newpass'));
    if (p) q(db.auth.updateUser({ password: p })).then(() => toast(t('saved')));
  } }, t('change')), h('button', { onclick: signOut }, t('signout')));
  return { ...me, mine };
}
