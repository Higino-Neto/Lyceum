import type { TranslationResources } from "../resources";

import common from "../de/common.json";
import conversion from "../de/conversion.json";
import epub from "../de/epub.json";
import pdf from "../de/pdf.json";
import mobile from "../de/mobile.json";
import auth from "../de/auth.json";
import dashboard from "../de/dashboard.json";
import dialogs from "../de/dialogs.json";
import library from "../de/library.json";
import reading from "../de/reading.json";
import navigation from "../de/navigation.json";
import tabs from "../de/tabs.json";
import settings from "../de/settings.json";
import friends from "../de/friends.json";
import learning from "../de/learning.json";
import sync from "../de/sync.json";
import notes from "../de/notes.json";

/**
 * `de` translation, loaded on demand (see `../loaders.ts`). The type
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
