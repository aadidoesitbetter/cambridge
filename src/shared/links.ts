import type { NetworkInterfaceInfo } from './desktop-api';

export type LinkMode = 'lan' | 'direct' | 'usb';

export function classifyAdapter(description: string): LinkMode {
  if (/^Microsoft Wi-Fi Direct Virtual Adapter(?: #\d+)?$/i.test(description)) return 'direct';
  if (/^Apple (?:Mobile Device|iPhone) (?:USB )?Ethernet(?: #\d+)?$/i.test(description)) return 'usb';
  return 'lan';
}

export function eligible(interfaces: NetworkInterfaceInfo[], mode: LinkMode) {
  return interfaces.filter(i => !i.isLoopback && (mode === 'lan' ||
    (i.mode === mode && !i.address.startsWith('169.254.'))));
}

// Only exchange the host candidates of the two endpoints of the pairing socket.
// Safari can hide its IP behind mDNS. Its checks to the PC still establish a
// peer-reflexive candidate even when it advertises no numeric address.
export function matchesEndpoint(candidate: string, address: string): boolean {
  const parts = candidate.trim().split(/\s+/);
  return parts[4] === address && parts[6] === 'typ' && parts[7] === 'host';
}

export function limitSdp(sdp: string, address: string): string {
  return sdp.split('\n').filter(line => !line.startsWith('a=candidate:') ||
    matchesEndpoint(line, address)).join('\n');
}
