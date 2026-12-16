/**
 * The LinkedIn content script marks a layout mismatch on the page it already runs in; the form content script
 * reads the same attribute when the popup asks for page info. A DOM attribute crosses isolated content-script
 * worlds without a new stored value or message.
 */
export const LINKEDIN_MISMATCH_ATTRIBUTE = 'data-jobfill-mismatch';
