import type { NoteColor } from "../../../core/notes";

export interface WallFilter {
  mine: boolean;
  color: NoteColor | null;
  tag: string | null;
}

export const NO_FILTER: WallFilter = { mine: false, color: null, tag: null };
export const countFilters = ({ mine, color, tag }: WallFilter) => Number(mine) + Number(color !== null) + Number(tag !== null);

/** Stands for the notes about the book among the names of its folded chapters. */
export const ABOUT = "@about";
