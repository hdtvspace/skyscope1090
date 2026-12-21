import socket
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch
from types import SimpleNamespace
from portcheck import all_listeners_owned, port_available, is_skyscope_ready
from server import Handler, DEFAULT_PORT


class PortCheckTests(unittest.TestCase):
    def test_new_default(self):
        self.assertEqual(DEFAULT_PORT, 8089)

    def test_occupied_port_rejected(self):
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', 0))
            listener.listen(1)
            port = listener.getsockname()[1]
            self.assertFalse(port_available('127.0.0.1', port)[0])
            self.assertFalse(port_available('0.0.0.0', port)[0])

    def test_free_port(self):
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        self.assertTrue(port_available('127.0.0.1', port)[0])

    def test_listener_ownership(self):
        own = 'LISTEN 0 128 0.0.0.0:8089 0.0.0.0:* users:(("python3",pid=321,fd=4))'
        foreign = 'LISTEN 0 128 0.0.0.0:8089 0.0.0.0:* users:(("wingbits",pid=99,fd=5))'
        self.assertTrue(all_listeners_owned(own, 321))
        self.assertFalse(all_listeners_owned(own, 99))
        self.assertFalse(all_listeners_owned(own + '\n' + foreign, 321))
        self.assertFalse(all_listeners_owned('', 321))
        self.assertFalse(all_listeners_owned('LISTEN 0 128 0.0.0.0:8089 0.0.0.0:*', 321))
        with patch('portcheck.probe_bind', side_effect=OSError('occupied')), patch('portcheck.subprocess.run', return_value=SimpleNamespace(stdout=own)):
            self.assertTrue(port_available('0.0.0.0', 8089, 321)[0])
            self.assertFalse(port_available('0.0.0.0', 8089, 99)[0])

    def test_readiness_distinguishes_dashboard(self):
        class OtherHandler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.end_headers()
            def log_message(self, *_):
                pass
        for handler, expected in ((Handler, True), (OtherHandler, False)):
            server = ThreadingHTTPServer(('127.0.0.1', 0), handler)
            server.verbose = False
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                self.assertEqual(is_skyscope_ready(server.server_port), expected)
            finally:
                server.shutdown()
                server.server_close()
                thread.join()


if __name__ == '__main__':
    unittest.main()
