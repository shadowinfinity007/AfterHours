"""Run from rust-room with the same BINARY and CHROMIUM as flow.py."""
import os, subprocess, time
from urllib.request import urlopen
from playwright.sync_api import sync_playwright

url = 'http://127.0.0.1:8787/'
server = subprocess.Popen([os.getenv('BINARY','target/debug/afterhours-online')], env={'PORT':'8787'})
try:
    for _ in range(50):
        try:
            with urlopen(url+'health',timeout=1) as response:
                if response.read()==b'ok': break
        except OSError:
            time.sleep(.1)
    assert server.poll() is None
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM'))
        page = browser.new_page()
        for width,height in [(1366,768),(1024,600),(390,844),(320,568),(844,390)]:
            page.set_viewport_size(dict(width=width,height=height))
            for mode in ('library','file','invite'):
                page.goto(url+('#join='+'a'*32 if mode=='invite' else ''))
                if mode=='invite':
                    page.reload()
                else:
                    page.evaluate("""library=>{
                        if(library){
                            document.body.classList.add('jf')
                            films=[{id:'1',title:'An unusually long film name '.repeat(8)}]
                        }
                        rooms(films[0])
                    }""",mode=='library')
                page.wait_for_selector('#nick')
                ok=page.evaluate("""()=>{
                    const form=document.querySelector('#serverMode'), box=form.closest('dialog')
                    const rect=q=>box.querySelector(q).getBoundingClientRect()
                    return rect('#nick').top>=Math.max(rect('#heading').bottom,rect('#closeDialog').bottom)
                        && form.offsetHeight>0 && box.scrollWidth<=box.clientWidth+1
                        && getComputedStyle(form).position==='static'
                }""")
                assert ok,(width,height,mode)
                for selector in ['#nick','#join' if mode=='invite' else '#create','#closeDialog']:
                    page.locator(selector).click(trial=True,timeout=2000)
                page.click('#closeDialog')
                page.wait_for_selector('dialog',state='hidden')
                page.goto('about:blank')
            print(width,height,'OK')
        browser.close()
finally:
    server.terminate()
    server.wait()
