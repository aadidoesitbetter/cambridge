import os from 'os';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { classifyAdapter } from '../shared/links';
import { EventEmitter } from 'events';

import type { NetworkInterfaceInfo } from '../shared/desktop-api';

export class NetworkWatcher extends EventEmitter {
  private descriptions = new Map<string, string>();
  private generation = 0;

  // Node reports Windows aliases like "Ethernet 2". Resolve the adapter model on
  // startup and topology changes only. No credentials or profile names are read.
  async identify(): Promise<void> {
    if (process.platform !== 'win32' || !process.env.SystemRoot) return;
    const generation = ++this.generation;
    const exe = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const script = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json -Compress -InputObject @([Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | Select-Object Name,Description)';
    await new Promise<void>(resolve => {
      execFile(exe, ['-NoProfile','-NonInteractive','-Command',script],
        { windowsHide:true, timeout:6000, maxBuffer:256*1024 }, (error, stdout) => {
          try {
            if (error || generation !== this.generation) return;
            const rows = JSON.parse(stdout);
            if (Array.isArray(rows)) this.descriptions = new Map(rows.map(row => [row.Name, row.Description]));
          } catch { /* LAN remains available without adapter metadata. */ }
          finally { resolve(); }
        });
    });
  }

  private pollIntervalMs: number;
  private timer: NodeJS.Timeout | null = null;
  private lastIpSet: string = '';

  constructor(pollIntervalMs: number = 3000) {
    super();
    this.pollIntervalMs = pollIntervalMs;
  }

  public start(initialIps?: string[]): void {
    if (this.timer) return;
    if (initialIps) this.lastIpSet = [...initialIps].sort().join(',');
    this.checkInterfaces();
    this.timer = setInterval(() => this.checkInterfaces(), this.pollIntervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public getInterfaces(): NetworkInterfaceInfo[] {
    const nets = os.networkInterfaces();
    const results: NetworkInterfaceInfo[] = [];

    for (const name of Object.keys(nets)) {
      const netList = nets[name];
      if (!netList) continue;

      for (const net of netList) {
        if (net.family === 'IPv4') {
          const description = this.descriptions.get(name);
          const mode = classifyAdapter(description ?? '');
          const isWired = mode === 'usb';
          results.push({
            name, description, mode,
            address: net.address,
            isWired,
            isLoopback: net.internal
          });
        }
      }
    }
    return results;
  }

  public getBestInterface(): NetworkInterfaceInfo | null {
    const list = this.getInterfaces().filter(i => !i.isLoopback);
    if (list.length === 0) return null;

    // Prefer LAN interfaces: Active Wi-Fi / Ethernet LAN (prefer non-virtual adapters)
    const lan = list.find(i => (i.mode === 'lan') && 
      !i.name.toLowerCase().includes('vmnet') && 
      !i.name.toLowerCase().includes('virtual') &&
      !i.name.toLowerCase().includes('vethernet') &&
      !i.address.startsWith('169.254.')
    );

    return lan || list[0];
  }

  public getAllExternalIps(): string[] {
    return this.getInterfaces()
      .filter(i => !i.isLoopback)
      .map(i => i.address);
  }

  private checkInterfaces(): void {
    const ips = this.getAllExternalIps().sort();
    const currentSet = ips.join(',');

    if (currentSet !== this.lastIpSet) {
      this.lastIpSet = currentSet;
      void this.identify().then(() => {
        if (this.timer && currentSet === this.lastIpSet) this.emit('identified', {
          interfaces: this.getInterfaces(), best: this.getBestInterface()
        });
      });
      const best = this.getBestInterface();
      this.emit('change', {
        interfaces: this.getInterfaces(),
        best,
        ips
      });
    }
  }
}

