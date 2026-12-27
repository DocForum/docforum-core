// Types for scripts/check-i18n-catalogues.mjs, used by its unit tests.
export function readErrorCodes(source: string): string[];
export function messageArguments(message: string, locale: string): string[];
export function checkCatalogues(options: { messagesDir: string; errorCatalogueFile: string }): string[];
