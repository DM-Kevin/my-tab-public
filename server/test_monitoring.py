import json, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import pytest
from monitoring import fetch_target, validate_metrics, canonical_bookmark

def test_url_policy_blocks_private_and_credentials(monkeypatch):
    monkeypatch.delenv('TAB_MONITOR_ALLOW_CIDRS',raising=False)
    for u in ['http://127.0.0.1/','http://169.254.169.254/','file:///etc/passwd','https://user:pass@example.com/']:
        with pytest.raises(ValueError): fetch_target(u)

def test_pinned_fetch_limits_and_redirects(monkeypatch):
    monkeypatch.setenv('TAB_MONITOR_ALLOW_CIDRS','127.0.0.1/32')
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path=='/redirect': self.send_response(302);self.send_header('Location','http://169.254.169.254/');self.end_headers();return
            self.send_response(200);self.end_headers();self.wfile.write(b'x'*70000 if self.path=='/big' else b'{"ok":true}')
        def log_message(self,*args): pass
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler);thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    try:
        base=f'http://127.0.0.1:{server.server_port}'
        assert fetch_target(base)[0]==200
        assert fetch_target(base+'/redirect')[0]==302
        with pytest.raises(ValueError):fetch_target(base+'/big')
    finally:server.shutdown();server.server_close()

def test_metric_validation_and_bookmark_identity():
    with pytest.raises(ValueError):validate_metrics({})
    assert canonical_bookmark({'folder':'work','url':'https://EXAMPLE.com:443'})==canonical_bookmark({'folder':'work','url':'https://example.com/'})
    assert canonical_bookmark({'folder':'a','url':'https://example.com/'})!=canonical_bookmark({'folder':'b','url':'https://example.com/'})

def test_total_deadline_interrupts_drip_response(monkeypatch):
    import time
    monkeypatch.setenv('TAB_MONITOR_ALLOW_CIDRS','127.0.0.1/32')
    class Slow(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200);self.send_header('Content-Length','100');self.end_headers()
            try:
                for _ in range(100):self.wfile.write(b'x');self.wfile.flush();time.sleep(.05)
            except OSError:pass
        def log_message(self,*args):pass
    server=ThreadingHTTPServer(('127.0.0.1',0),Slow);threading.Thread(target=server.serve_forever,daemon=True).start()
    started=time.monotonic()
    try:
        with pytest.raises((TimeoutError,OSError)):
            fetch_target(f'http://127.0.0.1:{server.server_port}/',timeout=.25)
        assert time.monotonic()-started<1.2
    finally:server.shutdown();server.server_close()


def test_dns_deadline_and_mixed_private_answers(monkeypatch):
    import socket, time
    release=threading.Event()
    def slow_dns(*args,**kwargs):
        release.wait(2)
        return [(socket.AF_INET,socket.SOCK_STREAM,6,'',('127.0.0.1',80))]
    monkeypatch.setattr(socket,'getaddrinfo',slow_dns)
    started=time.monotonic()
    try:
        with pytest.raises(TimeoutError):fetch_target('https://slow-dns.invalid/',timeout=.1)
        assert time.monotonic()-started<.8
    finally:release.set()
    monkeypatch.delenv('TAB_MONITOR_ALLOW_CIDRS',raising=False)
    monkeypatch.setattr(socket,'getaddrinfo',lambda *args,**kwargs:[(socket.AF_INET,socket.SOCK_STREAM,6,'',(ip,80)) for ip in ['8.8.8.8','127.0.0.1']])
    with pytest.raises(ValueError):fetch_target('http://mixed-addresses.invalid/')
