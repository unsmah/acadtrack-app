const T = {
  async load(me) {
    const teacher = (await q(db.from('teachers').select('*').eq('profile_id', me.id)))[0];
    const assignments = teacher ? await q(db.from('module_assignments').select('id, group_id, specialty_id, modules(id, name, exam_weight, syllabus), groups(name), specialties:modules(specialties(department_id))').eq('teacher_id', teacher.id)) : [];
    const label = a => `${a.modules.name} · ${a.groups.name}`;
    return { teacher, assignments, label };
  },
  /* module/group picker remembered in the address bar */
  pick(d, draw) {
    const id = new URLSearchParams(location.search).get('a');
    const current = d.assignments.find(a => a.id === id) || d.assignments[0];
    const picker = current && card(null, select('a', L('Module · group','Module · groupe','المقياس · الفوج'), d.assignments.map(a => [a.id, d.label(a)]),
      { value: current.id, onchange: e => { history.replaceState(null, '', '?a=' + e.target.value); draw(); } }));
    return [current, picker || card(null, h('p', {}, L('No module is assigned to you yet.','Aucun module ne vous est affecté.','لم يسند إليك أي مقياس بعد.')))];
  },
  students: a => q(db.from('students').select('id, student_number, profiles(first_name, last_name)').eq('group_id', a.group_id).order('student_number')),
  async results(a) {
    const [students, sessions, evals] = await Promise.all([T.students(a),
      q(db.from('sessions').select('id').eq('assignment_id', a.id)), q(db.from('evaluations').select('*').eq('assignment_id', a.id))]);
    const [attendance, grades] = await Promise.all([
      q(db.from('attendance').select('*').in('session_id', sessions.map(s => s.id))),
      q(db.from('grades').select('*').in('evaluation_id', evals.map(e => e.id)))]);
    return students.map(s => {
      const marks = attendance.filter(x => x.student_id === s.id);
      return { ...s, name: fullName(s.profiles), rate: attendanceRate(marks), absences: marks.filter(x => x.status === 'absent').length,
        average: moduleAverage(grades.filter(g => g.student_id === s.id).map(g => ({ ...evals.find(e => e.id === g.evaluation_id), score: g.score })), a.modules.exam_weight) };
    });
  }
};
async function justificationCard(draw) {
  const rows = await q(db.from('justifications').select('*, students(profiles(first_name, last_name)), sessions(scheduled_at)').eq('status', 'pending').order('created_at'));
  return card(L('Absence justifications to review','Justificatifs à traiter','تبريرات الغياب المنتظرة'), table(
    [L('Student','Étudiant','الطالب'), L('Session','Séance','الحصة'), L('Reason','Motif','السبب'), ''],
    rows.map(j => [fullName(j.students?.profiles), when(j.sessions.scheduled_at), h('div', {}, j.reason,
      j.attachment && h('a', { href: j.attachment, download: 'proof.' + (j.attachment.startsWith('data:application/pdf') ? 'pdf' : j.attachment.startsWith('data:image/png') ? 'png' : 'jpg'), class: 'link' }, ' 📎')),
      h('div', { class: 'row' }, [[true, '✓'], [false, '✕']].map(([ok, s]) => button(s, async () => { await q(db.rpc('review_justification', { p_id: j.id, p_approve: ok })); saved(); await draw(); }, ok ? '' : 'danger')))])));
}
PAGES['teacher-dashboard'] = { role: 'teacher', title: () => L('Professor dashboard','Tableau de bord enseignant','لوحة الأستاذ'), async render(me, draw) {
  const d = await T.load(me);
  const post = d.assignments.length ? h('details', {}, h('summary', {}, L('Post to a group','Publier à un groupe','نشر إعلان لفوج')), form(
    [select('a', L('Group','Groupe','الفوج'), d.assignments.map(a => [a.id, d.label(a)])), ...announceFields()], L('Publish','Publier','نشر'), async v => {
      const a = d.assignments.find(x => x.id === v.a);
      await q(db.from('announcements').insert({ department_id: a.specialties.specialties.department_id, group_id: a.group_id, audience: 'students', title: v.title, body: v.body })); await draw();
    })) : null;
  return [stats([[L('Classes','Classes','الأفواج'), d.assignments.length, 'teacher-sessions.html'], [L('Grades','Notes','النقاط'), '✎', 'teacher-grades.html'], [L('Exams','Examens','الامتحانات'), '📄', 'exams-generator.html']]),
    ...d.assignments.map(a => card(d.label(a), form([area('syllabus', L('Syllabus (seen by students of this module)','Programme','برنامج المقياس'), { value: a.modules.syllabus || '' })], L('Save','Enregistrer','حفظ'), async v => {
      await q(db.rpc('teacher_set_syllabus', { p_module: a.modules.id, p_text: v.syllabus })); saved(); }))),
    await justificationCard(draw), await timetable(['teacher_id', d.teacher.id]), await announcements(me, draw, post), await calendar()];
} };
PAGES['teacher-sessions'] = { role: 'teacher', title: () => L('Sessions & attendance','Séances et présence','الحصص والحضور'), async render(me, draw) {
  const d = await T.load(me), [a, picker] = T.pick(d, draw);
  if (!a) return picker;
  const [students, sessions] = await Promise.all([T.students(a), q(db.from('sessions').select('*').eq('assignment_id', a.id).order('scheduled_at', { ascending: false }))]);
  const add = card(L('New session','Nouvelle séance','حصة جديدة'), form([field('scheduled_at', L('Date and time','Date et heure','التاريخ والوقت'), { type: 'datetime-local', required: true }),
    select('kind', L('Type','Type','النوع'), [['cours','Cours'],['td','TD'],['tp','TP']]), field('room', L('Room','Salle','القاعة'))], L('Add','Ajouter','إضافة'), async v => {
      await q(db.from('sessions').insert({ assignment_id: a.id, scheduled_at: new Date(v.scheduled_at).toISOString(), kind: v.kind, room: v.room || null })); await draw(); }));
  if (!sessions.length) return [picker, add];
  const box = h('div', { class: 'stack' });
  const pick = select('s', L('Session','Séance','الحصة'), sessions.map(s => [s.id, `${when(s.scheduled_at)} · ${s.kind.toUpperCase()}`]), { onchange: () => load() });
  let timer;
  async function load() {
    clearInterval(timer);
    const sid = pick.querySelector('select').value;
    const marks = Object.fromEntries((await q(db.from('attendance').select('*').eq('session_id', sid))).map(m => [m.student_id, m.status]));
    if (sid !== pick.querySelector('select').value) return;
    const qr = h('div', { class: 'qr' });
    const show = async () => {
      if (!qr.isConnected) return clearInterval(timer);
      const code = await q(db.rpc('checkin_code', { p_session: sid }));
      if (!code) { clearInterval(timer); qr.replaceChildren(L('Check-in closed','Pointage fermé','التسجيل مغلق')); return; }
      if (qr.dataset.code === code) return;
      qr.dataset.code = code;
      const img = h('div');
      if (window.QRCode) new QRCode(img, { text: new URL('student-dashboard.html?code=' + code, location.href).href, width: 220, height: 220 });
      qr.replaceChildren(img, h('strong', { class: 'code' }, code));
    };
    const open = card(L('QR / code check-in','Pointage par QR / code','الحضور بالرمز'),
      form([field('minutes', L('Open for (minutes)','Durée (min)','مدة الفتح (دقيقة)'), { type: 'number', value: 10, min: 1, max: 180 }),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'geo' }), L('Only within 150 m of my position','À moins de 150 m de moi','فقط على بعد 150 م من موقعي'))],
        L('Open check-in','Ouvrir','فتح التسجيل'), async v => {
          let c = null;
          if (v.geo && !(c = await position())) return toast(L('Location unavailable','Position indisponible','تعذر تحديد الموقع'), true);
          await q(db.rpc('open_checkin', { p_session: sid, p_minutes: +v.minutes, p_lat: c?.latitude, p_lng: c?.longitude, p_radius: c ? 150 : null }));
          await show(); clearInterval(timer); timer = setInterval(show, 5000);
        }), qr, button(L('Refresh list','Actualiser','تحديث القائمة'), () => load()));
    const manual = card(L('Attendance sheet','Feuille de présence','ورقة الحضور'), form(table([L('Student','Étudiant','الطالب'), L('Status','Statut','الحالة')], students.map(s =>
      [fullName(s.profiles), h('select', { name: s.id, 'aria-label': fullName(s.profiles) }, ['', 'present','absent','late','excused'].map(v => h('option', { value: v, selected: v === (marks[s.id] || '') }, v ? STATUS()[v] : '—')))])),
      L('Save','Enregistrer','حفظ'), async v => {
        const rows = Object.entries(v).filter(([, x]) => x).map(([student_id, status]) => ({ session_id: sid, student_id, status }));
        if (rows.length) await q(db.from('attendance').upsert(rows));
        saved();
      }), button(L('Delete this session','Supprimer la séance','حذف الحصة'), async () => {
        if (confirm(L('Delete session and its attendance?','Supprimer ?','حذف الحصة وحضورها؟'))) { await q(db.from('sessions').delete().eq('id', sid)); await draw(); } }, 'danger'));
    box.replaceChildren(open, manual);
  }
  await load();
  return [picker, add, card(null, pick), box];
} };
PAGES['teacher-grades'] = { role: 'teacher', title: () => L('Grades','Notes','النقاط'), async render(me, draw) {
  const d = await T.load(me), [a, picker] = T.pick(d, draw);
  if (!a) return picker;
  const [students, evals] = await Promise.all([T.students(a), q(db.from('evaluations').select('*').eq('assignment_id', a.id).order('created_at'))]);
  const add = card(L('New evaluation','Nouvelle évaluation','تقييم جديد'), form([field('title', L('Title','Intitulé','العنوان'), { required: true }),
    select('kind', L('Type','Type','النوع'), [['td','TD'],['tp','TP'],['test','Interro'],['exam','Examen'],['resit','Rattrapage']]),
    field('max_score', L('Maximum','Barème','العلامة القصوى'), { type: 'number', value: 20, min: 1, max: 100, required: true })], L('Add','Ajouter','إضافة'), async v => {
      await q(db.from('evaluations').insert({ assignment_id: a.id, ...v })); await draw(); }));
  const sheets = await Promise.all(evals.map(async ev => {
    const scores = Object.fromEntries((await q(db.from('grades').select('*').eq('evaluation_id', ev.id))).map(g => [g.student_id, g.score]));
    const f = form(table([L('Student','Étudiant','الطالب'), `/ ${ev.max_score}`], students.map(s => [fullName(s.profiles),
      h('input', { name: s.id, type: 'number', min: 0, max: ev.max_score, step: '0.25', value: scores[s.id] ?? '', 'aria-label': `${ev.title} ${fullName(s.profiles)}` })])),
      L('Save','Enregistrer','حفظ'), async v => {
        const rows = Object.entries(v).filter(([, x]) => x !== '').map(([student_id, score]) => ({ evaluation_id: ev.id, student_id, score: +score }));
        const cleared = Object.keys(v).filter(k => v[k] === '' && k in scores);
        if (rows.length) await q(db.from('grades').upsert(rows));
        if (cleared.length) await q(db.from('grades').delete().eq('evaluation_id', ev.id).in('student_id', cleared));
        saved(); await draw();
      });
    const csv = h('input', { type: 'file', accept: '.csv', onchange: async e => {
      let n = 0;
      for (const line of (await e.target.files[0].text()).split(/\r?\n/)) {
        const [number, score] = line.replaceAll('"', '').split(/[,;\t]/);
        const s = students.find(x => x.student_number === number?.replace('\ufeff', '').trim());
        if (s && score?.trim() && !isNaN(+score)) { f.elements[s.id].value = +score; n++; }
      }
      toast(`${n} ✓ · ${L('now press Save','appuyez sur Enregistrer','اضغط حفظ')}`);
    } });
    return card(`${ev.title} · ${ev.kind.toUpperCase()}`,
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: ev.published, 'aria-label': `publish ${ev.title}`, onchange: async e => { await q(db.from('evaluations').update({ published: e.target.checked }).eq('id', ev.id)); saved(); } }), L('Visible to students','Visible aux étudiants','ظاهر للطلبة')),
      f, h('label', {}, L('Import CSV (student number, score)','Importer CSV (matricule, note)','استيراد CSV (رقم التسجيل، النقطة)'), csv),
      del('evaluations', ev.id, draw));
  }));
  return [picker, add, ...sheets];
} };
PAGES['teacher-reports'] = { role: 'teacher', title: () => L('Reports','Rapports','التقارير'), async render(me, draw) {
  const d = await T.load(me), [a, picker] = T.pick(d, draw);
  if (!a) return picker;
  const rows = await T.results(a);
  return [picker, reportCard(d.label(a), 'class-report', [L('Number','Matricule','رقم التسجيل'), L('Student','Étudiant','الطالب'), L('Average /20','Moyenne /20','المعدل'), L('Attendance','Présence','الحضور'), L('Absences','Absences','الغيابات')],
    rows.map(r => [r.student_number, r.name, num(r.average), pct(r.rate), r.absences]))];
} };
PAGES['exams-generator'] = { role: 'teacher', title: () => L('Exam builder','Créateur d’examens','إنشاء الامتحانات'), async render(me, draw) {
  const d = await T.load(me), [a, picker] = T.pick(d, draw);
  if (!a) return picker;
  const exams = await q(db.from('exams').select('*, exam_questions(*)').eq('assignment_id', a.id).order('created_at'));
  const printExam = (e, qs, answers) => {
    const sheet = h('div', { class: 'print-only' }, h('h1', {}, e.title), h('p', {}, `${a.modules.name} · ${e.duration_min} min`), h('p', { class: 'pre' }, e.instructions || ''),
      h('ol', {}, qs.map(x => h('li', {}, h('p', { class: 'pre' }, `${x.prompt}  (${x.points} pts)`),
        x.kind === 'mcq' && h('ul', {}, (x.options || '').split('\n').filter(Boolean).map(o => h('li', {}, '☐ ' + o))),
        x.kind === 'true_false' && h('p', {}, '☐ Vrai / صحيح    ☐ Faux / خطأ'),
        answers ? h('p', {}, '→ ' + (x.answer || '')) : x.kind === 'open' && h('div', { class: 'lines' })))));
    document.body.append(sheet); document.body.classList.add('printing'); print(); document.body.classList.remove('printing'); sheet.remove();
  };
  return [picker, card(L('New exam','Nouvel examen','امتحان جديد'), form([field('title', L('Title','Intitulé','العنوان'), { required: true }),
    field('duration_min', L('Duration (min)','Durée (min)','المدة (دقيقة)'), { type: 'number', value: 90, min: 5, max: 600 }), area('instructions', L('Instructions','Consignes','التعليمات'))], L('Create','Créer','إنشاء'), async v => {
      await q(db.from('exams').insert({ assignment_id: a.id, ...v })); await draw(); })),
    ...exams.map(e => {
      const qs = e.exam_questions.sort((x, y) => x.created_at.localeCompare(y.created_at));
      return card(`${e.title} · ${qs.reduce((s, x) => s + +x.points, 0)} pts`,
        table(['#', L('Question','Question','السؤال'), L('Points','Points','النقاط'), ''], qs.map((x, i) => [i + 1, x.prompt, x.points, del('exam_questions', x.id, draw)])),
        h('details', {}, h('summary', {}, L('Add question','Ajouter une question','إضافة سؤال')), form([
          select('kind', L('Type','Type','النوع'), [['open', L('Open','Ouverte','مقالي')], ['mcq', 'QCM'], ['true_false', L('True / false','Vrai / faux','صح / خطأ')]]),
          area('prompt', L('Question','Question','السؤال'), { required: true }), area('options', L('Choices, one per line (QCM)','Choix, un par ligne','الاختيارات، سطر لكل منها')),
          area('answer', L('Expected answer (answer key)','Réponse attendue','الإجابة النموذجية')), field('points', L('Points','Points','النقاط'), { type: 'number', value: 1, min: 0.25, step: 0.25 })], L('Add','Ajouter','إضافة'), async v => {
            await q(db.from('exam_questions').insert({ exam_id: e.id, ...v })); await draw(); })),
        h('div', { class: 'row' }, button(L('Print / PDF','Imprimer / PDF','طباعة / PDF'), () => printExam(e, qs, false)), button(L('Answer key','Corrigé','الإجابة النموذجية'), () => printExam(e, qs, true)),
          button(L('Shuffled version','Version mélangée','نسخة بترتيب عشوائي'), () => printExam(e, [...qs].sort(() => Math.random() - 0.5), false)), del('exams', e.id, draw)));
    })];
} };
