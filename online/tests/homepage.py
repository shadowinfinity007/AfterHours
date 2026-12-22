"""Run after cargo build from online with Playwright and Chromium."""
from playwright.sync_api import sync_playwright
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
        env.pop('PUBLIC_ORIGIN',None)
        if hosted:env['PUBLIC_ORIGIN']='https://example.org'
        proc=subprocess.Popen([exe],cwd=tmp,env=env,stdout=subprocess.PIPE,text=True)
        try:
            assert proc.stdout.readline()
            url=f'http://127.0.0.1:{port}'
            for n in ['hero',*range(7)]:
                assert urllib.request.urlopen(f'{url}/{n}.jpg').read()==Path(f'web/art/{n}.jpg').read_bytes()
            for w,h in [(360,740),(390,844),(1366,768)]:
                page=browser.new_page(viewport={'width':w,'height':h})
                errors=[]
                page.on('pageerror',lambda e: errors.append(str(e)))
                page.goto(url)
                assert 'Watch a film together' in page.locator('main h1').inner_text()
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
                page.click('#solo')
                assert page.locator('#soloFile').count()==1
                page.click('#close')
                page.click('#roomOpen')
                assert page.locator('#nick').is_visible() and not errors,errors
                page.close()
            print('PASS', 'hosted config' if hosted else 'local', 'homepage, solo and room entry')
        finally:
            proc.terminate()
            proc.wait()
    browser.close()
