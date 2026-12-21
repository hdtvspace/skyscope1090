#!/usr/bin/env python3
"""Installer-only IPv4 port preflight and HTTP readiness checks."""
import argparse
import http.client
import re
import socket
import subprocess
import time


def probe_bind(host, port):
    """Use the same address family and SO_REUSEADDR setting as the HTTP server."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((host, port))
        sock.listen(1)


def all_listeners_owned(output, service_pid):
    """Reject absent ownership metadata, foreign owners, and mixed owners."""
    if service_pid <= 0:
        return False
    lines = [line for line in output.splitlines() if line.strip()]
    if not lines:
        return False
    for line in lines:
        pids = {int(pid) for pid in re.findall(r'\bpid=(\d+)', line)}
        if pids != {service_pid}:
            return False
    return True


def port_available(host, port, service_pid=0):
    try:
        probe_bind(host, port)
        return True, f'Port {port} is available on {host}.'
    except OSError as exc:
        if service_pid > 0:
            try:
                result = subprocess.run(
                    ['ss', '-H', '-ltnp', f'sport = :{port}'],
                    capture_output=True, text=True, timeout=5, check=True,
                )
                if all_listeners_owned(result.stdout, service_pid):
                    return True, f'Port {port} is already owned by SkyScope; upgrade permitted.'
            except (OSError, subprocess.SubprocessError):
                pass
        return False, f'Cannot bind {host}:{port}: {exc}. No existing service will be stopped.'


def is_skyscope_ready(port, timeout=1.0):
    """Check only localhost, not external services; distinguish other dashboards."""
    connection = http.client.HTTPConnection('127.0.0.1', port, timeout=timeout)
    try:
        connection.request('GET', '/')
        response = connection.getresponse()
        return response.status == 200 and response.getheader('Server', '').startswith('SkyScope1090/')
    except (OSError, http.client.HTTPException):
        return False
    finally:
        connection.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, required=True)
    parser.add_argument('--service-pid', default='0')
    parser.add_argument('--wait', action='store_true', help='Wait briefly for SkyScope HTTP readiness')
    args = parser.parse_args()
    if args.wait:
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if is_skyscope_ready(args.port):
                print(f'SkyScope HTTP service is responding on port {args.port}.')
                return 0
            time.sleep(0.5)
        print(f'SkyScope HTTP service did not respond on port {args.port}.')
        return 1
    pid = int(args.service_pid) if args.service_pid.isdecimal() else 0
    ok, message = port_available(args.host, args.port, pid)
    print(message)
    return 0 if ok else 1


if __name__ == '__main__':
    raise SystemExit(main())
