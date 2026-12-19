import { CONFIG } from '../shared/config';
import { PeerSession } from '../shared/peer-session';
import type { ReceiverMessage, ServerMessage } from '../shared/protocol';

export interface ReceiverDependencies {
  createPeer(): RTCPeerConnection;
  send(message: ReceiverMessage): void;
  onReceiver?(receiver: RTCRtpReceiver | null): void;
  stream(stream: MediaStream | null): void;
  state(state: 'waiting' | 'connected' | 'connecting' | 'streaming' | 'reconnecting', message: string): void;
}

export class ReceiverController {
  private peer: PeerSession | null = null;
  private remoteStream: MediaStream | null = null;
  private deadline: ReturnType<typeof setTimeout> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  constructor(private readonly deps: ReceiverDependencies) {}
  get connection(): RTCPeerConnection | null { return this.peer?.pc ?? null; }

  async message(message: ServerMessage): Promise<void> {
    switch (message.type) {
      case 'registered':
        this.deps.state(message.senderConnected ? 'connected' : 'waiting', message.senderConnected ? 'Phone connected' : 'Waiting for iPhone');
        return;
      case 'sender-connected':
        this.reset();
        this.deps.state('connected', 'Phone connected. Start streaming on the phone.');
        return;
      case 'sender-disconnected':
        this.reset();
        this.deps.state('waiting', 'Phone disconnected. Waiting to reconnect...');
        return;
      case 'stream-stopped':
        if (message.sessionId === this.peer?.id) {
          this.reset();
          this.deps.state('connected', 'Video stopped or paused on the phone');
        }
        return;
      case 'offer':
        if (message.sessionId !== this.peer?.id) await this.offer(message.sessionId, message.sdp);
        return;
      case 'candidate': {
        const peer = this.peer;
        if (peer && message.sessionId === peer.id) {
          try { await peer.addCandidate(message.candidate); }
          catch { if (this.peer === peer) this.recover(); }
        }
      }
    }
  }

  private async offer(id: string, sdp: string): Promise<void> {
    this.reset();
    let peer: PeerSession | null = null;
    try {
      const pc = this.deps.createPeer();
      peer = new PeerSession(id, pc,
        candidate => this.deps.send({ type: 'candidate', sessionId: id, candidate }),
        () => { if (this.peer === peer) this.recover(); });
      this.peer = peer;
      this.deps.state('connecting', 'Connecting video...');
      const showStream = () => {
        if (this.peer !== peer || pc.connectionState !== 'connected' || !this.remoteStream) return;
        if (this.remoteStream.getVideoTracks().some(track => track.muted)) return;
        if (this.deadline) clearTimeout(this.deadline);
        this.deadline = null;
        this.deps.stream(this.remoteStream);
        this.deps.state('streaming', 'Streaming (local network)');
      };
      pc.ontrack = event => {
        if (this.peer !== peer) return;
        // Request minimum playout delay; the decoder may still buffer for network jitter.
        const receiver = event.receiver as RTCRtpReceiver & { jitterBufferTarget?: number };
        try { if (receiver && 'jitterBufferTarget' in receiver) receiver.jitterBufferTarget = 0; } catch { /* Browser default */ }
        this.deps.onReceiver?.(receiver);
        this.remoteStream = event.streams[0] || new MediaStream([event.track]);
        event.track.onended = () => { if (this.peer === peer) this.recover(); };
        event.track.onmute = () => {
          if (this.peer !== peer || pc.connectionState !== 'connected') return;
          this.deps.stream(null);
          this.deps.state('reconnecting', 'Camera interrupted. Waiting for the phone...');
          if (this.deadline) clearTimeout(this.deadline);
          this.deadline = setTimeout(() => { if (this.peer === peer) this.recover(); }, CONFIG.disconnectGraceMs);
        };
        event.track.onunmute = showStream;
        showStream();
      };
      pc.onconnectionstatechange = () => {
        if (this.peer !== peer) return;
        if (pc.connectionState === 'connected') showStream();
        else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.recover();
        else if (pc.connectionState === 'disconnected') {
          this.deps.stream(null);
          this.deps.state('reconnecting', 'Video interrupted. Reconnecting...');
          if (this.deadline) clearTimeout(this.deadline);
          this.deadline = setTimeout(() => { if (this.peer === peer) this.recover(); }, CONFIG.disconnectGraceMs);
        }
      };
      this.deadline = setTimeout(() => { if (this.peer === peer) this.recover(); }, CONFIG.negotiationTimeoutMs);
      await peer.describeRemote({ type: 'offer', sdp });
      if (!peer.active) return;
      await peer.describeLocal('answer', answer => this.deps.send({ type: 'answer', sessionId: id, sdp: answer }));
    } catch {
      if (!peer || this.peer === peer) this.recover();
    }
  }

  private recover(): void {
    this.reset();
    this.deps.state('reconnecting', 'Requesting a fresh video connection...');
    this.retry = setTimeout(() => {
      this.retry = null;
      this.deps.send({ type: 'request-offer' });
    }, 500);
  }

  reset(): void {
    if (this.deadline) clearTimeout(this.deadline);
    if (this.retry) clearTimeout(this.retry);
    this.deadline = this.retry = null;
    this.deps.onReceiver?.(null);
    this.peer?.close();
    this.peer = null;
    if (this.remoteStream) {
      for (const track of this.remoteStream.getTracks()) {
        track.onended = track.onmute = track.onunmute = null;
        track.stop();
      }
    }
    this.remoteStream = null;
    this.deps.stream(null);
  }
}
