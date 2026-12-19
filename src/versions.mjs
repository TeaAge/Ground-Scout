import packageMetadata from '../package.json' with { type: 'json' };

export const VERSION = packageMetadata.version;
// Increment when stored economic projections need rebuilding. Raw events remain immutable.
export const NORMALIZATION_VERSION = 9;
