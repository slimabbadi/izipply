// The connection copy is defined once in vocab.ts with the rest of the shared words, and re-exported here
// for any module that still imports it by its old name.

export {
  CONNECTION_CONNECT, CONNECTION_CONNECTED, CONNECTION_EXTENSION, CONNECTION_NEVER,
  CONNECTION_OFF, CONNECTION_PROBLEM, CONNECTION_UNREACHABLE, connectionLastSync, connectionWaiting,
  FILL_COPY, CONNECT_PATH, timeSince, STALE_AFTER, browserLink,
} from './vocab';
export type { BrowserLink } from './vocab';
