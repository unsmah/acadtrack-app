(async () => {
  await requireRole(['student'], 'student');
  const main = document.getElementById('main');
  const me = (await q(db.from('students').select('id, group_id, student_number, groups(name), specialties(name, level)')))[0];
  const [assignments, grades, attendance] = await Promise.all([
    q(db.from('module_assignments').select('id, modules(name, coefficient), teachers(title, profiles(first_name, last_name))')),
    q(db.from('grades').select('score, evaluations(title, max_score, module_assignments(modules(name)))')),
    q(db.from('attendance').select('status, sessions(scheduled_at, module_assignments(modules(name)))'))
  ]);
  attendance.sort((a, b) => b.sessions.scheduled_at.localeCompare(a.sessions.scheduled_at));
  const attended = attendance.filter(a => a.status === 'present' || a.status === 'late').length;
  const counted = attendance.filter(a => a.status !== 'excused').length;
  main.append(
    card(`${me.specialties.level} · ${me.specialties.name} · ${me.groups?.name ?? '—'}`, h('p', { class: 'muted' }, me.student_number)),
    card(t('modules'), table([t('module'), t('coef'), t('teacher')],
      assignments.map(a => [a.modules.name, a.modules.coefficient, fullName(a.teachers?.profiles)]))),
    card(t('grades'), table([t('module'), t('evaluation'), t('score')],
      grades.map(g => [g.evaluations.module_assignments.modules.name, g.evaluations.title, `${g.score} / ${g.evaluations.max_score}`]))),
    card(`${t('attendance')}${counted ? ` · ${Math.round(100 * attended / counted)}%` : ''}`, table([t('module'), t('session'), t('status')],
      attendance.map(a => [a.sessions.module_assignments.modules.name, new Date(a.sessions.scheduled_at).toLocaleString(lang), t(a.status)])))
  );
})();
