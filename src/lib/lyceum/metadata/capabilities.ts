/** Which book formats the metadata reader/writers support. Pure data. */

/** Formats `readBookMetadataFromFile` understands. */
export const METADATA_READABLE_FORMATS = ["pdf", "epub", "cbz", "azw3", "mobi", "azw", "prc", "docx", "fb2", "kfx"] as const;
/** Formats `writeBookMetadataToFile` can change (KFX needs the optional kfxlib bridge). */
export const METADATA_WRITABLE_FORMATS = ["pdf", "epub", "cbz", "azw3", "mobi", "azw", "prc", "docx", "fb2", "kfx"] as const;
/** Formats `setBookCoverInFile` can embed a cover in. */
export const COVER_WRITABLE_FORMATS = ["epub", "azw3", "mobi", "azw", "prc", "fb2", "kfx"] as const;
/** Formats `readBookCover` can extract a cover from. */
export const COVER_READABLE_FORMATS = ["epub", "azw3", "mobi", "azw", "prc", "fb2", "kfx", "cbz", "docx", "pdf"] as const;
