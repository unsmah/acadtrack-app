const A = {
  async load(me) {
    let departments = await q(db.from('departments').select('*').order('name'));
    const platform = me.roles.some(r => r.role === 'platform_admin');
    if (!platform) departments = departments.filter(d => me.roles.some(r => r.department_id === d.id));
    const wanted = new URLSearchParams(location.search).get('d');
    const dept = departments.find(d => d.id === wanted) || departments[0];
    const [specialties, semesters, groups, modules, students, teachers, assignments] = await Promise.all([
      q(db.from('specialties').select('*').eq('department_id', dept.id).order('level')),
      q(db.from('semesters').select('*, academic_years(label)').order('starts_on')),
      q(db.from('groups').select('*').order('name')), q(db.from('modules').select('*').order('name')),
      q(db.from('students').select('*, profiles(first_name, last_name, email, status)').order('student_number')),
      q(db.from('teachers').select('*, profiles(first_name, last_name, email, status)').eq('department_id', dept.id)),
      q(db.from('module_assignments').select('*'))
    ]);
    const mine = new Set(specialties.map(s => s.id));
    const d = { dept, departments, platform, specialties, semesters, teachers,
      groups: groups.filter(x => mine.has(x.specialty_id)), modules: modules.filter(x => mine.has(x.specialty_id)),
      students: students.filter(x => mine.has(x.specialty_id)), assignments: assignments.filter(x => mine.has(x.specialty_id)) };
    d.spec = id => { const s = specialties.find(x => x.id === id); return s ? `${s.level} ${s.name}` : '—'; };
    d.sem = id => { const s = semesters.find(x => x.id === id); return s ? `${s.academic_years.label} S${s.index}` : '—'; };
    d.group = id => d.groups.find(g => g.id === id)?.name ?? '—';
    d.module = id => d.modules.find(m => m.id === id)?.name ?? '—';
    d.teacher = id => fullName(teachers.find(x => x.id === id)?.profiles);
    d.assignment = a => `${d.module(a.module_id)} · ${d.group(a.group_id)} · ${d.teacher(a.teacher_id)}`;
    return d;
  },
  /* one row of results per student and module */
  async results(d) {
    const ids = d.assignments.map(a => a.id);
    const [sessions, evals] = await Promise.all([q(db.from('sessions').select('id, assignment_id').in('assignment_id', ids)), q(db.from('evaluations').select('*').in('assignment_id', ids))]);
    const [attendance, grades] = await Promise.all([q(db.from('attendance').select('*').in('session_id', sessions.map(s => s.id))), q(db.from('grades').select('*').in('evaluation_id', evals.map(e => e.id)))]);
    const rows = [];
    for (const a of d.assignments) {
      const sids = new Set(sessions.filter(s => s.assignment_id === a.id).map(s => s.id));
      for (const s of d.students.filter(x => x.group_id === a.group_id)) {
        const marks = attendance.filter(x => x.student_id === s.id && sids.has(x.session_id));
        const list = grades.filter(g => g.student_id === s.id).map(g => ({ ...evals.find(e => e.id === g.evaluation_id), score: g.score })).filter(g => g.assignment_id === a.id);
        rows.push({ student: s, assignment: a, marks, rate: attendanceRate(marks), absences: marks.filter(x => x.status === 'absent').length,
          average: moduleAverage(list, d.modules.find(m => m.id === a.module_id).exam_weight) });
      }
    }
    return rows;
  },
  atRisk: rows => rows.filter(r => (r.average != null && r.average < 10) || r.absences >= 3)
};
const mean = list => list.length ? list.reduce((a, b) => a + b, 0) / list.length : null;
const invite = data => db.functions.invoke('admin-users', { body: data }).then(async ({ data: out, error }) => {
  if (error) { const body = await error.context?.json?.().catch(() => null); throw new Error(body?.error || error.message); }
  return out;
});
function passwords(list) {
  const box = card(L('Temporary passwords (shown once)','Mots de passe temporaires (affichés une fois)','كلمات المرور المؤقتة (تظهر مرة واحدة)'),
    table([L('Email','E-mail','البريد'), L('Password','Mot de passe','كلمة المرور')], list), button('CSV', () => exportCsv('accounts', ['email','password'], list)));
  document.getElementById('main').prepend(box); box.scrollIntoView();
}
PAGES['dept-admin-dashboard'] = { role: 'admin', title: () => L('Department dashboard','Tableau de bord du département','لوحة القسم'), async render(me, draw) {
  const d = await A.load(me), rows = await A.results(d);
  const post = h('details', {}, h('summary', {}, L('New announcement','Nouvelle annonce','إعلان جديد')), form([
    select('audience', L('For','Pour','إلى'), [['all', L('Everyone','Tous','الجميع')], ['students', L('Students','Étudiants','الطلبة')], ['teachers', L('Teachers','Enseignants','الأساتذة')]]), ...announceFields()],
    L('Publish','Publier','نشر'), async v => { await q(db.from('announcements').insert({ ...v, department_id: d.dept.id })); await draw(); }));
  return [h('p', { class: 'muted' }, d.dept.name),
    stats([[L('Students','Étudiants','الطلبة'), d.students.length, 'dept-admin-users.html'], [L('Teachers','Enseignants','الأساتذة'), d.teachers.length, 'dept-admin-users.html'],
      [L('Modules','Modules','المقاييس'), d.modules.length, 'dept-admin-departments.html'], [L('At risk','En difficulté','طلبة متعثرون'), new Set(A.atRisk(rows).map(r => r.student.id)).size, 'dept-admin-analytics.html']]),
    await justificationCard(draw), await announcements(me, draw, post), await calendar()];
} };
PAGES['dept-admin-users'] = { role: 'admin', title: () => L('Users','Utilisateurs','المستخدمون'), async render(me, draw) {
  const d = await A.load(me);
  const specOpts = d.specialties.map(s => [s.id, d.spec(s.id)]);
  const manage = (profileId, status) => h('div', { class: 'row' },
    button(STATUS()[status], async () => { await q(db.rpc('admin_set_status', { p_profile: profileId, p_status: status === 'active' ? 'suspended' : 'active' })); await draw(); }),
    button(L('Reset password','Réinitialiser','كلمة مرور جديدة'), async () => {
      if (!confirm(L('Create a new password?','Nouveau mot de passe ?','إنشاء كلمة مرور جديدة؟'))) return;
      try { const out = await invite({ action: 'reset', profile_id: profileId });
        const p = [...d.students, ...d.teachers].find(x => x.profile_id === profileId).profiles; passwords([[p.email, out.password]]); } catch (e) { toast(e.message, true); }
    }));
  const common = () => [field('email', L('Email','E-mail','البريد الإلكتروني'), { type: 'email', required: true }), field('first', L('First name','Prénom','الاسم'), { required: true }), field('last', L('Last name','Nom','اللقب'), { required: true })];
  const create = async (data) => { const out = await invite({ action: 'create', department: d.dept.id, ...data }); return [data.email, out.password]; };
  const add = (role, fields) => form(fields, L('Create account','Créer le compte','إنشاء الحساب'), async v => {
    try { const row = await create({ ...v, role }); await draw(); passwords([row]); } catch (e) { toast(e.message, true); } });
  const bulk = h('input', { type: 'file', accept: '.csv', onchange: async e => {
    const done = [], failed = [];
    const spec = e.target.closest('section').querySelector('select').value;
    for (const line of (await e.target.files[0].text()).replace('\ufeff', '').split(/\r?\n/).filter(Boolean)) {
      const [email, first, last, number] = line.split(/[,;\t]/).map(x => x.replaceAll('"', '').trim());
      if (!email?.includes('@')) continue;
      try { done.push(await create({ role: 'student', email, first, last, number, specialty: spec })); } catch (err) { failed.push(`${email}: ${err.message}`); }
    }
    await draw(); if (done.length) passwords(done); if (failed.length) toast(failed.slice(0, 5).join(' | '), true);
  } });
  return [
    card(L('Students','Étudiants','الطلبة'), table([L('Number','Matricule','الرقم'), L('Name','Nom','الاسم'), L('Email','E-mail','البريد'), L('Specialty','Spécialité','التخصص'), L('Group','Groupe','الفوج'), ''],
      d.students.map(s => [s.student_number, fullName(s.profiles), s.profiles.email, d.spec(s.specialty_id),
        h('select', { 'aria-label': `group ${s.profiles.email}`, onchange: async e => { await q(db.from('students').update({ group_id: e.target.value || null }).eq('id', s.id)); saved(); } },
          [h('option', { value: '' }, '—'), d.groups.filter(g => g.specialty_id === s.specialty_id).map(g => h('option', { value: g.id, selected: g.id === s.group_id }, `${g.name} (${d.sem(g.semester_id)})`))]),
        manage(s.profile_id, s.profiles.status)]))),
    card(L('Teachers','Enseignants','الأساتذة'), table([L('Name','Nom','الاسم'), L('Email','E-mail','البريد'), L('Title','Grade','الرتبة'), ''],
      d.teachers.map(x => [fullName(x.profiles), x.profiles.email, x.title || '—', manage(x.profile_id, x.profiles.status)]))),
    card(L('Add a student','Ajouter un étudiant','إضافة طالب'), add('student', [...common(), field('number', L('Student number','Matricule','رقم التسجيل'), { required: true }),
      select('specialty', L('Specialty','Spécialité','التخصص'), specOpts), field('year', L('Enrollment year','Année d’inscription','سنة التسجيل'), { type: 'number', min: 1970, max: 2100 })])),
    card(L('Add a teacher','Ajouter un enseignant','إضافة أستاذ'), add('teacher', [...common(), field('title', L('Title','Grade','الرتبة'))])),
    card(L('Import students (CSV: email, first name, last name, number)','Importer des étudiants (CSV : e-mail, prénom, nom, matricule)','استيراد الطلبة (CSV: البريد، الاسم، اللقب، الرقم)'),
      select('s', L('Specialty','Spécialité','التخصص'), specOpts), bulk)];
} };
PAGES['dept-admin-departments'] = { role: 'admin', title: () => L('Academic structure','Structure pédagogique','الهيكلة البيداغوجية'), async render(me, draw) {
  const d = await A.load(me);
  const [schedules, events] = await Promise.all([q(db.from('schedules').select('*').order('weekday').order('starts')), q(db.from('events').select('*').eq('department_id', d.dept.id).order('starts_on'))]);
  const specOpts = d.specialties.map(s => [s.id, d.spec(s.id)]), semOpts = d.semesters.map(s => [s.id, d.sem(s.id)]);
  const uni = d.dept.university_id;
  const add = (tableName, fields, extra) => h('details', {}, h('summary', {}, L('Add','Ajouter','إضافة')), form(fields, L('Add','Ajouter','إضافة'), async v => {
    const row = extra ? extra(v) : v; if (!row) return;
    for (const k in row) if (row[k] === '') row[k] = null;
    await q(db.from(tableName).insert(row)); await draw(); }));
  const name = field('name', L('Name','Nom','التسمية'), { required: true });
  return [
    d.platform && card(L('Departments','Départements','الأقسام'), table([L('Code','Code','الرمز'), L('Name','Nom','التسمية'), ''], d.departments.map(x => [x.code,
      h('a', { href: '?d=' + x.id, class: 'link' }, x.name), del('departments', x.id, draw)])), add('departments', [field('code', L('Code','Code','الرمز'), { required: true }), field('name', L('Name','Nom','التسمية'), { required: true })], v => ({ ...v, university_id: uni }))),
    card(`${L('Specialties','Spécialités','التخصصات')} · ${d.dept.name}`, table([L('Level','Niveau','المستوى'), L('Name','Nom','التسمية'), ''], d.specialties.map(s => [s.level, s.name, del('specialties', s.id, draw)])),
      add('specialties', [select('level', L('Level','Niveau','المستوى'), ['L1','L2','L3','M1','M2','PhD'].map(x => [x, x])), name, field('code', L('Code','Code','الرمز'), { required: true })], v => ({ ...v, university_id: uni, department_id: d.dept.id }))),
    card(L('Groups','Groupes','الأفواج'), table([L('Group','Groupe','الفوج'), L('Specialty','Spécialité','التخصص'), L('Semester','Semestre','السداسي'), ''], d.groups.map(g => [g.name, d.spec(g.specialty_id), d.sem(g.semester_id), del('groups', g.id, draw)])),
      add('groups', [select('specialty_id', L('Specialty','Spécialité','التخصص'), specOpts), select('semester_id', L('Semester','Semestre','السداسي'), semOpts), field('name', L('Group name','Nom du groupe','اسم الفوج'), { required: true })], v => ({ ...v, university_id: uni }))),
    card(L('Modules','Modules','المقاييس'), table([L('Code','Code','الرمز'), L('Module','Module','المقياس'), L('Specialty','Spécialité','التخصص'), L('Coef.','Coef.','المعامل'), ''], d.modules.map(m => [m.code, m.name, d.spec(m.specialty_id), m.coefficient, del('modules', m.id, draw)])),
      add('modules', [select('specialty_id', L('Specialty','Spécialité','التخصص'), specOpts), select('semester_id', L('Semester','Semestre','السداسي'), semOpts), field('name', L('Module name','Nom du module','اسم المقياس'), { required: true }),
        field('code', L('Code','Code','الرمز'), { required: true }), field('coefficient', L('Coefficient','Coefficient','المعامل'), { type: 'number', value: 1, min: 0.5, step: 0.5 }), field('credits', L('Credits','Crédits','الأرصدة'), { type: 'number', value: 4, min: 0 }),
        field('exam_weight', L('Exam weight (0–1)','Poids de l’examen (0–1)','وزن الامتحان (0–1)'), { type: 'number', value: 0.6, min: 0, max: 1, step: 0.05 })], v => ({ ...v, university_id: uni }))),
    card(L('Teaching assignments','Affectations','إسناد المقاييس'), table([L('Assignment','Affectation','الإسناد'), ''], d.assignments.map(a => [d.assignment(a), del('module_assignments', a.id, draw)])),
      add('module_assignments', [select('module_id', L('Module','Module','المقياس'), d.modules.map(m => [m.id, `${m.name} (${d.sem(m.semester_id)})`])),
        select('group_id', L('Group','Groupe','الفوج'), d.groups.map(g => [g.id, `${d.spec(g.specialty_id)} · ${g.name} (${d.sem(g.semester_id)})`])),
        select('teacher_id', L('Teacher','Enseignant','الأستاذ'), d.teachers.map(x => [x.id, fullName(x.profiles)]))], v => {
          const m = d.modules.find(x => x.id === v.module_id), g = d.groups.find(x => x.id === v.group_id);
          if (!m || !g || !v.teacher_id || m.specialty_id !== g.specialty_id || m.semester_id !== g.semester_id) { toast(L('Module and group must match','Module et groupe incompatibles','المقياس والفوج غير متطابقين'), true); return null; }
          return { ...v, specialty_id: m.specialty_id, university_id: uni };
        })),
    card(L('Timetable','Emploi du temps','الجدول الزمني'), table([L('Day','Jour','اليوم'), L('Time','Horaire','التوقيت'), L('Class','Cours','الحصة'), L('Room','Salle','القاعة'), ''],
      schedules.filter(s => d.assignments.some(a => a.id === s.assignment_id)).map(s => [DAYS()[s.weekday], `${s.starts.slice(0,5)}–${s.ends.slice(0,5)}`, d.assignment(d.assignments.find(a => a.id === s.assignment_id)), s.room || '—', del('schedules', s.id, draw)])),
      add('schedules', [select('assignment_id', L('Class','Cours','الحصة'), d.assignments.map(a => [a.id, d.assignment(a)])), select('weekday', L('Day','Jour','اليوم'), DAYS().map((n, i) => [i, n])),
        field('starts', L('From','De','من'), { type: 'time', required: true }), field('ends', L('To','À','إلى'), { type: 'time', required: true }), field('room', L('Room','Salle','القاعة'))])),
    card(L('Academic calendar','Calendrier','الرزنامة'), table([L('Date','Date','التاريخ'), L('Event','Événement','الحدث'), ''], events.map(e => [e.starts_on, e.title, del('events', e.id, draw)])),
      add('events', [field('title', L('Event','Événement','الحدث'), { required: true }), field('starts_on', L('From','Du','من'), { type: 'date', required: true }), field('ends_on', L('To','Au','إلى'), { type: 'date' })], v => ({ ...v, department_id: d.dept.id }))),
    d.platform && card(L('Academic years and semesters','Années et semestres','السنوات والسداسيات'), table([L('Semester','Semestre','السداسي'), L('From','Du','من'), L('To','Au','إلى')], d.semesters.map(s => [d.sem(s.id), s.starts_on, s.ends_on])),
      h('details', {}, h('summary', {}, L('New academic year','Nouvelle année','سنة جامعية جديدة')), form([field('label', L('Label (2027/2028)','Libellé','التسمية'), { required: true }),
        field('a', L('S1 start','Début S1','بداية س1'), { type: 'date', required: true }), field('b', L('S1 end','Fin S1','نهاية س1'), { type: 'date', required: true }),
        field('c', L('S2 start','Début S2','بداية س2'), { type: 'date', required: true }), field('e', L('S2 end','Fin S2','نهاية س2'), { type: 'date', required: true })], L('Add','Ajouter','إضافة'), async v => {
          if (!(v.a < v.b && v.b < v.c && v.c < v.e)) return toast(L('Dates are not in order','Dates incohérentes','التواريخ غير مرتبة'), true);
          const y = (await q(db.from('academic_years').insert({ university_id: uni, label: v.label, starts_on: v.a, ends_on: v.e }).select()))[0];
          await q(db.from('semesters').insert([[1, v.a, v.b], [2, v.c, v.e]].map(([index, starts_on, ends_on]) => ({ university_id: uni, academic_year_id: y.id, index, starts_on, ends_on })))); await draw(); })))
  ];
} };
PAGES['dept-admin-analytics'] = { role: 'admin', title: () => L('Analytics','Analyses','التحليلات'), async render(me) {
  const d = await A.load(me), rows = await A.results(d);
  const byModule = d.assignments.map(a => {
    const r = rows.filter(x => x.assignment === a), avg = r.map(x => x.average).filter(x => x != null), rate = r.map(x => x.rate).filter(x => x != null);
    return [d.assignment(a), r.length, num(mean(avg)), avg.length ? Math.round(100 * avg.filter(x => x >= 10).length / avg.length) + '%' : '—', pct(rate.length ? Math.round(mean(rate)) : null)];
  });
  return [reportCard(L('By class','Par classe','حسب المقياس'), 'classes', [L('Class','Classe','المقياس'), L('Students','Étudiants','الطلبة'), L('Average','Moyenne','المعدل'), L('Pass rate','Réussite','نسبة النجاح'), L('Attendance','Présence','الحضور')], byModule),
    reportCard(L('Students at risk (average below 10 or 3+ absences)','Étudiants en difficulté','الطلبة المتعثرون (معدل دون 10 أو 3 غيابات)'), 'at-risk', [L('Student','Étudiant','الطالب'), L('Module','Module','المقياس'), L('Average','Moyenne','المعدل'), L('Absences','Absences','الغيابات')],
      A.atRisk(rows).map(r => [fullName(r.student.profiles), d.module(r.assignment.module_id), num(r.average), r.absences]))];
} };
PAGES['dept-admin-reports'] = { role: 'admin', title: () => L('Reports','Rapports','التقارير'), async render(me) {
  const d = await A.load(me), rows = await A.results(d);
  return [reportCard(L('Student list','Liste des étudiants','قائمة الطلبة'), 'students', [L('Number','Matricule','الرقم'), L('Name','Nom','الاسم'), L('Email','E-mail','البريد'), L('Specialty','Spécialité','التخصص'), L('Group','Groupe','الفوج')],
      d.students.map(s => [s.student_number, fullName(s.profiles), s.profiles.email, d.spec(s.specialty_id), d.group(s.group_id)])),
    reportCard(L('Results and attendance','Résultats et présence','النتائج والحضور'), 'results', [L('Number','Matricule','الرقم'), L('Student','Étudiant','الطالب'), L('Module','Module','المقياس'), L('Average','Moyenne','المعدل'), L('Attendance','Présence','الحضور'), L('Absences','Absences','الغيابات')],
      rows.map(r => [r.student.student_number, fullName(r.student.profiles), d.module(r.assignment.module_id), num(r.average), pct(r.rate), r.absences]))];
} };
async function logRows(limit) {
  const [logs, people] = await Promise.all([q(db.from('audit_logs').select('*').order('id', { ascending: false }).limit(limit)), q(db.rpc('contacts'))]);
  const name = Object.fromEntries(people.map(p => [p.id, fullName(p)]));
  return logs.map(l => [when(l.created_at), name[l.actor_id] || L('You / system','Vous / système','أنت / النظام'), l.action, l.entity]);
}
const logCols = () => [L('Time','Date','الوقت'), L('Who','Qui','من'), L('Action','Action','العملية'), L('Record','Objet','السجل')];
PAGES['dept-admin-activity-logs'] = { role: 'admin', title: () => L('Activity log','Journal d’activité','سجل النشاط'), async render() {
  return reportCard(L('Last 300 changes','300 dernières opérations','آخر 300 عملية'), 'activity', logCols(), await logRows(300));
} };
PAGES['dept-admin-monitoring'] = { role: 'admin', title: () => L('Monitoring','Suivi','المتابعة'), async render(me, draw) {
  const d = await A.load(me);
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const sessions = await q(db.from('sessions').select('id, assignment_id, scheduled_at, attendance(status)').gte('scheduled_at', since).in('assignment_id', d.assignments.map(a => a.id)).order('scheduled_at', { ascending: false }));
  const suspended = [...d.students, ...d.teachers].filter(x => x.profiles.status !== 'active').length;
  return [stats([[L('Sessions (7 days)','Séances (7 j)','حصص 7 أيام'), sessions.length], [L('Without attendance','Sans appel','دون تسجيل حضور'), sessions.filter(s => !s.attendance.length && new Date(s.scheduled_at) < new Date()).length],
    [L('Students without group','Sans groupe','طلبة دون فوج'), d.students.filter(s => !s.group_id).length], [L('Suspended accounts','Comptes suspendus','حسابات موقوفة'), suspended]]),
    card(L('Recent sessions','Séances récentes','آخر الحصص'), table([L('Class','Classe','المقياس'), L('Time','Date','الوقت'), L('Marked','Pointés','المسجلون')], sessions.map(s => [d.assignment(d.assignments.find(a => a.id === s.assignment_id)), when(s.scheduled_at), s.attendance.length]))),
    card(L('Latest activity','Dernières opérations','آخر العمليات'), table(logCols(), await logRows(15)))];
} };
PAGES['admin-contact'] = { role: 'admin', title: () => L('Requests inbox','Boîte des demandes','صندوق الطلبات'), async render(me, draw) {
  const rows = await q(db.from('requests').select('*').order('created_at', { ascending: false }).limit(200));
  return card(null, rows.map(r => h('article', { class: 'item' + (r.status === 'new' ? ' new' : '') }, h('strong', {}, `${r.name} · ${r.kind}`), h('p', {}, r.organisation || ''), h('p', { class: 'pre' }, r.message || ''),
    h('a', { class: 'link', href: 'mailto:' + encodeURIComponent(r.email).replace('%40', '@') }, r.email), h('small', { class: 'muted' }, ' · ' + when(r.created_at)),
    r.status === 'new' && button(L('Mark handled','Marquer traitée','تمت المعالجة'), async () => { await q(db.from('requests').update({ status: 'handled' }).eq('id', r.id)); await draw(); }))), !rows.length && table([], []));
} };
