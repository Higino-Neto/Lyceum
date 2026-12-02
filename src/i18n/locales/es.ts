import type { TranslationResources } from "../resources";

import common from "../es/common.json";
import conversion from "../es/conversion.json";
import epub from "../es/epub.json";
import pdf from "../es/pdf.json";
import mobile from "../es/mobile.json";
import auth from "../es/auth.json";
import dashboard from "../es/dashboard.json";
import dialogs from "../es/dialogs.json";
import library from "../es/library.json";
import reading from "../es/reading.json";
import navigation from "../es/navigation.json";
import tabs from "../es/tabs.json";
import settings from "../es/settings.json";
import friends from "../es/friends.json";
import learning from "../es/learning.json";
import sync from "../es/sync.json";
import notes from "../es/notes.json";

/**
 * `es` translation, loaded on demand (see `../loaders.ts`). The type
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
