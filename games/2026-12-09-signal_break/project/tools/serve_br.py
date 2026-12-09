"""Static server that serves a precompressed <file>.br with Content-Encoding: br when the client accepts it,
like a CDN / itch.io / Cloudflare would. usage: python3 serve_br.py <dir> <port>
Precompress first: find <dir> -type f ! -name '*.br' -exec brotli -kf -q 11 {} \\;"""
import http.server, os, sys

root, port = sys.argv[1], int(sys.argv[2])


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=root, **k)

    def send_head(self):
        path = self.translate_path(self.path)
        if os.path.isdir(path):
            path = os.path.join(path, "index.html")
        if "br" in self.headers.get("Accept-Encoding", "") and os.path.isfile(path + ".br"):
            f = open(path + ".br", "rb")
            self.send_response(200)
            self.send_header("Content-Type", self.guess_type(path))
            self.send_header("Content-Encoding", "br")
            self.send_header("Content-Length", str(os.fstat(f.fileno()).st_size))
            self.end_headers()
            return f
        return super().send_head()


http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()  # privacy-scan: allow loopback
