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
                assert page.locator('main h1').inner_text()=='INTERSTELLAR'
                assert page.evaluate("document.images.length===6 && [...document.images].every(i=>i.naturalWidth>0) && getComputedStyle(document.querySelector('section')).backgroundImage.includes('hero.jpg')")
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
                page.locator('main button').nth(2).click()
                assert page.locator('dialog article img').count()==1
                page.click('#close')
                page.locator('main button').first.click()
                assert page.locator('#nick').is_visible() and not errors,errors
                page.close()
            print('PASS', 'hosted config' if hosted else 'local', 'all images, homepage, saved film and room entry')
        finally:
            proc.terminate()
            proc.wait()
    browser.close()
