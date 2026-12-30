"""A very small driver for headless Chrome (no packages needed): open a page, run JavaScript, take a picture."""
import base64, json, os, shutil, socket, struct, subprocess, tempfile, time, urllib.request
CHROME = next((p for p in (r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe', r'C:\Program Files\Google\Chrome\Application\chrome.exe', shutil.which('chrome') or '', shutil.which('google-chrome') or '') if p and os.path.exists(p)), None)

class Chrome:
    def __init__(self, port):
        self.dir = tempfile.mkdtemp(prefix='store-'); self.n = 0
        self.proc = subprocess.Popen([CHROME, '--headless=new', f'--remote-debugging-port={port}', f'--user-data-dir={self.dir}', '--hide-scrollbars', '--no-first-run',
                                      '--enable-unsafe-swiftshader', '--use-angle=swiftshader', 'about:blank'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(60):
            try: page = next(t for t in json.load(urllib.request.urlopen(f'http://127.0.0.1:{port}/json')) if t['type'] == 'page'); break
            except Exception: time.sleep(.25)
        path = page['webSocketDebuggerUrl'].split(str(port), 1)[1]
        self.s = socket.create_connection(('127.0.0.1', port), 90); self.buf = b''
        self.s.sendall(f'GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\nSec-WebSocket-Version: 13\r\n\r\n'.encode())
        while b'\r\n\r\n' not in self.buf: self.buf += self.s.recv(4096)
        self.buf = self.buf.split(b'\r\n\r\n', 1)[1]
        self('Page.enable')
    def _read(self, n):
        while len(self.buf) < n:
            d = self.s.recv(1 << 16)
            if not d: raise EOFError('Chrome closed')
            self.buf += d
        out, self.buf = self.buf[:n], self.buf[n:]; return out
    def _frame(self):
        data = b''
        while True:
            a, b = self._read(2); n = b & 127
            if n == 126: n = struct.unpack('>H', self._read(2))[0]
            elif n == 127: n = struct.unpack('>Q', self._read(8))[0]
            data += self._read(n)
            if a & 128: return data
    def __call__(self, method, **params):
        self.n += 1; m = json.dumps({'id': self.n, 'method': method, 'params': params}).encode(); mask = os.urandom(4)
        head = bytes([129]) + (bytes([128 | len(m)]) if len(m) < 126 else bytes([254]) + struct.pack('>H', len(m)) if len(m) < 65536 else bytes([255]) + struct.pack('>Q', len(m)))
        self.s.sendall(head + mask + bytes(c ^ mask[i & 3] for i, c in enumerate(m)))
        while True:
            r = json.loads(self._frame())
            if r.get('id') == self.n:
                if 'error' in r: raise RuntimeError(r['error'])
                return r['result']
    def size(self, w, h, scale=1, mobile=False): self('Emulation.setDeviceMetricsOverride', width=w, height=h, deviceScaleFactor=scale, mobile=mobile); self('Emulation.setTouchEmulationEnabled', enabled=mobile)
    def js(self, code):
        r = self('Runtime.evaluate', expression=code, awaitPromise=True, returnByValue=True)
        if 'exceptionDetails' in r: raise RuntimeError(r['exceptionDetails'].get('exception', {}).get('description', r['exceptionDetails']['text']))
        return r['result'].get('value')
    def go(self, url): self('Page.navigate', url=url); self.until('document.readyState === "complete"', 60)
    def until(self, test, seconds=60):
        end = time.time() + seconds
        while time.time() < end:
            try:
                if self.js(test): return True
            except RuntimeError: pass
            time.sleep(.3)
        return False
    def shot(self, path):
        open(path, 'wb').write(base64.b64decode(self('Page.captureScreenshot', format='png')['data']))
    def close(self):
        try: self('Browser.close')
        except Exception: pass
        self.proc.wait(15); shutil.rmtree(self.dir, ignore_errors=True)
