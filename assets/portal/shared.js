/* Pages that exist for several roles: messages, profile, settings, announcements, calendar, sign-in, public forms. */
async function announcements(me, draw, post) {
  const rows = await q(db.from('announcements').select('*').order('created_at', { ascending: false }).limit(20));
  return card(L('Announcements','Annonces','الإعلانات'),
    post, rows.map(a => h('article', { class: 'item' }, h('strong', {}, a.title), h('p', {}, a.body), h('small', { class: 'muted' }, when(a.created_at)),
      (a.author_id === me.id || me.role === 'admin') && del('announcements', a.id, draw))),
    !rows.length && h('p', { class: 'muted' }, L('No announcements','Aucune annonce','لا توجد إعلانات')));
}
const announceFields = () => [field('title', L('Title','Titre','العنوان'), { required: true, maxlength: 200 }), area('body', L('Message','Message','النص'), { required: true, maxlength: 4000 })];
async function calendar() {
  const rows = await q(db.from('events').select('*').order('starts_on'));
  return card(L('Academic calendar','Calendrier universitaire','الرزنامة الجامعية'), table([L('Date','Date','التاريخ'), L('Event','Événement','الحدث')],
    rows.map(e => [e.ends_on && e.ends_on !== e.starts_on ? `${e.starts_on} → ${e.ends_on}` : e.starts_on, e.title])));
}

async function messagesPage(me, draw) {
  const [contacts, msgs] = await Promise.all([q(db.rpc('contacts')), q(db.from('messages').select('*').order('created_at', { ascending: false }).limit(500))]);
  const name = Object.fromEntries(contacts.map(c => [c.id, fullName(c)]));
  const roleName = { student: L('Student','Étudiant','طالب'), teacher: L('Teacher','Enseignant','أستاذ'), dept_admin: L('Head of department','Chef de département','رئيس القسم'), platform_admin: 'Admin' };
  const unread = msgs.filter(m => m.recipient_id === me.id && !m.read_at).map(m => m.id);
  if (unread.length) await q(db.from('messages').update({ read_at: new Date().toISOString() }).in('id', unread));
  return [
    card(L('New message','Nouveau message','رسالة جديدة'), contacts.length ? form([
      select('recipient_id', L('To','À','إلى'), contacts.map(c => [c.id, `${fullName(c)} · ${roleName[c.role]}`])),
      area('body', L('Message','Message','النص'), { required: true, maxlength: 4000 })], L('Send','Envoyer','إرسال'), async v => {
        await q(db.from('messages').insert(v)); await draw(); }) : table([], [])),
    card(L('Conversation history','Historique','السجل'), msgs.map(m => {
      const out = m.sender_id === me.id;
      return h('article', { class: 'item' + (unread.includes(m.id) ? ' new' : '') },
        h('strong', {}, `${out ? L('To','À','إلى') : L('From','De','من')} ${name[out ? m.recipient_id : m.sender_id] || '—'}`),
        h('p', {}, m.body), h('small', { class: 'muted' }, when(m.created_at)), out && del('messages', m.id, draw));
    }), !msgs.length && table([], []))
  ];
}

function resizeImage(file, size) {
  return new Promise((ok, bad) => {
    const img = new Image();
    img.onload = () => { const s = Math.min(img.width, img.height), c = h('canvas', { width: size, height: size });
      c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size); ok(c.toDataURL('image/jpeg', 0.85)); };
    img.onerror = () => bad(new Error('invalid image'));
    img.src = URL.createObjectURL(file);
  });
}
const passwordCard = () => card(L('Change password','Changer le mot de passe','تغيير كلمة المرور'), form([
  field('a', L('New password (8+ characters)','Nouveau mot de passe (8+)','كلمة مرور جديدة (8+)'), { type: 'password', minlength: 8, required: true, autocomplete: 'new-password' }),
  field('b', L('Repeat it','Répétez','أعدها'), { type: 'password', required: true, autocomplete: 'new-password' })], L('Change','Changer','تغيير'), async (v, f) => {
    if (v.a !== v.b) return toast(L('Passwords differ','Mots de passe différents','كلمتا المرور غير متطابقتين'), true);
    await q(db.auth.updateUser({ password: v.a })); f.reset(); saved();
  }));
async function profilePage(me, draw) {
  const p = me.profile;
  return [card(null,
    p.avatar?.startsWith('data:image/') && h('img', { src: p.avatar, class: 'avatar', alt: '' }),
    h('h2', {}, fullName(p)), h('p', { class: 'muted' }, me.email),
    form([field('phone', L('Phone','Téléphone','الهاتف'), { value: p.phone || '', type: 'tel' }), field('photo', L('Photo','Photo','الصورة'), { type: 'file', accept: 'image/*' })],
      L('Save','Enregistrer','حفظ'), async v => {
        const patch = { phone: v.phone || null };
        if (v.photo?.size) patch.avatar = await resizeImage(v.photo, 160);
        await q(db.from('profiles').update(patch).eq('id', me.id)); Object.assign(p, patch); saved(); await draw();
      })), passwordCard()];
}
async function settingsPage(me) {
  return [card(L('My data','Mes données','بياناتي'),
    h('p', { class: 'muted' }, L('Download what the platform holds that your account can read.','Téléchargez les données lisibles par votre compte.','حمّل البيانات التي يستطيع حسابك قراءتها.')),
    button(L('Download (JSON)','Télécharger (JSON)','تنزيل (JSON)'), async () => {
      const names = ['profiles','students','teachers','modules','module_assignments','groups','sessions','attendance','evaluations','grades','schedules','messages','announcements','justifications','events'];
      const out = {};
      for (const n of names) out[n] = await q(db.from(n).select('*'));
      downloadFile('acadtrack-data.json', JSON.stringify(out, null, 2), 'application/json');
    })), passwordCard()];
}
for (const [page, role] of [['student-messages','student'],['teacher-messages','teacher'],['dept-admin-messages','admin']])
  PAGES[page] = { role, title: () => L('Messages','Messages','الرسائل'), render: messagesPage };
for (const [page, role] of [['student-profile','student'],['teacher-profile','teacher'],['dept-admin-profile','admin']])
  PAGES[page] = { role, title: () => L('My profile','Mon profil','ملفي الشخصي'), render: profilePage };
for (const [page, role] of [['student-settings','student'],['dept-admin-settings','admin']])
  PAGES[page] = { role, title: () => L('Settings','Paramètres','الإعدادات'), render: settingsPage };

PAGES.login = { title: () => L('Sign in','Se connecter','تسجيل الدخول'), async render() {
  async function go() {
    const me = await whoami();
    if (!me) return;
    if (me.role) location.replace(HOME[me.role] + '.html');
    else { await db.auth.signOut(); toast(L('This account has no active role. Contact your department.','Aucun rôle actif. Contactez le département.','لا يوجد دور نشط لهذا الحساب. اتصل بالقسم.'), true); }
  }
  await go();
  return card(null, form([
    field('email', L('Email','E-mail','البريد الإلكتروني'), { type: 'email', required: true, autocomplete: 'username' }),
    field('password', L('Password','Mot de passe','كلمة المرور'), { type: 'password', required: true, autocomplete: 'current-password' })
  ], L('Sign in','Se connecter','دخول'), async v => { await q(db.auth.signInWithPassword(v)); await go(); }),
  h('p', {}, L('Forgot your password? Ask your head of department to reset it. ','Mot de passe oublié ? Demandez au chef de département. ','نسيت كلمة المرور؟ اطلب من رئيس القسم إعادة تعيينها. '),
    h('a', { href: 'signup.html', class: 'link' }, L('Request access','Demander un accès','طلب حساب'))));
} };

function requestPage(kind, title, intro) {
  return { title, async render() {
    return card(null, h('p', {}, intro()), form([
      field('name', L('Full name','Nom complet','الاسم الكامل'), { required: true, minlength: 2, maxlength: 120 }),
      field('email', L('Email','E-mail','البريد الإلكتروني'), { type: 'email', required: true }),
      field('organisation', L('University / department','Université / département','الجامعة / القسم'), { maxlength: 200 }),
      area('message', L('Message','Message','الرسالة'), { required: kind === 'contact', maxlength: 4000 })
    ], L('Send','Envoyer','إرسال'), async (v, f) => {
      await q(db.rpc('submit_request', { p_kind: kind, p_name: v.name, p_email: v.email, p_organisation: v.organisation, p_message: v.message }));
      f.reset(); toast(L('Received. We will contact you.','Reçu. Nous vous contacterons.','وصل طلبك. سنتواصل معك.'));
    }));
  } };
}
PAGES.contact = requestPage('contact', () => L('Contact us','Contactez-nous','اتصل بنا'), () => L('Send us your question.','Envoyez-nous votre question.','أرسل لنا سؤالك.'));
PAGES.signup = requestPage('access', () => L('Request access','Demander un accès','طلب حساب'), () => L('Accounts are created by your department. Send a request here.','Les comptes sont créés par votre département. Envoyez une demande.','ينشئ القسم الحسابات. أرسل طلبك هنا.'));
PAGES.subscribe = requestPage('subscription', () => L('Subscribe your institution','Abonner votre établissement','اشتراك المؤسسة'), () => L('No online payment. Send your needs and we will prepare a quote or invoice.','Pas de paiement en ligne. Nous préparerons un devis.','لا يوجد دفع إلكتروني. أرسل احتياجاتكم وسنعد عرض سعر.'));
