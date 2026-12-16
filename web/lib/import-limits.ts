/** The file formats Settings imports: an extension backup or a web app export. */
export const IMPORT_FORMATS = ['jobfill-backup', 'jobfill-jobs'] as const;

/** The largest backup Settings imports, enforced on the sanitized body in the browser and while reading on the server. */
export const MAX_IMPORT_MB = 25;
export const MAX_IMPORT_BYTES = MAX_IMPORT_MB * 1024 * 1024;

export const IMPORT_TOO_LARGE = `This file is too large. The limit is ${MAX_IMPORT_MB} MB, so nothing was imported.`;
export const IMPORT_NOT_BACKUP = 'This isn’t an izipply backup or export. Choose a backup from Downloads, in jobfill-backups, or a jobfill-jobs file.';
export const IMPORT_INVALID_JSON = 'This file isn’t valid JSON, so nothing was imported.';
export const IMPORT_FAILED = 'The file couldn’t be imported. Check your connection and try again.';
