import { ChildProcessWithoutNullStreams, spawn } from 'child_process';
import * as path from 'path';

interface PendingReq {
  resolve: (val: any) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export class PythonBookmapBridge {
  private static instance: PythonBookmapBridge;
  private worker: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuffer = '';
  private reqCounter = 0;
  private pending = new Map<string, PendingReq>();
  private lastError: string | null = null;
  private cachedCapabilities: any = null;
  private readonly scriptArgs = ['-u', '-m', 'python.bookmap_engine.worker'];

  private constructor() {}

  public static getInstance(): PythonBookmapBridge {
    if (!PythonBookmapBridge.instance) {
      PythonBookmapBridge.instance = new PythonBookmapBridge();
    }
    return PythonBookmapBridge.instance;
  }

  private ensureWorker(): ChildProcessWithoutNullStreams {
    if (this.worker && !this.worker.killed && this.worker.exitCode === null) {
      return this.worker;
    }

    const child = spawn('python3', this.scriptArgs, {
      cwd: process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUNBUFFERED: '1' },
    });

    this.worker = child;
    this.stdoutBuffer = '';

    child.stdout.on('data', (chunk: Buffer) => {
      this.stdoutBuffer += chunk.toString('utf8');
      let idx = this.stdoutBuffer.indexOf('\n');
      while (idx !== -1) {
        const line = this.stdoutBuffer.slice(0, idx).trim();
        this.stdoutBuffer = this.stdoutBuffer.slice(idx + 1);
        idx = this.stdoutBuffer.indexOf('\n');
        if (!line) continue;
        this.handleLine(line);
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const msg = chunk.toString('utf8').trim();
      if (msg) {
        this.lastError = msg.slice(0, 500);
      }
    });

    child.on('error', (err) => {
      this.lastError = err.message;
      this.rejectAll(new Error(`Python Bookmap worker error: ${err.message}`));
    });

    child.on('exit', (code, signal) => {
      if (this.worker === child) {
        this.worker = null;
      }
      if (code !== 0) {
        this.lastError = `Python Bookmap worker exited (${code ?? signal})`;
      }
      this.rejectAll(new Error(this.lastError || `Worker exited (${code ?? signal})`));
    });

    return child;
  }

  private handleLine(line: string): void {
    try {
      const msg = JSON.parse(line);
      const id = msg?.id ? String(msg.id) : null;
      if (!id || !this.pending.has(id)) return;
      const req = this.pending.get(id)!;
      clearTimeout(req.timer);
      this.pending.delete(id);
      if (msg.ok) {
        this.lastError = null;
        req.resolve(msg.result);
      } else {
        this.lastError = String(msg.error || 'Python Bookmap RPC error');
        req.reject(new Error(this.lastError));
      }
    } catch (err: any) {
      this.lastError = `Invalid JSON from Python Bookmap worker: ${err?.message || err}`;
    }
  }

  private rejectAll(err: Error): void {
    for (const [id, req] of this.pending.entries()) {
      clearTimeout(req.timer);
      this.pending.delete(id);
      req.reject(err);
    }
  }

  private sendRpc(action: string, payload: Record<string, any> = {}, timeoutMs = 8000): Promise<any> {
    return new Promise((resolve, reject) => {
      let child: ChildProcessWithoutNullStreams;
      try {
        child = this.ensureWorker();
      } catch (err: any) {
        return reject(err);
      }

      const id = `bm_${Date.now()}_${++this.reqCounter}`;
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`Python Bookmap RPC timeout (${action})`));
        }
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });

      try {
        child.stdin.write(JSON.stringify({ id, action, payload }) + '\n', 'utf8');
      } catch (err: any) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new Error(`Failed writing to Python Bookmap worker: ${err?.message || err}`));
      }
    });
  }

  public async getCapabilities(forceRefresh = false): Promise<any> {
    if (this.cachedCapabilities && !forceRefresh) {
      return this.cachedCapabilities;
    }
    const caps = await this.sendRpc('capabilities', {}, 5000);
    this.cachedCapabilities = caps;
    return caps;
  }

  public async analyzePair(payload: Record<string, any>): Promise<any> {
    return this.sendRpc('analyze_pair', payload, 10000);
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public stop(): void {
    this.rejectAll(new Error('PythonBookmapBridge stopped'));
    if (this.worker) {
      try {
        this.worker.kill('SIGTERM');
      } catch {}
      this.worker = null;
    }
  }
}

export const pythonBookmapBridge = PythonBookmapBridge.getInstance();
