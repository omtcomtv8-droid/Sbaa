from __future__ import annotations

import json
import sys
from typing import Any, Dict

from .capabilities import inspect_python_capabilities
from .orderflow_analytics import analyze_pair_snapshot


def handle_request(req: Dict[str, Any]) -> Dict[str, Any]:
    action = str(req.get("action") or "").strip()
    payload = req.get("payload") or {}

    if action == "ping":
        return {"ok": True, "result": {"status": "pong", "capabilities": inspect_python_capabilities()}}

    if action == "capabilities":
        return {"ok": True, "result": inspect_python_capabilities()}

    if action == "analyze_pair":
        res = analyze_pair_snapshot(payload)
        return {"ok": bool(res.get("success", True)), "result": res}

    return {"ok": False, "error": f"Unsupported action: {action}"}


def main() -> None:
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            if req.get("action") == "shutdown":
                sys.stdout.write(json.dumps({"id": req_id, "ok": True, "result": "bye"}) + "\n")
                sys.stdout.flush()
                break
            resp = handle_request(req)
            resp["id"] = req_id
        except Exception as exc:
            resp = {"id": req_id, "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
