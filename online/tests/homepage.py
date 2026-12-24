"""Run after cargo build from online with Playwright and Chromium."""
from playwright.sync_api import sync_playwright, expect
from pathlib import Path
import os, tempfile, subprocess, socket, urllib.request
exe=Path('target/debug/afterhours-online'+('.exe' if os.name=='nt' else '')).resolve()
with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROME'),args=['--no-sandbox'])
    for hosted in [False,True]:
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            port=sock.getsockname()[1]
        env=dict(os.environ,PORT=str(port))
        for key in ('PUBLIC_ORIGIN','SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY'):
            env.pop(key,None)
        if hosted:
            env.update(PUBLIC_ORIGIN='https://example.org',SUPABASE_URL='https://example.supabase.co',
                       SUPABASE_PUBLISHABLE_KEY='sb_publishable_fixture')
        proc=subprocess.Popen([exe],cwd=tmp,env=env,stdout=subprocess.PIPE,text=True)
        try:
            assert proc.stdout.readline()
            url=f'http://127.0.0.1:{port}'
            origin=env.get('PUBLIC_ORIGIN',url)
            for path in ('/', '/invite'):
                html=urllib.request.urlopen(url+path).read().decode()
                assert f'property="og:image" content="{origin}/invite-v1.jpg"' in html
                assert f'property="og:url" content="{origin}{path}"' in html
                assert '__SITE__' not in html
            assert urllib.request.urlopen(url+'/afterhours.svg').headers.get_content_type()=='image/svg+xml'
            for n in ['hero','invite-v1',*range(7)]:
                assert urllib.request.urlopen(f'{url}/{n}.jpg').read()==Path(f'web/art/{n}.jpg').read_bytes()
            for w,h in [(320,568),(360,740),(390,844),(430,932),(844,390),(1366,768)]:
                page=browser.new_page(viewport={'width':w,'height':h},is_mobile=w<900,has_touch=w<900,
                                      reduced_motion='reduce')
                errors=[]
                page.on('pageerror',lambda e: errors.append(str(e)))
                page.goto(url)
                if hosted:expect(page.locator('#account')).to_be_visible()
                assert page.evaluate('''() => {
                  const bar=document.querySelector('.top')
                  return [...bar.children].every(n=>n.hidden||getComputedStyle(n).position==='fixed'||Math.abs(n.getBoundingClientRect().top+
                    n.offsetHeight/2-bar.getBoundingClientRect().top-bar.offsetHeight/2)<2)
                }''')
                page.click('#next')
                expect(page.locator('#pickTitle')).to_have_text('Dune: Part Two')
                page.locator('.film-card').nth(2).click()
                expect(page.locator('#pickTitle')).to_have_text('The Dark Knight')
                page.click('#backgroundToggle')
                expect(page.locator('#backgroundToggle')).to_have_attribute('aria-label','Pause backgrounds')
                assert 'Watch a film together' in page.locator('main h1').inner_text()
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
                page.click('#solo')
                assert page.locator('#soloFile').count()==1
                page.click('#close')
                page.click('#roomOpen')
                if hosted:
                    expect(page.locator('#googleAuth')).to_be_visible()
                    expect(page.locator('#email')).to_be_visible()
                else:
                    expect(page.locator('#nick')).to_be_visible()
                assert page.evaluate("document.querySelector('dialog').scrollWidth<=document.querySelector('dialog').clientWidth")
                assert not errors,errors
                page.close()
            print('PASS', 'hosted config' if hosted else 'local', 'homepage, solo and room entry')
        finally:
            proc.terminate()
            proc.wait()
    browser.close()
