import subprocess, datetime
from playwright.sync_api import sync_playwright
BASE='http://localhost:3000/'
def sql(s): return subprocess.run(['psql','-h','/tmp/e2epg','-p','5498','-U','postgres','-d','t','-tAqc',s],capture_output=True,text=True,check=True).stdout.strip()
with sync_playwright() as p:
    br=p.chromium.launch(); errors=[]
    def new():
        c=br.new_context(viewport={'width':390,'height':844}); pg=c.new_page(); pg.set_default_timeout(12000)
        pg.route('https://**',lambda r:r.abort())
        pg.route('https://cdn.jsdelivr.net/**',lambda r:r.fulfill(path='node_modules/@supabase/supabase-js/dist/umd/supabase.js',content_type='text/javascript'))
        pg.route('**/app/config.js',lambda r:r.fulfill(body="window.ACADTRACK_CONFIG={url:'http://localhost:3000',anonKey:'testkey'}",content_type='text/javascript'))
        pg.on('pageerror',lambda e:errors.append(pg.url+' '+str(e))); pg.on('dialog',lambda d:d.accept())
        pg.goto(BASE+'login.html'); pg.evaluate("localStorage.setItem('acadtrack-lang','en')"); return pg
    def login(email,pw):
        pg=new(); pg.reload(); pg.fill('[name=email]',email); pg.fill('[name=password]',pw); pg.click('main form button'); pg.wait_for_url('**dashboard.html'); return pg
    def go(pg,name):
        pg.goto(BASE+name+'.html'); pg.locator('main h1').wait_for(); pg.wait_for_load_state('networkidle')
    def sec(pg,title): return pg.locator('section.card',has=pg.locator('h2',has_text=title)).first
    def done(pg,action):
        pg.evaluate("document.querySelectorAll('.toast').forEach(e=>e.remove())"); action(); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(350)
        bad=pg.locator('.toast.bad')
        assert not bad.count(), pg.url+': '+bad.first.inner_text()
    def submit(pg,title,values):
        s=sec(pg,title)
        if s.locator('details:not([open])').count(): s.locator('summary').first.click()
        f=s.locator('form').first
        for k,v in values.items():
            e=f.locator(f'[name={k}]')
            if e.evaluate('e=>e.tagName')=='SELECT': e.select_option(v) if isinstance(v,str) else e.select_option(index=v)
            else: e.fill(str(v))
        done(pg,lambda:f.locator('button[type=submit]').click())
    a=login('head@test.dz','password123')
    go(a,'dept-admin-departments')
    submit(a,'Modules',{'name':'Clinical Psychology','code':'CP1'})
    go(a,'dept-admin-users')
    def create(title,vals):
        submit(a,title,vals); t=sec(a,'Temporary passwords'); t.wait_for(); return t.locator('td').nth(1).inner_text()
    tpw=create('Add a teacher',{'email':'t@test.dz','first':'Tina','last':'Teach','title':'MCA'})
    go(a,'dept-admin-users'); s1=create('Add a student',{'email':'s1@test.dz','first':'Sara','last':'One','number':'M1','year':2024})
    go(a,'dept-admin-users'); s2=create('Add a student',{'email':'s2@test.dz','first':'Samir','last':'<img src=x onerror=alert(1)>','number':'M2'})
    go(a,'dept-admin-users')
    done(a,lambda:a.locator('select[aria-label="group s1@test.dz"]').select_option(index=1)); done(a,lambda:a.locator('select[aria-label="group s2@test.dz"]').select_option(index=1))
    go(a,'dept-admin-departments'); submit(a,'Teaching assignments',{})
    submit(a,'Timetable',{'weekday':'1','starts':'09:00','ends':'10:30','room':'A1'})
    submit(a,'Academic calendar',{'title':'Exams week','starts_on':'2027-01-10'})
    go(a,'dept-admin-dashboard'); submit(a,'Announcements',{'title':'Welcome','body':'Hello all'})
    assert sql('select count(*) from schedules')=='1' and sql('select count(*) from announcements')=='1'
    t=login('t@test.dz',tpw)
    go(t,'teacher-dashboard'); submit(t,'Clinical Psychology · G1',{'syllabus':'Chapter 1'}); submit(t,'Announcements',{'title':'Bring notes','body':'Monday'})
    go(t,'teacher-sessions'); now=datetime.datetime.now().strftime('%Y-%m-%dT%H:%M'); submit(t,'New session',{'scheduled_at':now,'room':'A1'})
    submit(t,'QR / code check-in',{}); code=t.locator('.code').inner_text()
    s=login('s1@test.dz',s1)
    go(s,'student-dashboard'); submit(s,'Confirm attendance',{'code':code})
    assert sql('select status from attendance')=='present'
    done(t,lambda:t.get_by_role('button',name='Refresh list').click())
    t.locator('select[aria-label^="Samir"]').select_option('absent'); done(t,lambda:sec(t,'Attendance sheet').locator('button[type=submit]').click())
    go(t,'teacher-grades'); submit(t,'New evaluation',{'title':'Exam 1','kind':'exam'})
    t.locator('input[aria-label^="Exam 1 Sara"]').fill('15'); done(t,lambda:sec(t,'Exam 1').locator('button[type=submit]').click())
    go(s,'student-grades'); assert 'Exam 1' not in s.inner_text('main')
    done(t,lambda:t.locator('input[aria-label="publish Exam 1"]').check())
    go(s,'student-grades'); assert '15 / 20' in s.inner_text('main') and '15.00' in s.inner_text('main')
    x=login('s2@test.dz',s2); go(x,'student-grades'); submit(x,'Justify an absence',{'reason':'Medical'}); assert '15 / 20' not in x.inner_text('main')
    go(t,'teacher-dashboard'); done(t,lambda:sec(t,'justifications').get_by_role('button',name='✓').click())
    assert sql("select count(*) from attendance where status='excused'")=='1'
    go(t,'exams-generator'); submit(t,'New exam',{'title':'Final'}); submit(t,'Final',{'prompt':'Define anxiety'}); assert 'Define anxiety' in t.inner_text('main')
    go(s,'student-messages'); submit(s,'New message',{'body':'Question for you'})
    go(x,'student-messages'); assert 'Question for you' not in x.inner_text('main')
    go(s,'student-profile'); done(s,lambda:(s.locator('[name=phone]').fill('0555'),s.get_by_role('button',name='Save').click()))
    submit(s,'Change password',{'a':'newpass123','b':'newpass123'}); login('s1@test.dz','newpass123')
    v=new(); 
    for page,title in [('contact','Contact'),('signup','Request'),('subscribe','Subscribe')]:
        go(v,page); v.fill('[name=name]','Visitor'); v.fill('[name=email]',page+'@x.dz'); v.fill('[name=message]','Hi'); done(v,lambda:v.click('main form button'))
    v.goto(BASE+'help-center.html'); v.fill('#ticketName','Help Me'); v.fill('#ticketEmail','h@x.dz'); v.fill('#ticketSubject','Subj'); v.fill('#ticketMessage','Msg')
    v.evaluate("window.handleSupportTicketSubmit()"); v.wait_for_timeout(800)
    assert sql('select count(*) from requests')=='4', sql('select kind from requests')
    go(a,'admin-contact'); assert 'Visitor' in a.inner_text('main'); done(a,lambda:a.get_by_role('button',name='Mark handled').first.click())
    # every page renders for its role without errors
    counts=0
    import glob,os
    for who,pg,pre in [('admin',a,['dept-admin-','admin-contact']),('teacher',t,['teacher-','exams-']),('student',s,['student-'])]:
        for f in sorted(glob.glob('/home/claude/acadtrack-app/*.html')):
            n=os.path.basename(f)[:-5]
            if n.startswith(tuple(pre)):
                go(pg,n); assert 'Something went wrong' not in pg.inner_text('main') and not pg.locator('.toast.bad').count(), n; counts+=1
                assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth+1'), 'overflow '+n
    print('role pages ok',counts)
    for n in ['index','home','about','features','tutorials','help-center','platform-presentation','404']:
        before=len(errors); v.goto(BASE+n+'.html'); v.wait_for_timeout(500)
        for h in v.eval_on_selector_all('a[href$=".html"]','e=>e.map(a=>a.getAttribute("href"))'):
            assert os.path.exists('/home/claude/acadtrack-app/'+h.split('?')[0].split('#')[0]), n+' -> '+h
        print(n,'errors:',errors[before:][:2])
    # suspended account loses access at once
    go(a,'dept-admin-users'); done(a,lambda:a.locator('tr',has_text='s1@test.dz').get_by_role('button',name='Active').click())
    s.goto(BASE+'student-grades.html'); s.wait_for_url('**login.html')
    s.goto(BASE+'dept-admin-users.html'); s.wait_for_url('**login.html')
    t.goto(BASE+'dept-admin-users.html'); t.wait_for_url('**teacher-dashboard.html')
    for pg,n in [(a,'dept-admin-dashboard'),(t,'teacher-sessions')]: go(pg,n); pg.screenshot(path=n+'.png')
    assert not [e for e in errors if not any(k in e for k in ['index','home','about','features','tutorials','help-center','platform','404'])], errors
    print('FULL E2E PASSED')
