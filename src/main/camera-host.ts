import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export class CameraHost {
  private close?: () => void;
  private writer?: (data: Buffer) => Promise<string>;
  private session = 0;
  stop(id = this.session) { if (id === this.session) this.close?.(); }

  async frame(id: number, bytes: Uint8Array): Promise<string> {
    if (id !== this.session || !this.writer || !(bytes instanceof Uint8Array) || bytes.byteLength < 12)
      throw new Error('Camera unavailable');
    const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const w = data.readUInt32LE(), h = data.readUInt32LE(4), flags = data.readUInt32LE(8);
    const encoded = (flags & 16) !== 0;
    if (w > 4096 || h > 4096 || ((w | h) & 1) || (!w !== !h) ||
        (encoded ? (!w || flags > 127 || data.length < 21 || data.length > 4194320 ||
          data.readUInt32LE(12) !== data.length - 16 || data[16] || data[17] ||
          !(data[18] === 1 || (data[18] === 0 && data[19] === 1)))
          : flags > 15 || data.length !== 12 + w*h*1.5))
      throw new Error('Invalid frame');
    return this.writer(data);
  }

  start(executable: string, test = false): Promise<number> {
    this.stop();
    const id = ++this.session;
    return new Promise((resolve, reject) => {
      const child = spawn(executable, [test ? 'bridge-test' : 'start'], { windowsHide: true });
      let error = '', stopped = false;
      let deadline: NodeJS.Timeout | undefined;
      let ack: { resolve(status: string): void; reject(error: Error): void } | undefined;
      const timeout = setTimeout(() => finish('Camera startup timed out'), 15000);
      const finish = (reason = 'Camera stopped') => {
        if (stopped) return;
        stopped = true;
        clearTimeout(deadline);
        clearTimeout(timeout);
        this.close = this.writer = undefined;
        child.stdin.end();
        const kill = setTimeout(() => { if (child.exitCode === null) child.kill(); }, 3000);
        kill.unref();
        if (reason === 'Camera stopped') ack?.resolve('STOP'); else ack?.reject(new Error(reason));
        reject(new Error(reason));
      };
      this.close = finish;
      child.on('error', () => finish('Build the native camera first.'));
      child.stdin.on('error', () => finish('Camera input closed'));
      child.stderr.on('data', data => { if (process.env.CAMBRIDGE_SMOKE_DIRECTORY) console.error(String(data)); error = (error + data).slice(-200); });
      child.on('close', () => finish(error.includes('80040154') ? 'Install the Cambridge camera source first.' : error || 'Camera exited'));
      createInterface({input:child.stdout}).on('line', line => {
        if (stopped) return;
        if (line === 'READY') {
          clearTimeout(timeout);
          this.writer = data => new Promise<string>((resolve,reject) => {
            if (ack) { reject(new Error('Frame pending')); return; }
            ack = {resolve, reject};
            deadline = setTimeout(() => finish("Camera frame timed out"), 4000);
            child.stdin.write(data);
          });
          resolve(id);
        } else if (['ACK','GPU','CPU','WAIT','RAW','SKIP'].includes(line)) {
          clearTimeout(deadline);
          ack?.resolve(line); ack = undefined;
        }
      });
    });
  }
}
