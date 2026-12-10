#!/usr/bin/env python3
# serve.py - a tiny static web server for the folder it sits in (standard library only).
#   python3 serve.py [port]
# The launcher scripts start this. Unlike "python -m http.server" it tells the browser never to keep a copy of a
# file, so a new version of the game unpacked into the same folder is never mixed with an old one from the cache.
import http.server
import os
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, fmt, *args):
        pass


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
print('Serving ' + ROOT)
print('Open http://localhost:%d/   (Ctrl+C to stop)' % port)
try:
    http.server.ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()
except KeyboardInterrupt:
    pass
