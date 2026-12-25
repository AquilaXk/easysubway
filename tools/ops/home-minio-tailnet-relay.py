#!/usr/bin/env python3
"""Home server tailnet-only TCP relay for private object storage access.

Runs on the home server, binds an ephemeral port on the tailnet address, and
forwards connections to the in-cluster object storage Service. Only used from
trusted CI runners on the same tailnet; never exposed publicly.
"""
from __future__ import annotations

import argparse
import signal
import socket
import socketserver
import threading
from pathlib import Path


class RelayServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = False
    daemon_threads = True

    def __init__(self, address, target_host: str, target_port: int):
        self.target_host = target_host
        self.target_port = target_port
        super().__init__(address, RelayHandler)


class RelayHandler(socketserver.BaseRequestHandler):
    def handle(self) -> None:
        client = self.request
        try:
            upstream = socket.create_connection((self.server.target_host, self.server.target_port), timeout=15)
        except OSError:
            return
        client.settimeout(None)
        upstream.settimeout(None)

        def pump(source: socket.socket, sink: socket.socket) -> None:
            try:
                while True:
                    data = source.recv(65536)
                    if not data:
                        try:
                            sink.shutdown(socket.SHUT_WR)
                        except OSError:
                            pass
                        return
                    sink.sendall(data)
            except OSError:
                return

        first = threading.Thread(target=pump, args=(client, upstream), daemon=True)
        second = threading.Thread(target=pump, args=(upstream, client), daemon=True)
        first.start()
        second.start()
        first.join()
        second.join()
        try:
            upstream.close()
        except OSError:
            pass


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--listen-host", required=True)
    parser.add_argument("--listen-port", type=int, default=0)
    parser.add_argument("--target-host", required=True)
    parser.add_argument("--target-port", type=int, required=True)
    parser.add_argument("--port-file", required=True)
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    server = RelayServer((args.listen_host, args.listen_port), args.target_host, args.target_port)
    port = server.server_address[1]
    port_file = Path(args.port_file)
    tmp = port_file.with_suffix(".tmp")
    tmp.write_text(f"{port}\n", encoding="utf-8")
    tmp.replace(port_file)

    def stop(_signum, _frame) -> None:
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        server.serve_forever(poll_interval=0.5)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
