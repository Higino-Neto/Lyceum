import type { DocumentRecord } from "../../types/LibraryTypes";

export interface DocumentMetadataPatch {
  title?: string;
  author?: string;
  description?: string;
  isbn?: string;
  publisher?: string;
  publishDate?: string;
  language?: string;
  identifier?: string;
  asin?: string;
  subject?: string;
  series?: string;
  seriesIndex?: string;
  authorSort?: string;
  titleSort?: string;
  subtitle?: string;
  translator?: string;
  /** Key of one of the official subjects: where the book lives. */
  mainSubject?: string;
  /** Its name as the user reads it, which is what the file gets. */
  mainSubjectLabel?: string;
  /** 0 to 10; 0 is none. */
  rating?: number;
}

export interface DocumentMetadataRepository {
  toggleFavorite(fileHash: string): boolean;
  updateRating(fileHash: string, rating: number): void;
  updateNotes(fileHash: string, notes: string): void;
  updateMetadata(fileHash: string, patch: DocumentMetadataPatch): void;
  updateTitle(fileHash: string, title: string): void;
  updateAuthor(fileHash: string, author: string | null): void;
  getFavorites(): DocumentRecord[];
}
