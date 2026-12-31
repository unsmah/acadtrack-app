(async () => {
  const me = await requireRole(['dept_admin', 'platform_admin'], 'users');
  const main = document.getElementById('main');

  async function render() {
    let departments = await q(db.from('departments').select('id, name').order('name'));
    if (me.mine.role === 'dept_admin') departments = departments.filter(d => me.roles.some(r => r.department_id === d.id));
    const dept = departments[0].id; // pilot: one department per head
    const [specialties, semesters, allGroups, allModules, allStudents, teachers, allAssign] = await Promise.all([
      q(db.from('specialties').select('*').eq('department_id', dept).order('name')),
      q(db.from('semesters').select('id, index, academic_years(label)').order('starts_on')),
      q(db.from('groups').select('*').order('name')),
      q(db.from('modules').select('*').order('name')),
      q(db.from('students').select('id, student_number, specialty_id, group_id, profile_id, profiles(first_name, last_name, email, status)').order('student_number')),
      q(db.from('teachers').select('id, title, profile_id, profiles(first_name, last_name, email, status)').eq('department_id', dept)),
      q(db.from('module_assignments').select('id, specialty_id, module_id, group_id, teacher_id'))
    ]);
    const mine = new Set(specialties.map(s => s.id));
    const [groups, modules, students, assign] = [allGroups, allModules, allStudents, allAssign].map(list => list.filter(x => mine.has(x.specialty_id)));
    const specName = Object.fromEntries(specialties.map(s => [s.id, `${s.level} ${s.name}`]));
    const semName = Object.fromEntries(semesters.map(s => [s.id, `${s.academic_years.label} · S${s.index}`]));
    const groupName = g => g ? `${specName[g.specialty_id]} · ${g.name} (${semName[g.semester_id]})` : '—';
    const specOpts = specialties.map(s => [s.id, specName[s.id]]);
    const semOpts = semesters.map(s => [s.id, semName[s.id]]);
    const done = async () => { toast(t('saved')); await render(); };

    const statusToggle = p => h('button', { onclick: async () => {
      await q(db.rpc('admin_set_status', { p_profile: p.id, p_status: p.status === 'active' ? 'suspended' : 'active' })); await done();
    } }, t(p.status === 'active' ? 'active' : 'suspended'));

    const groupSelect = s => h('select', { 'aria-label': t('group'), onchange: async e => {
      await q(db.from('students').update({ group_id: e.target.value || null }).eq('id', s.id)); await done();
    } }, [h('option', { value: '' }, '—'), ...groups.filter(g => g.specialty_id === s.specialty_id)
      .map(g => h('option', { value: g.id, selected: g.id === s.group_id }, `${g.name} (${semName[g.semester_id]})`))]);

    const addUser = form([
      select('role', t('role'), [['student', t('student')], ['teacher', t('teacher')]]),
      field('email', t('email'), { type: 'email', required: true }),
      field('first', t('first'), { required: true }), field('last', t('last'), { required: true }),
      field('number', `${t('number')} (${t('student')})`), select('specialty', `${t('specialty')} (${t('student')})`, specOpts),
      field('year', `${t('year')} (${t('student')})`, { type: 'number', min: 1970, max: 2100 }),
      field('title', `${t('title')} (${t('teacher')})`)
    ], t('add'), async v => {
      const s = v.role === 'student';
      await q(db.rpc('admin_provision_user', { p_email: v.email, p_first: v.first, p_last: v.last, p_role: v.role, p_department: dept,
        p_student_number: s ? v.number : null, p_specialty: s ? v.specialty : null, p_group: null,
        p_year: s && v.year ? Number(v.year) : null, p_title: s ? null : v.title || null }));
      await done();
    });

    const people = [
      ...students.map(s => [fullName(s.profiles), s.profiles.email, t('student'), groupSelect(s), statusToggle({ id: s.profile_id, status: s.profiles.status })]),
      ...teachers.map(x => [fullName(x.profiles), x.profiles.email, t('teacher'), x.title ?? '—', statusToggle({ id: x.profile_id, status: x.profiles.status })])
    ];

    const newGroup = form([select('specialty_id', t('specialty'), specOpts), select('semester_id', t('semester'), semOpts),
      field('name', t('name'), { required: true })], t('add'), async v => {
      const s = specialties.find(x => x.id === v.specialty_id);
      await q(db.from('groups').insert({ ...v, university_id: s.university_id })); await done();
    });
    const newModule = form([select('specialty_id', t('specialty'), specOpts), select('semester_id', t('semester'), semOpts),
      field('name', t('name'), { required: true }), field('code', t('code'), { required: true }),
      field('coefficient', t('coef'), { type: 'number', min: 0.5, step: 0.5, value: 1, required: true }),
      field('credits', t('credits'), { type: 'number', min: 0, value: 0, required: true })], t('add'), async v => {
      const s = specialties.find(x => x.id === v.specialty_id);
      await q(db.from('modules').insert({ ...v, university_id: s.university_id })); await done();
    });
    const newAssign = form([
      select('module_id', t('module'), modules.map(m => [m.id, `${m.name} · ${specName[m.specialty_id]} (${semName[m.semester_id]})`]), { required: true }),
      select('group_id', t('group'), groups.map(g => [g.id, groupName(g)]), { required: true }),
      select('teacher_id', t('teacher'), teachers.map(x => [x.id, fullName(x.profiles)]), { required: true })
    ], t('assign'), async v => {
      const m = modules.find(x => x.id === v.module_id), g = groups.find(x => x.id === v.group_id);
      if (m.specialty_id !== g.specialty_id || m.semester_id !== g.semester_id) { toast(`${t('module')} ≠ ${t('group')}`, true); return; }
      await q(db.from('module_assignments').insert({ ...v, specialty_id: m.specialty_id, university_id: m.university_id })); await done();
    });

    main.replaceChildren(
      card(t('users'), table([t('name'), t('email'), t('role'), `${t('group')} / ${t('title')}`, t('status')], people)),
      card(t('adduser'), h('p', { class: 'muted' }, t('adduserhint')), addUser),
      card(t('newgroup'), newGroup), card(t('newmodule'), newModule),
      card(t('assignments'), table([t('module'), t('group'), t('teacher')], assign.map(a => [
        modules.find(m => m.id === a.module_id)?.name, groups.find(g => g.id === a.group_id)?.name,
        fullName(teachers.find(x => x.id === a.teacher_id)?.profiles)])), newAssign)
    );
  }
  await render();
})();
