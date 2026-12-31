(async () => {
  header(t('signin'));
  const main = document.getElementById('main');
  async function route() {
    const me = await whoami();
    if (!me) return false;
    const role = ['platform_admin','dept_admin','teacher','student'].find(r => me.roles.some(x => x.role === r));
    if (role) location.href = HOME[role];
    else { await db.auth.signOut(); toast(t('norole'), true); }
    return true;
  }
  main.append(card(t('signin'), form([
    field('email', t('email'), { type: 'email', required: true, autocomplete: 'username' }),
    field('password', t('password'), { type: 'password', required: true, autocomplete: 'current-password' })
  ], t('signin'), async v => { await q(db.auth.signInWithPassword(v)); await route(); })));
  await route();
})();
