"""From online/ after a debug build, run python tests/switching.py [second_movie].
Uses Playwright Chromium. The optional second movie should be playable for 20s.
"""
from contextlib import ExitStack
from pathlib import Path
import os
import socket
import subprocess
import sys

from playwright.sync_api import expect, sync_playwright

clip = Path('../Movies/Room-test.webm').resolve()
second = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else clip
# The demo starts with a WebM header and a keyframe larger than 1400 bytes.
# This prefix has dimensions and a duration but no decodable first frame.
bad = dict(name='incomplete.webm', mimeType='video/webm', buffer=clip.read_bytes()[:1400])


def check(browser, url, mode):
    errors = []
    host, viewer = [browser.new_page(viewport={'width': 390, 'height': 844},
                                     is_mobile=True, has_touch=True, permissions=['camera', 'microphone']) for _ in range(2)]
    for page in (host, viewer):
        page.set_default_timeout(8000)
        page.on('pageerror', lambda error: errors.append(str(error)))
    host.goto(url)
    host.click('#roomOpen')
    host.set_input_files('#movie', str(clip))
    host.select_option('#mode', mode)
    host.click('#create')
    viewer.goto(host.input_value('#invite'))
    viewer.click('#join')
    viewer.wait_for_selector('#count')
    video = '#moviePane video'

    def playing(page, timeout=10000):
        page.wait_for_function("""() => {
            const v=document.querySelector('#moviePane video')
            return v.videoWidth && !v.error && v.readyState>=2 && !v.paused && v.currentTime>.12
        }""", timeout=timeout)

    def change(movie):
        old = host.locator(video).evaluate('v=>v.src')
        host.set_input_files('#replaceMovie', str(movie))
        host.wait_for_function("""old=>{
            const v=document.querySelector('#moviePane video')
            return v.src!==old && v.readyState>=2 && v.paused
        }""", arg=old)
        expect(host.locator('#replaceMovie ~ .fileInfo')).to_have_text(movie.name)

    host.click('.playToggle')
    playing(viewer)
    old = host.locator(video).evaluate('v=>v.src')
    host.set_input_files('#replaceMovie', bad)
    expect(host.locator('#permissionNotice')).to_contain_text('cannot read', timeout=16000)
    assert host.locator(video).evaluate('v=>v.src') == old
    expect(host.locator('#replaceMovie ~ .fileInfo')).to_have_text(clip.name)
    playing(host)
    playing(viewer)
    print('PASS', mode, 'incomplete movie kept out of the room')

    host.set_input_files('#subtitleFile', dict(
        name='example.srt', mimeType='text/plain',
        buffer=b'1\n00:00:00,500 --> 00:00:05,000\nCaption\n\n'))
    host.wait_for_function("()=>document.querySelector('#hostPlayer video').textTracks[0]?.cues?.length===1")
    pending = []
    if mode == 'relay':
        # Hold just the first request. Wait until the browser reports the
        # stall while the room is paused, then start without a new load event.
        viewer.evaluate("""()=>{
            const v=document.querySelector('#moviePane video')
            v.addEventListener('stalled',()=>window.stalled=true,{once:true})
        }""")
        viewer.route('**/watch/*', lambda route: pending.append(route), times=1)
    change(second)
    expect(host.locator('#subtitleFile')).to_have_value('')
    expect(host.locator('#subtitleFile ~ .fileInfo')).to_have_text('No file selected')
    if mode == 'relay':
        viewer.wait_for_function('()=>window.stalled===true')
        assert pending
        expect(viewer.locator('#mediaState')).to_contain_text('Loading')
    else:
        expect(viewer.locator('#mediaState')).to_contain_text('Waiting for the host')
    host.click('.playToggle')
    playing(viewer, timeout=19000)
    if pending:
        pending[0].abort()
    expect(viewer.locator('#mediaState')).to_be_hidden()
    assert abs(host.locator(video).evaluate('v=>v.currentTime') -
               viewer.locator(video).evaluate('v=>v.currentTime')) < 1.5
    change(clip)
    host.click('.playToggle')
    playing(viewer)
    viewer.fill('#discussion form input', 'Back')
    viewer.click('#discussion form button')
    expect(host.locator('#log')).to_contain_text('Back')
    assert not errors, errors
    print('PASS', mode, 'round trip, recovery and chat')
    host.close()
    viewer.close()


with socket.socket() as sock:
    sock.bind(('127.0.0.1', 0))
    port = sock.getsockname()[1]
with ExitStack() as stack:
    env = dict(os.environ, PORT=str(port))
    for key in ('PUBLIC_ORIGIN', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'GIPHY_API_KEY'):
        env.pop(key, None)
    exe = Path('target/debug/afterhours-online' + ('.exe' if os.name == 'nt' else ''))
    proc = stack.enter_context(subprocess.Popen([str(exe)], env=env, stdout=subprocess.PIPE, text=True))
    stack.callback(proc.terminate)
    assert 'Local test' in proc.stdout.readline()
    url = proc.stdout.readline().strip()
    pw = stack.enter_context(sync_playwright())
    browser = pw.chromium.launch(executable_path=os.getenv('CHROME'), args=[
        '--disable-gpu', '--disable-background-timer-throttling', '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream', '--allow-loopback-in-peer-connection',
        '--disable-features=WebRtcHideLocalIpsWithMdns'])
    stack.callback(browser.close)
    for mode in ('relay', 'direct'):
        check(browser, url, mode)
