"""A fake Martin + file server for check-server.test.sh. Usage: stub_server.py <port> <fault>
Faults: none | no-range-allow | no-head | catalog-desc-only | no-cors."""
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT, FAULT = int(sys.argv[1]), sys.argv[2]
STEM = "32651-352600-2770000"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def cors(self):
        if FAULT == "no-cors":
            return
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges, ETag")
        allow = "If-None-Match" if FAULT == "no-range-allow" else "Range, If-None-Match"
        self.send_header("Access-Control-Allow-Headers", allow)

    def reply(self, status, body=b"", extra=()):
        self.send_response(status)
        self.cors()
        for k, v in extra:
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_OPTIONS(self):
        self.reply(204)

    def do_HEAD(self):
        if FAULT == "no-head":
            self.reply(405)
        else:
            self.do_GET()

    def do_GET(self):
        p = self.path
        if p == "/catalog":
            body = '{"tiles":{"other":{"description":"not splats"}}}' if FAULT == "catalog-desc-only" \
                else '{"tiles":{"splats": {"content_type":"application/x-protobuf"}}}'
            return self.reply(200, body.encode())
        if p == "/splats/14/13723/7014":
            return self.reply(200, b"\x1a\x00")
        if p in (f"/3dgs-lod/{STEM}-lod.rad", f"/3dgs-lod/{STEM}-lod-0.radc"):
            if self.headers.get("Range"):
                return self.reply(206, b"x", [("Content-Range", "bytes 0-0/100")])
            return self.reply(200, b"x" * 100)
        self.reply(404)


ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
