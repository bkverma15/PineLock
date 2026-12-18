"""Run with Python Playwright, Chromium, FFmpeg and the local server from README."""
from pathlib import Path
from zipfile import ZipFile
from tempfile import TemporaryDirectory
from subprocess import run
import os
from playwright.sync_api import sync_playwright, expect

def download(page, folder):
    with page.expect_download(timeout=15000) as event:
        page.click('#download')
    item = event.value
    path = folder / item.suggested_filename
    item.save_as(path)
    return path

def choose(page, path):
    with page.expect_file_chooser() as event:
        page.click('#browse')
    event.value.set_files(path)
    expect(page.locator('.filename')).to_have_text(path.name)

def check(browser, folder, path, mobile):
    pg = browser.new_page(viewport={'width':375,'height':812} if mobile else {'width':1280,'height':720},
                          is_mobile=mobile, has_touch=mobile, accept_downloads=True)
    errors, requests = [], []
    pg.on('pageerror', lambda error: errors.append(str(error)))
    pg.on('request',lambda r: requests.append(r.url))
    pg.goto('http://127.0.0.1:3000/')
    pg.set_default_timeout(8000)
    pg.click('#help')
    expect(pg.locator('dialog')).to_be_visible()
    pg.click('#close')
    pg.click('#theme')
    expect(pg.locator('html')).to_have_class('dark')
    pg.click('#theme')
    pg.click('#go')
    expect(pg.locator('#error')).to_be_visible()
    choose(pg,path)
    pg.click('.remove')
    choose(pg,path)
    password = 'portable passphrase!'
    if mobile:
        pg.click('#generate')
        password = pg.input_value('#password')
        assert len(password)==24
        pg.click('#go')
        expect(pg.locator('#error')).to_contain_text('Save')
        pg.check('#saved')
    else:
        pg.fill('#password',password)
        pg.fill('#confirm',password+'!')
        pg.click('#go')
        expect(pg.locator('#error')).to_contain_text('match')
        pg.fill('#confirm',password)
    pg.click('#go')
    expect(pg.locator('#outcome')).to_have_text('File encrypted')
    assert not pg.input_value('#password')
    packed = download(pg,folder)
    assert packed.suffix=='.pine'
    assert packed.read_bytes()[:8] == b'PINELOCK'
    pg.click('#again')
    pg.click('#decrypt')
    choose(pg,packed)
    pg.fill('#password',password+'?')
    pg.click('#go')
    expect(pg.locator('#error')).to_contain_text('Wrong password')
    expect(pg.locator('#download')).to_be_hidden()
    pg.fill('#password',password)
    pg.click('#go')
    expect(pg.locator('#outcome')).to_have_text('File decrypted')
    restored = download(pg,folder)
    assert restored.name == path.name
    assert restored.read_bytes() == path.read_bytes()
    pg.click('#again')
    tampered = folder / 'damaged.pine'
    tampered.write_bytes(packed.read_bytes()[:-1] + bytes([packed.read_bytes()[-1]^1]))
    choose(pg,tampered)
    pg.fill('#password',password)
    pg.click('#go')
    expect(pg.locator('#error')).to_contain_text('damaged')
    assert pg.get_attribute('#download','href') is None
    assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth')
    assert not errors, errors
    assert [r for r in requests if r.startswith('http')] == ['http://127.0.0.1:3000/'], requests
    pg.close()
    print('Verified', path.name, 'mobile' if mobile else 'desktop')


def batch(browser, folder, image, video):
    pg = browser.new_page(viewport={'width':375,'height':812}, is_mobile=True, has_touch=True, accept_downloads=True)
    errors, requests = [], []
    pg.on('pageerror', lambda error: errors.append(str(error)))
    pg.on('request',lambda r: requests.append(r.url))
    pg.goto('http://127.0.0.1:3000/')
    pg.set_default_timeout(7000)
    pg.set_input_files('#picker',[image,video])
    expect(pg.locator('#go')).to_have_text('Encrypt 2 files')
    pg.locator('.remove').first.click()
    expect(pg.locator('.filename')).to_have_text(video.name)
    with pg.expect_file_chooser() as event:
        pg.click('#add')
    event.value.set_files([image,image])
    expect(pg.locator('#go')).to_have_text('Encrypt 3 files')
    assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth')
    pg.click('#generate')
    password = pg.input_value('#password')
    pg.check('#saved')
    pg.click('#go')
    pg.click('#cancel')
    expect(pg.locator('#editor')).to_be_visible()
    pg.click('#go')
    expect(pg.locator('#outcome')).to_have_text('3 files encrypted',timeout=15000)
    packed = download(pg,folder)
    assert packed.suffix=='.zip'
    with ZipFile(packed) as archive:
        names=archive.namelist()
        assert len(names)==len(set(names))==3
        assert all(n.endswith('.pine') and archive.read(n)[:8]==b'PINELOCK' for n in names)
        assert not image.name.encode() in packed.read_bytes()
        entries=[]
        for n in names:
            file=folder/n
            file.write_bytes(archive.read(n))
            entries.append(file)
    pg.click('#again')
    pg.click('#decrypt')
    pg.set_input_files('#picker',packed)
    expect(pg.locator('#go')).to_have_text('Decrypt 3 files')
    pg.fill('#password','wrong password')
    pg.click('#go')
    expect(pg.locator('#error')).to_contain_text('Wrong password')
    assert pg.get_attribute('#download','href') is None
    pg.fill('#password',password)
    pg.click('#go')
    expect(pg.locator('#outcome')).to_have_text('3 files decrypted')
    unpacked = download(pg,folder)
    with ZipFile(unpacked) as archive:
        assert archive.namelist()==['clip.mp4','photo.png','photo (2).png']
        assert archive.read('clip.mp4')==video.read_bytes()
        assert archive.read('photo.png')==archive.read('photo (2).png')==image.read_bytes()
    pg.click('#again')
    pg.set_input_files('#picker',entries)
    expect(pg.locator('#go')).to_have_text('Decrypt 3 files')
    pg.click('#clear')
    expect(pg.locator('#browse')).to_be_visible()
    tampered=folder/'bad.pine'
    bad=bytearray(entries[1].read_bytes())
    bad[-1]^=1
    tampered.write_bytes(bad)
    pg.set_input_files('#picker',[entries[0],tampered])
    expect(pg.locator('#go')).to_have_text('Decrypt 2 files')
    pg.fill('#password',password)
    pg.click('#go')
    expect(pg.locator('#error')).to_contain_text('bad.pine')
    assert pg.get_attribute('#download','href') is None
    pg.locator('.invalid .remove').click()
    pg.click('#go')
    expect(pg.locator('#outcome')).to_have_text('File decrypted')
    restored = download(pg,folder)
    assert restored.read_bytes()==video.read_bytes()
    pg.click('#again')
    pg.set_input_files('#picker',unpacked)
    expect(pg.locator('#error')).to_contain_text('ZIP made by PineLock')
    assert [r for r in requests if r.startswith('http')] == ['http://127.0.0.1:3000/'],requests
    assert not errors,errors
    pg.close()
    print('Verified batch ZIP, duplicate names, removal, cancellation, corruption and individual recovery')

def stream(browser, folder):
    # A sparse input exercises the real size threshold. Simulate the native save dialog.
    pg=browser.new_page()
    pg.add_init_script("""window.showSaveFilePicker=async ({suggestedName}) => ({
        name:suggestedName,createWritable: async ()=>({
          write: async bytes=>{ window.count = (window.count||0)+bytes.byteLength },
          close: async ()=>{ window.closedFile = true },
          abort: async ()=>{ window.abortedFile = true }
        })})""")
    pg.goto('http://127.0.0.1:3000/')
    large = folder / 'large.mp4'
    size=257*1024**2
    with large.open('wb') as f:
        f.truncate(size)
    choose(pg,large)
    pg.click('#generate')
    pg.check('#saved')
    pg.click('#go')
    pg.click('#choose')
    expect(pg.locator('#outcome')).to_have_text('File encrypted',timeout=60000)
    assert pg.evaluate('window.count') == 1073 + size + 65*16
    assert pg.evaluate('window.closedFile && !window.abortedFile')
    pg.click('#again')
    pg.evaluate('window.count=0; window.closedFile=false')
    pg.set_input_files('#picker',[large,folder/'originals'/'photo.png'])
    expect(pg.locator('#go')).to_have_text('Encrypt 2 files')
    pg.click('#generate')
    pg.check('#saved')
    pg.click('#go')
    pg.click('#choose')
    expect(pg.locator('#outcome')).to_have_text('2 files encrypted',timeout=60000)
    assert pg.evaluate('window.count') > size + 2146
    assert pg.evaluate('window.closedFile && !window.abortedFile')
    pg.close()
    print('Verified 257 MiB single file and batch streaming into simulated disk writer')

if __name__=='__main__':
    with TemporaryDirectory() as tmp, sync_playwright() as p:
        folder = Path(tmp)
        originals=folder/'originals'
        originals.mkdir()
        image=originals/'photo.png'
        video=originals/'clip.mp4'
        run(['ffmpeg','-v','error','-f','lavfi','-i','testsrc=size=320x180','-frames:v','1',str(image)],check=True)
        run(['ffmpeg','-v','error','-f','lavfi','-i','testsrc=size=320x180','-t','2','-vcodec','mpeg4',str(video)],check=True)
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium'))
        batch(browser,folder,image,video)
        check(browser,folder,image,False)
        check(browser,folder,video,True)
        stream(browser,folder)
        browser.close()
