import type { TranslationResources } from "../resources";

import common from "../pt-br/common.json";
import conversion from "../pt-br/conversion.json";
import epub from "../pt-br/epub.json";
import pdf from "../pt-br/pdf.json";
import mobile from "../pt-br/mobile.json";
import auth from "../pt-br/auth.json";
import dashboard from "../pt-br/dashboard.json";
import dialogs from "../pt-br/dialogs.json";
import library from "../pt-br/library.json";
import reading from "../pt-br/reading.json";
import navigation from "../pt-br/navigation.json";
import tabs from "../pt-br/tabs.json";
import settings from "../pt-br/settings.json";
import friends from "../pt-br/friends.json";
import learning from "../pt-br/learning.json";
import sync from "../pt-br/sync.json";
import notes from "../pt-br/notes.json";

/**
 * `pt-br` translation, loaded on demand (see `../loaders.ts`). The type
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
