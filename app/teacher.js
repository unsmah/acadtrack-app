(async () => {
  const me = await requireRole(['teacher'], 'teacher');
  const main = document.getElementById('main');
  const teacher = (await q(db.from('teachers').select('id').eq('profile_id', me.id)))[0];
  const assignments = await q(db.from('module_assignments').select('id, group_id, modules(name), groups(name)').eq('teacher_id', teacher.id));
  if (!assignments.length) { main.append(card(t('modules'), h('p', { class: 'muted' }, t('empty')))); return; }
  const body = h('div', { style: 'display:grid;gap:1rem' });
  const picker = select('assignment', `${t('module')} · ${t('group')}`, assignments.map(a => [a.id, `${a.modules.name} · ${a.groups.name}`]), { onchange: () => show() });
  main.append(card(t('modules'), picker), body);
  let current = 0;

  async function show() {
    const run = ++current;
    const a = assignments.find(x => x.id === picker.querySelector('select').value);
    const [students, sessions, evals] = await Promise.all([
      q(db.from('students').select('id, student_number, profiles(first_name, last_name)').eq('group_id', a.group_id).order('student_number')),
      q(db.from('sessions').select('*').eq('assignment_id', a.id).order('scheduled_at', { ascending: false })),
      q(db.from('evaluations').select('*').eq('assignment_id', a.id).order('created_at'))
    ]);
    if (run !== current) return;
    body.replaceChildren(attendanceCard(a, students, sessions), gradesCard(a, students, evals));
  }

  function attendanceCard(a, students, sessions) {
    const area = h('div');
    const add = form([field('scheduled_at', t('newsession'), { type: 'datetime-local', required: true }), field('room', t('room'))], t('add'), async v => {
      await q(db.from('sessions').insert({ assignment_id: a.id, scheduled_at: new Date(v.scheduled_at).toISOString(), room: v.room || null }));
      await show();
    });
    if (!sessions.length) return card(t('attendance'), add);
    const pick = select('s', t('session'), sessions.map(s => [s.id, new Date(s.scheduled_at).toLocaleString(lang)]), { onchange: () => load() });
    async function load() {
      const sid = pick.querySelector('select').value;
      const marks = Object.fromEntries((await q(db.from('attendance').select('*').eq('session_id', sid))).map(m => [m.student_id, m.status]));
      if (sid !== pick.querySelector('select').value) return;
      // unmarked students stay blank: nothing is recorded by default
      area.replaceChildren(form(table([t('student'), t('status')], students.map(s => {
        const sel = h('select', { name: s.id, 'aria-label': fullName(s.profiles) },
          ['', 'present', 'absent', 'late', 'excused'].map(v => h('option', { value: v, selected: v === (marks[s.id] || '') }, v ? t(v) : '—')));
        return [fullName(s.profiles), sel];
      })), t('save'), async v => {
        const rows = Object.entries(v).filter(([, st]) => st).map(([student_id, status]) => ({ session_id: sid, student_id, status }));
        if (rows.length) await q(db.from('attendance').upsert(rows));
        toast(t('saved'));
      }));
    }
    load();
    return card(t('attendance'), add, pick, area);
  }

  function gradesCard(a, students, evals) {
    const area = h('div');
    const add = form([field('title', t('title'), { required: true }),
      select('kind', t('evaluation'), [['td','TD'],['tp','TP'],['test','Interro'],['exam','Examen'],['resit','Rattrapage']]),
      field('max_score', t('max'), { type: 'number', value: 20, min: 1, max: 100, required: true })], t('add'), async v => {
      await q(db.from('evaluations').insert({ assignment_id: a.id, ...v })); await show();
    });
    if (!evals.length) return card(t('neweval'), add);
    const pick = select('e', t('evaluation'), evals.map(e => [e.id, e.title]), { onchange: () => load() });
    async function load() {
      const ev = evals.find(e => e.id === pick.querySelector('select').value);
      const scores = Object.fromEntries((await q(db.from('grades').select('*').eq('evaluation_id', ev.id))).map(g => [g.student_id, g.score]));
      if (ev.id !== pick.querySelector('select').value) return;
      const visible = h('input', { type: 'checkbox', checked: ev.published, onchange: async e => {
        await q(db.from('evaluations').update({ published: e.target.checked }).eq('id', ev.id));
        ev.published = e.target.checked; toast(t('saved'));
      } });
      area.replaceChildren(h('label', { style: 'display:flex;gap:.5rem' }, visible, t('publish')),
        form(table([t('student'), `${t('score')} / ${ev.max_score}`], students.map(s => [fullName(s.profiles),
          h('input', { name: s.id, type: 'number', min: 0, max: ev.max_score, step: '0.25', value: scores[s.id] ?? '', 'aria-label': fullName(s.profiles) })
        ])), t('save'), async v => {
          const rows = Object.entries(v).filter(([, x]) => x !== '').map(([student_id, score]) => ({ evaluation_id: ev.id, student_id, score: Number(score) }));
          const cleared = Object.keys(v).filter(id => v[id] === '' && id in scores);
          if (rows.length) await q(db.from('grades').upsert(rows));
          if (cleared.length) await q(db.from('grades').delete().eq('evaluation_id', ev.id).in('student_id', cleared));
          toast(t('saved')); await load();
        }));
    }
    load();
    return card(t('grades'), add, pick, area);
  }
  await show();
})();
