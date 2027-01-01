const S = {
  async load() {
    const me = (await q(db.from('students').select('*, groups(name, semester_id), specialties(name, level, department_id)').eq('id', await q(db.rpc('my_student_id')))))[0];
    const [assignments, grades, attendance] = await Promise.all([
      q(db.from('module_assignments').select('id, group_id, modules(id, name, code, coefficient, credits, exam_weight, syllabus), teachers(profiles(first_name, last_name))').eq('group_id', me.group_id ?? '00000000-0000-0000-0000-000000000000')),
      q(db.from('grades').select('score, evaluations(title, kind, max_score, assignment_id)').eq('student_id', me.id)),
      q(db.from('attendance').select('status, session_id, sessions(scheduled_at, assignment_id)').eq('student_id', me.id))
    ]);
    const modules = assignments.map(a => ({ ...a.modules, assignment: a.id, teacher: fullName(a.teachers?.profiles),
      average: moduleAverage(grades.filter(g => g.evaluations.assignment_id === a.id).map(g => ({ ...g.evaluations, score: g.score })), a.modules.exam_weight),
      rate: attendanceRate(attendance.filter(x => x.sessions.assignment_id === a.id)) }));
    const done = modules.filter(m => m.average != null);
    const average = done.length ? done.reduce((s, m) => s + m.average * m.coefficient, 0) / done.reduce((s, m) => s + +m.coefficient, 0) : null;
    const credits = done.filter(m => m.average >= 10).reduce((s, m) => s + m.credits, 0);
    attendance.sort((a, b) => b.sessions.scheduled_at.localeCompare(a.sessions.scheduled_at));
    const name = id => modules.find(m => m.assignment === id)?.name ?? '—';
    return { me, modules, grades, attendance, average, credits, name };
  },
  heading: d => h('p', { class: 'muted' }, `${d.me.specialties.level} · ${d.me.specialties.name} · ${d.me.groups?.name ?? L('No group yet','Pas encore de groupe','لم يحدد الفوج')} · ${d.me.student_number}`),
  gradeRows: d => d.grades.map(g => [d.name(g.evaluations.assignment_id), g.evaluations.title, `${g.score} / ${g.evaluations.max_score}`]),
  resultCols: () => [L('Module','Module','المقياس'), L('Coefficient','Coefficient','المعامل'), L('Average /20','Moyenne /20','المعدل /20'), L('Attendance','Présence','الحضور')],
  results: d => d.modules.map(m => [m.name, m.coefficient, num(m.average), pct(m.rate)]),
  summary: d => stats([[L('Provisional average','Moyenne provisoire','المعدل المؤقت'), num(d.average)], [L('Attendance','Présence','الحضور'), pct(attendanceRate(d.attendance))],
    [L('Credits','Crédits','الأرصدة'), d.credits], [L('Modules','Modules','المقاييس'), d.modules.length]])
};
function position() {
  return new Promise(ok => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => ok(p.coords), () => ok(null), { timeout: 8000 }) : ok(null));
}
PAGES['student-dashboard'] = { role: 'student', title: () => L('My dashboard','Mon tableau de bord','لوحتي'), async render(me, draw) {
  const d = await S.load();
  const code = new URLSearchParams(location.search).get('code') || '';
  const checkin = card(L('Confirm attendance','Confirmer ma présence','تسجيل الحضور'), form([
    field('code', L('Code shown by the teacher','Code affiché par l’enseignant','الرمز الذي يعرضه الأستاذ'), { required: true, maxlength: 6, value: code, autocomplete: 'off' })],
    L('I am present','Je suis présent','أنا حاضر'), async v => {
      let { data, error } = await db.rpc('check_in', { p_code: v.code });
      if (error?.message.includes('location')) {
        const c = await position();
        ({ data, error } = await db.rpc('check_in', { p_code: v.code, p_lat: c?.latitude, p_lng: c?.longitude }));
      }
      if (error) return toast(error.message, true);
      toast(`✓ ${data}`); history.replaceState(null, '', location.pathname); await draw();
    }));
  return [S.heading(d), S.summary(d), checkin, await announcements(me, draw), await calendar()];
} };
PAGES['student-modules'] = { role: 'student', title: () => L('My modules','Mes modules','مقاييسي'), async render() {
  const d = await S.load();
  return [S.heading(d), ...d.modules.map(m => card(m.name, h('p', { class: 'muted' }, `${m.code} · ${m.teacher} · ${L('coef.','coef.','المعامل')} ${m.coefficient} · ${m.credits} ${L('credits','crédits','أرصدة')}`),
    h('p', { class: 'pre' }, m.syllabus || L('No syllabus published yet.','Programme non publié.','لم ينشر البرنامج بعد.')))), !d.modules.length && card(null, table([], []))];
} };
PAGES['student-grades'] = { role: 'student', title: () => L('My grades','Mes notes','نقاطي'), async render(me, draw) {
  const d = await S.load();
  const just = await q(db.from('justifications').select('session_id, status').eq('student_id', d.me.id));
  const byId = Object.fromEntries(just.map(j => [j.session_id, j.status]));
  const absent = d.attendance.filter(a => a.status === 'absent' && !byId[a.session_id]);
  return [S.summary(d),
    card(L('Results by module','Résultats par module','النتائج حسب المقياس'), table(S.resultCols(), S.results(d))),
    card(L('Marks','Notes','العلامات'), table([L('Module','Module','المقياس'), L('Evaluation','Évaluation','التقييم'), L('Score','Note','النقطة')], S.gradeRows(d))),
    card(L('Attendance record','Présences','سجل الحضور'), table([L('Module','Module','المقياس'), L('Session','Séance','الحصة'), L('Status','Statut','الحالة'), L('Justification','Justificatif','التبرير')],
      d.attendance.map(a => [d.name(a.sessions.assignment_id), when(a.sessions.scheduled_at), STATUS()[a.status], byId[a.session_id] ? STATUS()[byId[a.session_id]] : '—']))),
    absent.length ? card(L('Justify an absence','Justifier une absence','تبرير غياب'), form([
      select('session_id', L('Session','Séance','الحصة'), absent.map(a => [a.session_id, `${d.name(a.sessions.assignment_id)} · ${when(a.sessions.scheduled_at)}`])),
      area('reason', L('Reason','Motif','السبب'), { required: true, maxlength: 2000 }),
      field('file', L('Proof (image or PDF, max 500 KB)','Pièce (image ou PDF, 500 Ko max)','الوثيقة (صورة أو PDF، 500 كيلوبايت)'), { type: 'file', accept: 'image/png,image/jpeg,application/pdf' })
    ], L('Submit','Envoyer','إرسال'), async v => {
      let attachment = null;
      if (v.file?.size) {
        if (v.file.size > 500000) return toast(L('File too large','Fichier trop volumineux','الملف كبير جدًا'), true);
        attachment = await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(v.file); });
      }
      await q(db.from('justifications').insert({ student_id: d.me.id, session_id: v.session_id, reason: v.reason, attachment })); saved(); await draw();
    })) : null];
} };
async function timetable(filter) {
  let query = db.from('schedules').select('*, module_assignments!inner(group_id, teacher_id, modules(name), groups(name), teachers(profiles(first_name, last_name)))').order('weekday').order('starts');
  if (filter) query = query.eq('module_assignments.' + filter[0], filter[1]);
  const rows = await q(query);
  return reportCard(L('Weekly timetable','Emploi du temps hebdomadaire','الجدول الأسبوعي'), 'timetable',
    [L('Day','Jour','اليوم'), L('Time','Horaire','التوقيت'), L('Module','Module','المقياس'), L('Group','Groupe','الفوج'), L('Teacher','Enseignant','الأستاذ'), L('Room','Salle','القاعة')],
    rows.map(r => [DAYS()[r.weekday], `${r.starts.slice(0, 5)}–${r.ends.slice(0, 5)}`, r.module_assignments.modules.name, r.module_assignments.groups.name, fullName(r.module_assignments.teachers?.profiles), r.room || '—']));
}
PAGES['student-schedule'] = { role: 'student', title: () => L('My schedule','Mon emploi du temps','جدولي'), async render() {
  const d = await S.load();
  return [await timetable(['group_id', d.me.group_id ?? '00000000-0000-0000-0000-000000000000']), await calendar()];
} };
PAGES['student-reports'] = { role: 'student', title: () => L('My documents','Mes documents','وثائقي'), async render(me) {
  const d = await S.load();
  return [h('p', { class: 'muted' }, L('Provisional, not an official transcript.','Provisoire, non officiel.','وثيقة مؤقتة وليست كشف نقاط رسميًا.')),
    h('p', {}, h('strong', {}, fullName(me.profile))), S.heading(d), S.summary(d),
    reportCard(L('Provisional transcript','Relevé provisoire','كشف نقاط مؤقت'), 'transcript', S.resultCols(), S.results(d)),
    reportCard(L('Attendance report','Rapport de présence','تقرير الحضور'), 'attendance', [L('Module','Module','المقياس'), L('Session','Séance','الحصة'), L('Status','Statut','الحالة')],
      d.attendance.map(a => [d.name(a.sessions.assignment_id), when(a.sessions.scheduled_at), STATUS()[a.status]]))];
} };
