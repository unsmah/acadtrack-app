/* Public (marketing) pages: remove the old demo sessions and send forms to the database. */
(() => {
  try { ['acadtrack_currentUser', 'acadtrack_demoMode'].forEach(k => localStorage.removeItem(k)); } catch {}
  const toLogin = () => { location.href = 'login.html'; };
  window.selectSaaSRole = toLogin;
  window.triggerWorkspaceDemoSelection = toLogin;
  window.openDemoSelectionModal = toLogin;
  window.logoutUser = toLogin;
  const val = id => document.getElementById(id)?.value.trim() || '';
  async function send(kind, name, email, organisation, message, form) {
    const db = supabase.createClient(ACADTRACK_CONFIG.url, ACADTRACK_CONFIG.anonKey);
    const { error } = await db.rpc('submit_request', { p_kind: kind, p_name: name, p_email: email, p_organisation: organisation, p_message: message });
    if (error) return alert(error.message);
    form?.reset();
    alert({ ar: 'وصل طلبك.', fr: 'Demande reçue.' }[document.documentElement.lang] || 'Your request was received.');
  }
  window.handleSupportTicketSubmit = () => send('support', val('ticketName'), val('ticketEmail'), '', `${val('ticketSubject')}\n${val('ticketMessage')}`, document.getElementById('supportTicketForm'));
  window.submitWaitlistSubscriber = () => {
    const form = document.getElementById('waitlist-fields-form');
    const values = [...form.querySelectorAll('input, select, textarea')].map(e => e.value.trim()).filter(Boolean);
    const email = form.querySelector('input[type=email]')?.value.trim() || '';
    send('waitlist', form.querySelector('input:not([type=email])')?.value.trim() || email.split('@')[0], email, '', values.join(' · '), form);
  };
})();
