// Account creation and password reset. The service key stays on the server.
// Authorisation is decided by the database using the CALLER's own token.
const URL_ = Deno.env.get('SUPABASE_URL'), ANON = Deno.env.get('SUPABASE_ANON_KEY'), SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info', 'access-control-allow-methods': 'POST, OPTIONS' };
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });

async function call(path, token, key, method = 'GET', body) {
  const res = await fetch(URL_ + path, { method, headers: { apikey: key, authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.message || data?.msg || `request failed (${res.status})`);
  return data;
}
const admin = (path, method, body) => call('/auth/v1/admin' + path, SERVICE, SERVICE, method, body);
const password = () => 'Ac-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), b => 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 54]).join('');

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const token = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
    const me = await call('/auth/v1/user', token, ANON).catch(() => null);
    if (!me?.id) return reply(401, { error: 'sign in first' });
    const rpc = (fn, args) => call('/rest/v1/rpc/' + fn, token, ANON, 'POST', args);
    const v = await req.json();

    if (v.action === 'reset') {
      if (!(await rpc('admin_can_manage', { p_profile: v.profile_id }))) return reply(403, { error: 'not allowed' });
      const pw = password();
      await admin('/users/' + v.profile_id, 'PUT', { password: pw });
      return reply(200, { password: pw });
    }
    if (v.action !== 'create') return reply(400, { error: 'unknown action' });
    if (!(await rpc('admins_department', { _dept: v.department }))) return reply(403, { error: 'not allowed' });
    const email = String(v.email || '').trim().toLowerCase();
    const pw = password();
    let user;
    try {
      user = await admin('/users', 'POST', { email, password: pw, email_confirm: true });
    } catch (e) {
      // An account nobody registered (e.g. a self sign-up) must not be adopted: replace it.
      const list = await admin('/users?per_page=1000');
      const old = (list.users || []).find(u => u.email?.toLowerCase() === email);
      if (!old) throw e;
      const known = await call(`/rest/v1/profiles?select=id&id=eq.${old.id}`, SERVICE, SERVICE);
      if (known.length) return reply(409, { error: 'this email is already registered' });
      await admin('/users/' + old.id, 'DELETE');
      user = await admin('/users', 'POST', { email, password: pw, email_confirm: true });
    }
    try {
      await rpc('admin_provision_user', { p_email: email, p_first: v.first, p_last: v.last, p_role: v.role, p_department: v.department,
        p_student_number: v.number || null, p_specialty: v.specialty || null, p_group: v.group || null,
        p_year: v.year ? Number(v.year) : null, p_title: v.title || null });
    } catch (e) {
      await admin('/users/' + user.id, 'DELETE');
      throw e;
    }
    return reply(200, { password: pw });
  } catch (e) {
    return reply(400, { error: e.message });
  }
});
