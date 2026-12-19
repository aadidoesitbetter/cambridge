import { CONFIG } from './config';
import type { Candidate } from './protocol';

/** One SDP exchange per session. Closing invalidates all outstanding async work. */
export class PeerSession {
  private closed = false;
  private remoteReady = false;
  private localAnnounced = false;
  private remoteCandidates: Candidate[] = [];
  private localCandidates: Candidate[] = [];
  private queue: Promise<void> = Promise.resolve();

  constructor(readonly id: string, readonly pc: RTCPeerConnection,
    private readonly sendCandidate: (candidate: Candidate) => void,
    private readonly onError: () => void) {
    pc.onicecandidate = event => {
      if (this.closed || !event.candidate) return;
      const value = event.candidate.toJSON() as Candidate;
      if (this.localAnnounced) this.sendCandidate(value);
      else if (this.localCandidates.length < CONFIG.maxPendingCandidates) this.localCandidates.push(value);
      else this.onError();
    };
  }

  get active(): boolean { return !this.closed; }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    const result = this.queue.then(async () => { if (!this.closed) await operation(); });
    this.queue = result.catch(() => {});
    return result;
  }

  async describeRemote(description: RTCSessionDescriptionInit): Promise<void> {
    await this.enqueue(async () => {
      if (this.remoteReady) return; // Duplicate answers are harmless.
      await this.pc.setRemoteDescription(description);
      if (this.closed) return;
      this.remoteReady = true;
      while (!this.closed && this.remoteCandidates.length) {
        await this.pc.addIceCandidate(this.remoteCandidates.shift()!);
      }
    });
  }

  addCandidate(candidate: Candidate): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (!this.remoteReady) {
      if (this.remoteCandidates.length >= CONFIG.maxPendingCandidates) return Promise.reject(new Error('Too many queued ICE candidates'));
      this.remoteCandidates.push(candidate);
      return Promise.resolve();
    }
    return this.enqueue(async () => { await this.pc.addIceCandidate(candidate); });
  }

  async describeLocal(type: 'offer' | 'answer', announce: (sdp: string) => void): Promise<void> {
    await this.enqueue(async () => {
      const description = type === 'offer' ? await this.pc.createOffer() : await this.pc.createAnswer();
      if (this.closed) return;
      await this.pc.setLocalDescription(description);
      if (this.closed) return;
      const sdp = this.pc.localDescription?.sdp ?? description.sdp;
      if (!sdp) throw new Error('Missing local SDP');
      announce(sdp);
      this.localAnnounced = true;
      for (const candidate of this.localCandidates.splice(0)) {
        if (!this.closed) this.sendCandidate(candidate);
      }
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.remoteCandidates = [];
    this.localCandidates = [];
    this.pc.onicecandidate = null;
    this.pc.onconnectionstatechange = null;
    this.pc.ontrack = null;
    this.pc.close();
  }
}
