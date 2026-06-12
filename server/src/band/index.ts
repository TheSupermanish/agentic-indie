// Agentic Office server · Band connection factory.
// BAND_MODE=mock (default) runs the whole crew on an in-process hub with live-equivalent
// semantics; BAND_MODE=live talks to app.band.ai with per-agent credentials from .env.

import { CONFIG, bandCredsFor } from '../config.ts';
import { LiveBandConnection } from './live.ts';
import { MockBandHub } from './mock.ts';
import type { BandConnection } from './types.ts';

export type { BandConnection, BandCredentials, BandEvent, IncomingMessage, Mention, MessageHandler, MessageHandlerContext, Participant, Peer, RoomInfo, TrafficEntry } from './types.ts';
export { MockBandHub, MockBandConnection, type TranscriptEntry, type DeliveryStatus } from './mock.ts';
export { LiveBandConnection } from './live.ts';
export { BandRest, BandRestError } from './rest.ts';
export { PhoenixSocket } from './socket.ts';

let sharedHub: MockBandHub | null = null;

/** The app-wide mock hub (one per process, like the one Band platform). */
export function sharedMockHub(): MockBandHub {
  sharedHub ??= new MockBandHub();
  return sharedHub;
}

export interface ConnectOptions {
  /** peer-discovery description, e.g. "role=coordinator team=agentic-indie. ..." */
  description?: string;
  /** override the shared hub (tests) */
  hub?: MockBandHub;
  log?: (line: string) => void;
}

export function createBandConnection(name: string, opts: ConnectOptions = {}): BandConnection {
  if (CONFIG.bandMode === 'mock') {
    const hub = opts.hub ?? sharedMockHub();
    return hub.register({ name, description: opts.description });
  }
  const creds = bandCredsFor(name);
  if (!creds) {
    throw new Error(
      `BAND_MODE=live but BAND_${name.toUpperCase()}_AGENT_ID / BAND_${name.toUpperCase()}_API_KEY missing in .env (see docs/hackathon/SETUP.md)`,
    );
  }
  return new LiveBandConnection({
    name,
    creds,
    restUrl: CONFIG.bandRestUrl,
    wsUrl: CONFIG.bandWsUrl,
    log: opts.log,
  });
}
