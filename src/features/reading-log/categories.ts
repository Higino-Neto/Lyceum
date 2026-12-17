import type { TranslationKey } from "../../i18n";
import { normalizeText } from "../library/model/search";

/**
 * Book subjects for the reading log, following the top-level headings the book
 * trade uses (BISAC/Thema). The keys are the names stored on the server; the
 * server's `categories` table decides which of them can be chosen.
 */
export const CATEGORY_GROUPS = [
  {
    id: "fiction",
    label: "reading:categories.groups.fiction",
    names: {
      fiction: "reading:categories.names.fiction",
      "literary classics": "reading:categories.names.literaryClassics",
      "short stories": "reading:categories.names.shortStories",
      poetry: "reading:categories.names.poetry",
      drama: "reading:categories.names.drama",
      fantasy: "reading:categories.names.fantasy",
      "science fiction": "reading:categories.names.scienceFiction",
      mystery: "reading:categories.names.mystery",
      thriller: "reading:categories.names.thriller",
      romance: "reading:categories.names.romance",
      horror: "reading:categories.names.horror",
      "historical fiction": "reading:categories.names.historicalFiction",
      adventure: "reading:categories.names.adventure",
      "young adult": "reading:categories.names.youngAdult",
      children: "reading:categories.names.children",
      "comics and manga": "reading:categories.names.comicsAndManga",
      humor: "reading:categories.names.humor",
    },
  },
  {
    id: "humanities",
    label: "reading:categories.groups.humanities",
    names: {
      philosophy: "reading:categories.names.philosophy",
      religion: "reading:categories.names.religion",
      history: "reading:categories.names.history",
      biography: "reading:categories.names.biography",
      essays: "reading:categories.names.essays",
      "literary criticism": "reading:categories.names.literaryCriticism",
      languages: "reading:categories.names.languages",
      linguistics: "reading:categories.names.linguistics",
      art: "reading:categories.names.art",
      design: "reading:categories.names.design",
      photography: "reading:categories.names.photography",
      music: "reading:categories.names.music",
      "film and tv": "reading:categories.names.filmAndTv",
    },
  },
  {
    id: "society",
    label: "reading:categories.groups.society",
    names: {
      psychology: "reading:categories.names.psychology",
      sociology: "reading:categories.names.sociology",
      anthropology: "reading:categories.names.anthropology",
      politics: "reading:categories.names.politics",
      law: "reading:categories.names.law",
      economics: "reading:categories.names.economics",
      business: "reading:categories.names.business",
      "personal finance": "reading:categories.names.personalFinance",
      education: "reading:categories.names.education",
      journalism: "reading:categories.names.journalism",
      "true crime": "reading:categories.names.trueCrime",
    },
  },
  {
    id: "science",
    label: "reading:categories.groups.science",
    names: {
      "popular science": "reading:categories.names.popularScience",
      math: "reading:categories.names.math",
      statistics: "reading:categories.names.statistics",
      physics: "reading:categories.names.physics",
      chemistry: "reading:categories.names.chemistry",
      biology: "reading:categories.names.biology",
      astronomy: "reading:categories.names.astronomy",
      "earth sciences": "reading:categories.names.earthSciences",
      medicine: "reading:categories.names.medicine",
      "computer science": "reading:categories.names.computerScience",
      engineering: "reading:categories.names.engineering",
      technology: "reading:categories.names.technology",
    },
  },
  {
    id: "life",
    label: "reading:categories.groups.life",
    names: {
      "self-help": "reading:categories.names.selfHelp",
      "health and fitness": "reading:categories.names.healthAndFitness",
      cooking: "reading:categories.names.cooking",
      family: "reading:categories.names.family",
      sports: "reading:categories.names.sports",
      travel: "reading:categories.names.travel",
      "crafts and hobbies": "reading:categories.names.craftsAndHobbies",
      nature: "reading:categories.names.nature",
      "home and garden": "reading:categories.names.homeAndGarden",
      games: "reading:categories.names.games",
    },
  },
  {
    id: "general",
    label: "reading:categories.groups.general",
    names: {
      textbooks: "reading:categories.names.textbooks",
      reference: "reading:categories.names.reference",
      magazines: "reading:categories.names.magazines",
      other: "reading:categories.names.other",
    },
  },
] as const satisfies ReadonlyArray<{ id: string; label: TranslationKey; names: Record<string, TranslationKey> }>;

interface NamedCategory { id: string; name: string }
export interface CategoryOption { id: string; label: string }
export interface CategoryOptionGroup { id: string; label: string; options: CategoryOption[] }
type Translate = (key: TranslationKey) => string;

const LABELS = new Map<string, TranslationKey>(CATEGORY_GROUPS.flatMap((group) => Object.entries(group.names)));
const GROUP_OF = new Map<string, string>(CATEGORY_GROUPS.flatMap((group) => Object.keys(group.names).map((name) => [name, group.id] as const)));

/** The category in the app's language; names the app does not know are shown as stored. */
export function categoryLabel(name: string | null | undefined, t: Translate): string {
  if (!name) return "";
  const key = LABELS.get(name.trim().toLowerCase());
  return key ? t(key) : name;
}

/** Categories by subject group, sorted by label; `query` also matches the stored English name. */
export function groupCategories(categories: NamedCategory[], t: Translate, query = ""): CategoryOptionGroup[] {
  const wanted = normalizeText(query).trim();
  const byGroup = new Map<string, CategoryOption[]>();
  for (const category of categories) {
    const label = categoryLabel(category.name, t);
    if (wanted && !normalizeText(label).includes(wanted) && !normalizeText(category.name).includes(wanted)) continue;
    const group = GROUP_OF.get(category.name.trim().toLowerCase()) ?? "general";
    byGroup.set(group, [...(byGroup.get(group) ?? []), { id: category.id, label }]);
  }
  return CATEGORY_GROUPS.flatMap((group) => {
    const options = byGroup.get(group.id);
    return options ? [{ id: group.id, label: t(group.label), options: options.sort((a, b) => a.label.localeCompare(b.label)) }] : [];
  });
}
