// The connection copy is defined once in vocab.ts with the rest of the shared words, and re-exported here
// for the modules that still import it by its old name.

export {
  CONNECTION_COPY, FILL_COPY, CONNECT_PATH, timeSince, STALE_AFTER, browserLink,
} from './vocab';
export type { BrowserLink } from './vocab';
