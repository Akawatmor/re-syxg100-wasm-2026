"""Local-only HTTP server for the packaged WASM player. No external modules."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import argparse
import webbrowser
class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        if self.path.split('?', 1)[0].endswith(('/', '.html', '.mjs', '.js')):
            self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.wasm':'application/wasm',
                      '.mjs':'text/javascript', '.js':'text/javascript'}
if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--port',type=int,default=0)
    parser.add_argument('--no-open',action='store_true')
    args=parser.parse_args()
    root=Path(__file__).resolve().parent
    if not (root/'index.html').exists():root=root.parents[1]/'build/xg-analysis/web-next'
    if not (root/'awm.json').is_file() and not (root/'awm.dat').is_file():
        raise SystemExit('Missing web assets. Run pack.py first.')
    with ThreadingHTTPServer(('127.0.0.1',args.port),partial(Handler,directory=str(root))) as server:
        url=f'http://127.0.0.1:{server.server_port}/'
        print(url,flush=True)
        if not args.no_open:webbrowser.open(url)
        try:server.serve_forever()
        except KeyboardInterrupt:pass
