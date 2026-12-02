import type { TranslationResources } from "../resources";

import common from "../fr/common.json";
import conversion from "../fr/conversion.json";
import epub from "../fr/epub.json";
import pdf from "../fr/pdf.json";
import mobile from "../fr/mobile.json";
import auth from "../fr/auth.json";
import dashboard from "../fr/dashboard.json";
import dialogs from "../fr/dialogs.json";
import library from "../fr/library.json";
import reading from "../fr/reading.json";
import navigation from "../fr/navigation.json";
import tabs from "../fr/tabs.json";
import settings from "../fr/settings.json";
import friends from "../fr/friends.json";
import learning from "../fr/learning.json";
import sync from "../fr/sync.json";
import notes from "../fr/notes.json";

/**
 * `fr` translation, loaded on demand (see `../loaders.ts`). The type
 * annotation makes the build fail if a key from `en` is missing here.
 */
const resources: TranslationResources = {
  common,
  conversion,
  epub,
  pdf,
  mobile,
  auth,
  dashboard,
  dialogs,
  library,
  reading,
  navigation,
  tabs,
  settings,
  friends,
  learning,
  sync,
  notes,
};

export default resources;
