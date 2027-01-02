import actionStateKeepsDraft from './action-state-keeps-draft.mjs';
import fetchChecksOk from './fetch-checks-ok.mjs';
import formHasSubmit from './form-has-submit.mjs';
import noDayTimestampString from './no-day-timestamp-string.mjs';
import noDirectStorage from './no-direct-storage.mjs';
import noLiteralColourInStyle from './no-literal-colour-in-style.mjs';
import noJobHardDelete from './no-job-hard-delete.mjs';
import noRawErrorToClient from './no-raw-error-to-client.mjs';
import noSwallowedRejection from './no-swallowed-rejection.mjs';
import statusEventOrder from './status-event-order.mjs';

/** izipply's own lint rules, registered as `jobfill/<name>`. Each has RuleTester fixtures in tests/lint/. */
export default {
  rules: {
    'action-state-keeps-draft': actionStateKeepsDraft,
    'fetch-checks-ok': fetchChecksOk,
    'form-has-submit': formHasSubmit,
    'no-day-timestamp-string': noDayTimestampString,
    'no-direct-storage': noDirectStorage,
    'no-job-hard-delete': noJobHardDelete,
    'no-literal-colour-in-style': noLiteralColourInStyle,
    'no-raw-error-to-client': noRawErrorToClient,
    'no-swallowed-rejection': noSwallowedRejection,
    'status-event-order': statusEventOrder,
  },
};
