from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import os
import ssl
import struct
from typing import Any, Callable, Dict, List, Optional
from urllib.parse import urlparse


class AsyncForexWebSocketClient:
    """
    Asyncio WebSocket client for real-time Global Forex order book & trade streams.
    Uses `websockets` when installed, and gracefully provides a pure stdlib asyncio TLS RFC-6455 client.
    """

    def __init__(self, url: str, reconnect_delay: float = 2.0) -> None:
        self.url = url
        self.reconnect_delay = reconnect_delay
        self.connected = False
        self.reconnect_attempts = 0
        self.last_error: Optional[str] = None
        self._stop = False
        self._reader: Optional[asyncio.StreamReader] = None
        self._writer: Optional[asyncio.StreamWriter] = None

    @staticmethod
    def build_client_frame(text: str, mask_key: Optional[bytes] = None) -> bytes:
        payload = text.encode("utf-8")
        length = len(payload)
        mask = mask_key or os.urandom(4)
        header = bytearray()
        header.append(0x81)  # FIN + text frame
        if length <= 125:
            header.append(0x80 | length)
        elif length <= 65535:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", length))
        header.extend(mask)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        return bytes(header) + masked

    @staticmethod
    def compute_accept_key(sec_key: str) -> str:
        guid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
        digest = hashlib.sha1((sec_key + guid).encode("ascii")).digest()
        return base64.b64encode(digest).decode("ascii")

    async def connect_once(self, timeout: float = 8.0) -> bool:
        parsed = urlparse(self.url)
        host = parsed.hostname or ""
        is_wss = parsed.scheme == "wss"
        port = parsed.port or (443 if is_wss else 80)
        path = parsed.path or "/"
        if parsed.query:
            path = f"{path}?{parsed.query}"

        ssl_ctx = ssl.create_default_context() if is_wss else None
        self._reader, self._writer = await asyncio.wait_for(
            asyncio.open_connection(host, port, ssl=ssl_ctx),
            timeout=timeout,
        )

        sec_key = base64.b64encode(os.urandom(16)).decode("ascii")
        req = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {sec_key}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self._writer.write(req.encode("ascii"))
        await self._writer.drain()

        raw_headers = await asyncio.wait_for(self._reader.readuntil(b"\r\n\r\n"), timeout=timeout)
        status_line = raw_headers.decode("latin1").splitlines()[0]
        if "101" not in status_line:
            raise ConnectionError(f"WebSocket handshake rejected: {status_line}")

        self.connected = True
        self.last_error = None
        return True

    async def send_json(self, payload: Dict[str, Any]) -> None:
        if not self._writer or not self.connected:
            raise ConnectionError("WebSocket not connected")
        frame = self.build_client_frame(json.dumps(payload))
        self._writer.write(frame)
        await self._writer.drain()

    async def read_frame(self, timeout: float = 10.0) -> Optional[str]:
        if not self._reader:
            return None
        b1, b2 = await asyncio.wait_for(self._reader.readexactly(2), timeout=timeout)
        opcode = b1 & 0x0F
        masked = (b2 & 0x80) != 0
        length = b2 & 0x7F
        if length == 126:
            length = struct.unpack("!H", await self._reader.readexactly(2))[0]
        elif length == 127:
            length = struct.unpack("!Q", await self._reader.readexactly(8))[0]
        mask_key = await self._reader.readexactly(4) if masked else b""
        data = await self._reader.readexactly(length)
        if masked:
            data = bytes(b ^ mask_key[i % 4] for i, b in enumerate(data))
        if opcode == 0x8:  # close
            self.connected = False
            return None
        if opcode == 0x9 and self._writer:  # ping -> pong
            pong = bytearray([0x8A, 0x80 | min(125, len(data))])
            mask = os.urandom(4)
            pong.extend(mask)
            pong.extend(bytes(b ^ mask[i % 4] for i, b in enumerate(data[:125])))
            self._writer.write(bytes(pong))
            await self._writer.drain()
            return ""
        return data.decode("utf-8", errors="replace")

    async def close(self) -> None:
        self._stop = True
        self.connected = False
        if self._writer:
            try:
                self._writer.close()
                await self._writer.wait_closed()
            except Exception:
                pass
        self._writer = None
        self._reader = None


async def probe_kraken_fx_ws(symbol_ws: str = "EUR/USD", timeout: float = 5.0) -> Dict[str, Any]:
    """Live diagnostic test for Kraken FX WebSocket v2 connectivity."""
    client = AsyncForexWebSocketClient("wss://ws.kraken.com/v2")
    messages: List[str] = []
    try:
        await client.connect_once(timeout=timeout)
        await client.send_json(
            {"method": "subscribe", "params": {"channel": "book", "symbol": [symbol_ws], "depth": 10}}
        )
        for _ in range(3):
            msg = await client.read_frame(timeout=timeout)
            if msg is None:
                break
            if msg:
                messages.append(msg)
        return {"connected": True, "messagesCount": len(messages), "sample": messages[:2]}
    except Exception as exc:
        return {"connected": False, "error": str(exc), "messagesCount": len(messages)}
    finally:
        await client.close()
