import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { readApplicationSource } from "./helpers/application-source.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

function readProjectFile(name) {
  return name === "app.js" ? readApplicationSource() : readFileSync(resolve(root, name), "utf8");
}

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${name} should exist`);

  const bodyStart = source.indexOf("{", start);
  assert.notEqual(bodyStart, -1, `${name} should have a body`);

  let depth = 0;
  for (let index = bodyStart; index < source.length; index += 1) {
    const char = source[index];
    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(bodyStart + 1, index);
      }
    }
  }

  assert.fail(`${name} body should close`);
}

test("category controls use select plus custom category inputs without datalist suggestions", () => {
  const html = readProjectFile("index.html");
  const app = readProjectFile("app.js");

  assert.doesNotMatch(html, /\blist="categorySuggestions"/);
  assert.doesNotMatch(html, /<datalist\b/i);
  assert.doesNotMatch(html, /\bcategorySuggestions\b/);
  assert.doesNotMatch(app, /\bcategorySuggestions\b/);
  assert.doesNotMatch(app, /\brenderSuggestions\b/);
  assert.match(html, /<select[^>]+id="categorySelect"[^>]+name="categorySelect"/);
  assert.match(html, /<input[^>]+id="categoryCustomInput"[^>]+name="categoryCustom"/);
  assert.match(html, /<select[^>]+id="smartCategorySelect"[^>]+name="categorySelect"/);
  assert.match(html, /<input[^>]+id="smartCategoryCustomInput"[^>]+name="categoryCustom"/);
  assert.match(html, /value="__new__"/);
  assert.match(app, /\bpopulateCategorySelects\b/);
  assert.match(app, /\bgetSelectedCategory\b/);
});

test("category manager can remove only the empty default uncategorized bucket", () => {
  const app = readProjectFile("app.js");
  const renderBody = extractFunction(app, "renderManagerList");
  const itemBody = extractFunction(app, "createManagerItem");
  const deleteBody = extractFunction(app, "deleteTaxonomy");
  const taxonomyBody = extractFunction(app, "buildTaxonomy");

  assert.doesNotMatch(renderBody, /getManageableTaxonomyNames/);
  assert.doesNotMatch(app, /\bfunction getManageableTaxonomyNames\b/);
  assert.doesNotMatch(taxonomyBody, /filterEmptyUncategorizedCategory/);
  assert.doesNotMatch(app, /\bfunction filterEmptyUncategorizedCategory\b/);
  assert.match(itemBody, /name === UNCATEGORIZED && count > 0/);
  assert.match(itemBody, /deleteButton\.disabled\s*=\s*true/);
  assert.match(deleteBody, /var uncategorizedCount = countCategoryAll\(name\)/);
  assert.match(deleteBody, /uncategorizedCount > 0/);
  assert.match(deleteBody, /state\.taxonomy\.categories = state\.taxonomy\.categories\.filter/);
  assert.match(deleteBody, /saveTaxonomy\(\)/);
});

test("taxonomy management is hidden and guarded outside admin mode", () => {
  const html = readProjectFile("index.html");
  const app = readProjectFile("app.js");
  const renderAdminBody = extractFunction(app, "renderAdminMode");
  const openBody = extractFunction(app, "openManageDialog");
  const submitBody = extractFunction(app, "handleTaxonomySubmit");
  const renameBody = extractFunction(app, "renameTaxonomy");
  const deleteBody = extractFunction(app, "deleteTaxonomy");
  const rebuildBody = extractFunction(app, "rebuildTaxonomy");
  const resetBody = extractFunction(app, "resetAdminOnlyFilters");

  assert.match(html, /<button class="button subtle admin-only-control" id="openManageDialog" type="button" hidden>/);
  assert.match(html, /<button class="text-button admin-only-control" id="manageCategoriesButton" type="button" hidden>/);
  assert.match(html, /<button class="text-button admin-only-control" id="manageTagsButton" type="button" hidden>/);
  assert.match(app, /\bfunction requireTaxonomyAdmin\b/);
  assert.match(openBody, /requireTaxonomyAdmin\(\)/);
  assert.match(submitBody, /requireTaxonomyAdmin\(\)/);
  assert.match(renameBody, /requireTaxonomyAdmin\(\)/);
  assert.match(deleteBody, /requireTaxonomyAdmin\(\)/);
  assert.match(renderAdminBody, /openManageDialog[\s\S]*hidden = !enabled/);
  assert.match(renderAdminBody, /manageCategoriesButton[\s\S]*hidden = !enabled/);
  assert.match(renderAdminBody, /manageTagsButton[\s\S]*hidden = !enabled/);
  assert.match(app, /var initialAdminToken = loadAdminToken\(\)/);
  assert.match(app, /taxonomy:\s*buildTaxonomy\(initialLinks,\s*initialAdminToken \? loadTaxonomy\(\) : null\)/);
  assert.match(rebuildBody, /state\.adminToken \? loadTaxonomy\(\) : null/);
  assert.match(resetBody, /resetUnavailableTaxonomyFilters\(\)/);
});

test("edit dialog exposes delete and markdown note controls without R2 upload UI", () => {
  const html = readProjectFile("index.html");
  const app = readProjectFile("app.js");

  assert.match(html, /id="deleteLinkButton"/);
  assert.match(html, /id="noteTextarea"/);
  assert.match(html, /id="importNoteButton"/);
  assert.match(html, /id="noteImportInput"/);
  assert.match(html, /class="card-note"/);
  assert.doesNotMatch(html, /id="fileUploadInput"/);
  assert.doesNotMatch(html, /id="uploadFileButton"/);
  assert.doesNotMatch(html, /id="fileList"/);
  assert.doesNotMatch(html, /class="card-files"/);
  assert.match(app, /\bhandleDialogDelete\b/);
  assert.match(app, /\bhandleNoteImport\b/);
  assert.match(app, /\brenderCardNote\b/);
  assert.doesNotMatch(app, /\bhandleFileUpload\b/);
  assert.doesNotMatch(app, /\brenderDialogFiles\b/);
});

test("link card notes render inline without a collapsed details toggle", () => {
  const app = readProjectFile("app.js");
  const body = extractFunction(app, "renderCardNote");

  assert.doesNotMatch(body, /document\.createElement\("details"\)/);
  assert.doesNotMatch(body, /查看笔记/);
  assert.match(body, /note-preview/);
  assert.match(body, /container\.append\(body\)/);
});

test("remote link edit keeps URL editable and saves by id with PUT", () => {
  const app = readProjectFile("app.js");
  const html = readProjectFile("index.html");
  const updateBody = extractFunction(app, "updateRemoteLink");
  const createCardBody = extractFunction(app, "createCard");
  const handleFormBody = extractFunction(app, "handleFormSubmit");

  assert.match(html, /id="urlChangePreview"/);
  assert.doesNotMatch(app, /url\.readOnly\s*=\s*Boolean\(editing && editing\.source === "remote"\)/);
  assert.match(app, /url\.readOnly\s*=\s*false/);
  assert.match(app, /\bupdateRemoteLink\b/);
  assert.match(app, /method:\s*"PUT"/);
  assert.match(app, /\/api\/links\/"\s*\+\s*encodeURIComponent\(link\.id\)/);
  assert.match(app, /editing && editing\.source === "remote"[\s\S]*await loadRemoteLinks\(\)/);
  assert.match(app, /\bgetDisplayUrl\b/);
  assert.match(createCardBody, /host\.textContent\s*=\s*getDisplayUrl\(link\.url\)/);
  assert.match(updateBody, /item\.id !== saved\.id/);
  assert.doesNotMatch(updateBody, /url\.toLowerCase/);
  assert.match(app, /\brenderUrlChangePreview\b/);
  assert.match(app, /\bgetFriendlyErrorMessage\b/);
  assert.match(handleFormBody, /getFriendlyErrorMessage\(error,\s*"保存失败。"\)/);
  assert.match(handleFormBody, /saved\.url/);
  assert.match(app, /source === "remote"[\s\S]*return 3/);
  assert.match(app, /source === "local"[\s\S]*return 2/);
});

test("provider settings persist while API keys default to session-only storage", () => {
  const app = readProjectFile("app.js");
  const html = readProjectFile("index.html");
  const loadBody = extractFunction(app, "loadProviderSettings");
  const saveBody = extractFunction(app, "saveProviderSettings");
  const readBody = extractFunction(app, "readProviderSettingsFromStorage");
  const writeBody = extractFunction(app, "writeProviderSettingsToStorage");
  const clearBody = extractFunction(app, "clearProviderApiKey");

  assert.match(app, /PROVIDER_SETTINGS_KEY\s*=\s*"ai-links\.provider-settings\.v1"/);
  assert.match(app, /PROVIDER_API_KEY\s*=\s*"ai-links\.provider-api-key\.v1"/);
  assert.match(html, /id="rememberProviderApiKey"/);
  assert.match(html, /id="clearProviderApiKey"/);
  assert.match(html, /id="providerPrivacyText"/);
  assert.match(html, /视觉模型服务/);
  assert.match(loadBody, /readProviderSettingsFromStorage\(localStorage\)/);
  assert.match(loadBody, /readProviderSettingsFromStorage\(sessionStorage\)/);
  assert.match(loadBody, /rememberApiKey:\s*Boolean\(localSettings\s*&&\s*localSettings\.apiKey\)/);
  assert.match(saveBody, /state\.providerSettings\.rememberApiKey/);
  assert.match(saveBody, /writeProviderSettingsToStorage\(localStorage/);
  assert.match(saveBody, /writeProviderApiKeyToStorage\(sessionStorage/);
  assert.match(saveBody, /removeProviderApiKeyFromStorage\(localStorage\)/);
  assert.match(readBody, /storage\.getItem\(PROVIDER_SETTINGS_KEY\)/);
  assert.match(readBody, /storage\.getItem\(PROVIDER_API_KEY\)/);
  assert.match(writeBody, /storage\.setItem\(\s*PROVIDER_SETTINGS_KEY/);
  assert.match(clearBody, /removeProviderApiKeyFromStorage\(localStorage\)/);
  assert.match(clearBody, /removeProviderApiKeyFromStorage\(sessionStorage\)/);
});

test("smart image import mode uploads screenshots and saves selected candidates", () => {
  const html = readProjectFile("index.html");
  const app = readProjectFile("app.js");
  const css = readProjectFile("styles.css");
  const headers = readProjectFile("_headers");
  const launcherBody = extractFunction(app, "getQuickLauncherItems");
  const candidateCardBody = extractFunction(app, "createSmartImageCandidateCard");
  const setImageBody = extractFunction(app, "setSmartImageFile");
  const requestImageBody = extractFunction(app, "postSmartImageImport");

  assert.match(headers, /img-src[^;\n]*\bblob:/);
  assert.match(headers, /Strict-Transport-Security:\s*max-age=31536000;\s*includeSubDomains/);
  assert.match(html, /id="smartUrlModeButton"/);
  assert.match(html, /id="smartImageModeButton"/);
  assert.match(html, /id="smartImageForm"/);
  assert.match(html, /id="smartImageInput"/);
  assert.match(html, /id="smartImagePasteZone"/);
  assert.match(html, /class="visually-hidden"[^>]*id="smartImageInput"|id="smartImageInput"[^>]*class="visually-hidden"/);
  assert.match(html, /accept="image\/png,image\/jpeg,image\/webp"/);
  assert.match(html, /id="smartImagePreviewName"/);
  assert.match(html, /id="smartImagePreviewInfo"/);
  assert.match(html, /id="smartImagePreviewImg"[^>]*hidden/);
  assert.match(html, /id="smartImageCandidates"/);
  assert.match(html, /id="smartImageSaveSelected"/);

  assert.match(app, /smartImageMode:\s*"url"/);
  assert.match(app, /smartImageCandidates:\s*\[\]/);
  assert.match(app, /smartImageFile:\s*null/);
  assert.match(app, /\bsetSmartImageMode\b/);
  assert.match(app, /\bsetSmartImageFile\b/);
  assert.match(app, /\bhandleSmartImagePaste\b/);
  assert.match(app, /\bhandleSmartImageDrop\b/);
  assert.match(app, /\bhandleSmartImageImport\b/);
  assert.match(app, /\boptimizeSmartImageFile\b/);
  assert.match(app, /\bSMART_IMAGE_MAX_EDGE\s*=\s*1600/);
  assert.match(setImageBody, /await\s+optimizeSmartImageFile\(file\)/);
  assert.match(setImageBody, /catch[\s\S]*optimizedFile\s*=\s*file/);
  assert.match(app, /\brenderSmartImageCandidates\b/);
  assert.match(app, /\bsaveSelectedImageCandidates\b/);
  assert.match(app, /handleSmartImageFileChange[\s\S]*setSmartImageFile\([^,]+,\s*"selected"\)/);
  assert.match(app, /handleSmartImagePaste[\s\S]*setSmartImageFile\([^,]+,\s*"pasted"\)/);
  assert.match(app, /handleSmartImageDrop[\s\S]*setSmartImageFile\([^,]+,\s*"dropped"\)/);
  assert.match(app, /smartImagePreviewImg\.onload[\s\S]*hidden\s*=\s*false/);
  assert.match(app, /smartImagePreviewImg\.onerror[\s\S]*预览加载失败/);
  assert.match(app, /\bformatFileSize\b/);
  assert.match(app, /smartImagePasteZone\.addEventListener\("click"/);
  assert.match(app, /smartImagePasteZone\.addEventListener\("drop",\s*handleSmartImageDrop/);
  assert.match(app, /smartDialog\.addEventListener\("paste",\s*handleSmartImagePaste/);
  assert.match(requestImageBody, /AbortController/);
  assert.match(requestImageBody, /setTimeout/);
  assert.match(requestImageBody, /图片识别时间较长/);
  assert.match(app, /\/api\/image-import/);
  assert.match(app, /\bmarkDuplicateImageCandidates\b/);
  assert.match(app, /\bcreateCandidateCategoryControl\b/);
  assert.match(candidateCardBody, /createCandidateCategoryControl\(candidate\.category\)/);
  assert.doesNotMatch(candidateCardBody, /createCandidateField\("分类",\s*"category"/);
  assert.match(app, /\bopenSmartDialog\b[\s\S]*mode/);
  assert.match(launcherBody, /getSmartImageLauncherItem\(\)/);
  assert.match(app, /type:\s*"smart-image"/);
  assert.match(app, /item\.type\s*===\s*"smart-image"/);

  assert.match(css, /\.smart-mode-tabs/);
  assert.match(css, /\.smart-image-panel/);
  assert.match(css, /\.smart-image-paste-zone/);
  assert.match(css, /\.smart-image-paste-zone\.is-dragover/);
  assert.match(css, /\.smart-image-preview/);
  assert.match(css, /\.smart-image-preview-frame/);
  assert.match(css, /\.smart-image-preview-meta/);
  assert.match(css, /\.smart-candidate-list/);
  assert.match(css, /\.smart-candidate-card/);
});

test("home page exposes standalone note and bulk visibility controls", () => {
  const html = readProjectFile("index.html");
  const app = readProjectFile("app.js");

  assert.match(html, /id="openNoteDialog"/);
  assert.match(html, /id="noteDialog"/);
  assert.match(html, /id="bulkBar"/);
  assert.match(html, /id="selectAllVisible"/);
  assert.match(html, /id="bulkSetPublic"/);
  assert.match(html, /id="bulkSetPrivate"/);
  assert.match(html, /id="noteCardTemplate"/);
  assert.match(html, /class="bulk-select"/);
  assert.match(app, /\bfetchNotesPage\b/);
  assert.match(app, /\brenderNoteCard\b/);
  assert.match(app, /\bhandleBulkVisibility\b/);
  assert.match(app, /\/api\/visibility/);
});

test("backup export/import and duplicate manager controls are wired", () => {
  const html = readProjectFile("index.html");
  const app = readProjectFile("app.js");
  const css = readProjectFile("styles.css");
  const exportBody = extractFunction(app, "exportLinks");
  const importBody = extractFunction(app, "importLinks");

  assert.match(html, /id="backupButton"/);
  assert.match(html, /id="duplicateManagerList"/);
  assert.match(html, /id="backupImportStatus"/);
  assert.match(app, /BACKUP_FORMAT\s*=\s*"obsession-sparkbox-backup\.v1"/);
  assert.match(app, /\bexportFullBackup\b/);
  assert.match(app, /\bcreateFullBackupPayload\b/);
  assert.match(app, /\bcleanBackupLink\b/);
  assert.match(app, /\bcleanBackupNote\b/);
  assert.match(app, /\bimportFullBackup\b/);
  assert.match(app, /\brenderDuplicateManager\b/);
  assert.match(app, /\bgetDuplicateManagerItems\b/);
  assert.match(app, /ensureLazyFeature\("import-export",\s*elements\.backupButton,\s*exportFullBackup\)/);
  assert.match(importBody, /parsed\.format\s*===\s*BACKUP_FORMAT/);
  assert.match(exportBody, /cleanExportLink/);
  assert.match(app, /\bvisibility:\s*link\.visibility/);
  assert.match(app, /\bfavorite:\s*link\.favorite/);
  assert.match(app, /\bimageUrl:\s*link\.imageUrl/);
  assert.match(app, /\bfaviconUrl:\s*link\.faviconUrl/);
  assert.match(css, /\.duplicate-manager/);
  assert.match(css, /\.backup-status/);
});

test("cloud view, active filters, visibility filter, and duplicate hints are wired", () => {
  const html = readProjectFile("index.html");
  const app = readProjectFile("app.js");

  assert.match(html, /id="visibilityFilter"/);
  assert.match(html, /id="includeLocalToggle"/);
  assert.match(html, /id="activeFilters"/);
  assert.match(html, /class="duplicate-mark"/);

  assert.match(app, /\bshowLocalData\b/);
  assert.match(app, /\bvisibilityFilter\b/);
  assert.match(app, /\bremoteLinks\b/);
  assert.match(app, /\blocalLinks\b/);
  assert.match(app, /\brebuildVisibleLinks\b/);
  assert.match(app, /state\.remoteLinks\s*=\s*linkResult\.value\.items/);
  assert.doesNotMatch(app, /state\.links\s*=\s*mergeLinks\(getSeedLinks\(\),\s*remoteLinks,\s*loadLocalLinks\(\)\)/);

  const countCategoryBody = extractFunction(app, "countCategory");
  const countTagBody = extractFunction(app, "countTag");
  assert.match(countCategoryBody, /matchesQuery\(item\)/);
  assert.match(countCategoryBody, /matchesTagFilter\(item,\s*state\.tag\)/);
  assert.match(countCategoryBody, /matchesVisibilityFilter\(item\)/);
  assert.match(countTagBody, /matchesQuery\(item\)/);
  assert.match(countTagBody, /matchesCategoryFilter\(item,\s*state\.category\)/);
  assert.match(countTagBody, /matchesVisibilityFilter\(item\)/);
  assert.match(app, /\bgetDuplicateKeys\b/);
});

test("resetting admin mode removes admin-only source and visibility filters", () => {
  const app = readProjectFile("app.js");
  const resetBody = extractFunction(app, "resetAdminOnlyFilters");

  assert.match(resetBody, /state\.visibilityFilter\s*=\s*VISIBILITY_ALL/);
  assert.match(resetBody, /state\.showLocalData\s*=\s*false/);
  assert.match(resetBody, /state\.selectedItems\.clear\(\)/);
  assert.match(resetBody, /rebuildVisibleLinks\(\)/);
});

test("obsession theme, quick launcher, recent opens, random pick, and use-case controls are wired", () => {
  const html = readProjectFile("index.html");
  const app = readProjectFile("app.js");
  const css = readProjectFile("styles.css");

  assert.match(html, /SparkBox/);
  assert.match(html, /id="themeToggleButton"/);
  assert.match(html, /id="openQuickLauncher"/);
  assert.match(html, /id="randomPickButton"/);
  assert.match(html, /id="recentPanel"/);
  assert.match(html, /id="quickLauncherDialog"/);
  assert.match(html, /id="useCaseFilter"/);
  assert.match(html, /name="useCase"/);
  assert.match(html, /class="use-case-mark"/);

  assert.match(app, /\bTHEME_KEY\b/);
  assert.match(app, /\bRECENT_OPENS_KEY\b/);
  assert.match(app, /\bopenQuickLauncher\b/);
  assert.match(app, /\brenderQuickLauncher\b/);
  assert.match(app, /\brecordRecentOpen\b/);
  assert.match(app, /\bopenRandomItem\b/);
  assert.match(app, /ctrlKey \|\| event\.metaKey/);
  assert.match(app, /useCase:\s*normalizeUseCase/);
  assert.match(css, /\[data-theme="obsession"\]/);
  assert.match(css, /\.launcher-dialog/);
  assert.match(css, /\.recent-panel/);
});

test("daily radar opens as a standalone learning panel with topic search and word memory", () => {
  const html = readProjectFile("index.html");
  const app = readProjectFile("app.js");
  const css = readProjectFile("styles.css");
  const handleDailySearchBody = extractFunction(app, "handleDailySearch");

  assert.match(html, /id="openDailyRadarButton"/);
  assert.match(html, /id="dailyRadarDialog"/);
  assert.match(html, /id="dailyRadarPanel"/);
  assert.match(html, /id="dailySearchForm"/);
  assert.match(html, /id="dailyTopicInput"/);
  assert.match(html, /id="dailyTopicChips"/);
  assert.match(html, /id="dailyGithubList"/);
  assert.match(html, /id="dailyPapersList"/);
  assert.match(html, /id="dailyWordsList"/);
  assert.match(html, /id="dailyWordLevel"/);
  assert.match(html, /id="dailyChangeBatch"/);
  assert.doesNotMatch(html, /id="dailyShowAnswer"/);
  assert.doesNotMatch(html, /id="dailyWordAgain"/);
  assert.doesNotMatch(html, /id="dailyWordHard"/);
  assert.doesNotMatch(html, /id="dailyWordGood"/);
  assert.doesNotMatch(html, /id="dailyWordEasy"/);
  assert.doesNotMatch(html, /id="copyDailyWords"/);
  assert.doesNotMatch(html, /id="saveDailyWordsNote"/);
  assert.match(html, /来自 GitHub Search/);
  assert.match(html, /优先搜索 arXiv/);
  assert.match(html, /每组 10 个词/);
  assert.ok(html.indexOf('id="dailyRadarDialog"') < html.indexOf('id="dailyRadarPanel"'));

  assert.doesNotMatch(app, /DAILY_WORD_MEMORY_KEY|dailyWordMemory|loadDailyWordMemory|saveDailyWordMemory/);
  assert.match(app, /DAILY_WORD_SESSION_KEY\s*=\s*"sparkbox\.word-session\.v1"/);
  assert.match(app, /DAILY_WORD_LEVEL_KEY\s*=\s*"sparkbox\.word-level\.v1"/);
  assert.match(app, /WORD_SESSION_SIZE\s*=\s*10/);
  assert.match(app, /\bopenDailyRadar\b/);
  assert.match(app, /\bhandleDailySearch\b/);
  assert.match(app, /\bnormalizeDailyTopicInput\b/);
  assert.match(app, /\bloadDailyRadar\b/);
  assert.match(app, /params\.set\("topic"/);
  assert.match(app, /\brenderDailyRadar\b/);
  assert.match(app, /\bensureDailyWordSession\b/);
  assert.match(app, /\bgetRadarIntroText\b/);
  assert.match(app, /\bgetRadarReasonText\b/);
  assert.match(app, /\bgetUniqueDailyWordPool\b/);
  assert.match(app, /\bgetExpectedWordSessionSize\b/);
  assert.match(app, /\bnormalizeWordBatchOffset\b/);
  assert.match(app, /\bchangeDailyWordBatch\b/);
  assert.match(app, /session\.words\.length\s*===\s*expectedSessionSize/);
  assert.match(app, /当前词库不足 10 个，正在刷新词库/);
  assert.match(app, /await loadDailyRadar\(Boolean\(state\.adminToken\)\)/);
  assert.match(handleDailySearchBody, /loadDailyRadar\(false\)/);
  assert.match(app, /elements\.dailyRefreshButton\.addEventListener\("click",\s*refreshDailyRadar\)/);
  assert.doesNotMatch(app, /\brateDailyWord\b/);
  assert.match(app, /introZh:\s*String\(item\.introZh/);
  assert.match(app, /reasonZh:\s*String\(item\.reasonZh/);
  assert.match(app, /originalSummary:\s*String\(item\.originalSummary/);
  assert.match(app, /class="radar-intro"/);
  assert.match(app, /class="radar-reason"/);
  assert.match(app, /class="radar-original"/);
  assert.match(app, /\brenderOriginalSummary\b/);
  assert.doesNotMatch(app, /暂无中文介绍/);
  assert.match(app, /\bsaveDailyGithubLink\b/);
  assert.match(app, /\bsaveDailyPaperNote\b/);
  assert.match(app, /中文介绍：/);
  assert.match(app, /推荐理由：/);
  assert.match(app, /item\.type\s*===\s*"daily-radar"/);
  assert.match(app, /item\.type\s*===\s*"daily-github"/);
  assert.match(app, /item\.type\s*===\s*"daily-paper"/);
  assert.match(app, /item\.type\s*===\s*"daily-word"/);
  assert.doesNotMatch(app, /loadDailyRadar\(\);\s*\}\)\(\);/);

  assert.match(css, /\.daily-radar-dialog/);
  assert.match(css, /\.daily-radar-panel/);
  assert.match(css, /\.daily-radar-intro/);
  assert.match(css, /\.daily-search-form/);
  assert.match(css, /\.daily-radar-grid/);
  assert.match(css, /\.daily-radar-card/);
  assert.match(css, /\.radar-intro/);
  assert.match(css, /\.radar-reason/);
  assert.match(css, /\.radar-original/);
  assert.match(css, /\.word-simple-list/);
  assert.match(css, /\.word-simple-card/);
  assert.doesNotMatch(css, /\.word-rating-actions/);
});

test("toolbox panel, local tools, launcher integration, and private-note save are wired", () => {
  const html = readProjectFile("index.html");
  const app = readProjectFile("app.js");
  const css = readProjectFile("styles.css");

  assert.match(html, /id="openToolboxButton"/);
  assert.doesNotMatch(html, /id="toolboxPanel"/);
  assert.doesNotMatch(html, /id="toolboxGrid"/);
  assert.match(html, /id="toolboxDialog"/);
  assert.match(html, /id="toolboxDialogTitle"/);
  assert.match(html, /id="toolboxDialogBody"/);

  assert.match(app, /TOOLBOX_RECENT_TOOLS_KEY\s*=\s*"toolbox\.recent-tools\.v1"/);
  assert.match(app, /TOOLBOX_DAILY_CHECKLIST_KEY\s*=\s*"toolbox\.daily-checklist\.v1"/);
  assert.match(app, /TOOLBOX_TIMER_SETTINGS_KEY\s*=\s*"toolbox\.timer-settings\.v1"/);
  assert.match(app, /\bTOOLBOX_TOOLS\b/);
  assert.match(app, /id:\s*"text-cleaner"/);
  assert.match(app, /id:\s*"json-formatter"/);
  assert.match(app, /id:\s*"url-tool"/);
  assert.match(app, /id:\s*"password-generator"/);
  assert.match(app, /id:\s*"focus-timer"/);
  assert.match(app, /id:\s*"daily-checklist"/);
  assert.match(app, /\bopenToolboxPanel\b/);
  assert.match(app, /\brenderToolboxPanel\b/);
  assert.match(app, /\bopenToolboxTool\b/);
  assert.match(app, /\brenderToolboxDialog\b/);
  assert.match(app, /id="toolboxBackButton"/);
  assert.match(app, /返回百宝箱/);
  assert.match(app, /elements\.openToolboxButton\.addEventListener\("click",[\s\S]*openToolboxPanel\(\)/);
  assert.match(app, /\bsaveToolResultAsPrivateNote\b/);
  assert.match(app, /\brecordToolOpen\b/);
  assert.match(app, /\bgetQuickLauncherItems\b/);
  assert.match(app, /item\.type\s*===\s*"tool"/);
  assert.match(app, /\bsaveRemoteNote\b/);

  assert.doesNotMatch(css, /\.toolbox-panel/);
  assert.match(css, /\.toolbox-home/);
  assert.match(css, /\.toolbox-dialog-nav/);
  assert.match(css, /\.toolbox-grid/);
  assert.match(css, /\.tool-card/);
  assert.match(css, /\.toolbox-dialog/);
  assert.match(css, /\.tool-workbench/);
  assert.match(css, /\.checklist-item/);
});

test("export uses a tidy Obsession share JSON while import stays backward compatible", () => {
  const app = readProjectFile("app.js");
  const html = readProjectFile("index.html");
  const exportBody = extractFunction(app, "exportLinks");
  const shareBody = extractFunction(app, "createShareExportPayload");
  const cleanBody = extractFunction(app, "cleanExportLink");
  const importBody = extractFunction(app, "importLinks");

  assert.match(html, /id="exportMode"/);
  assert.match(html, /value="share"/);
  assert.match(html, /value="backup"/);
  assert.match(app, /\bEXPORT_MODE_SHARE\b/);
  assert.match(app, /\bEXPORT_MODE_BACKUP\b/);
  assert.match(app, /SHARE_FORMAT\s*=\s*"obsession-bookmarks-share\.v1"/);
  assert.match(exportBody, /getExportMode\(\)\s*===\s*EXPORT_MODE_BACKUP/);
  assert.match(exportBody, /sparkbox-bookmarks-/);
  assert.doesNotMatch(exportBody, /ai-links-/);
  assert.match(app, /\bcreateShareExportPayload\b/);
  assert.match(app, /\bcreateBackupExportPayload\b/);
  assert.match(app, /\bcleanBackupLink\b/);
  assert.match(app, /\bcleanBackupNote\b/);

  assert.match(shareBody, /format:\s*SHARE_FORMAT/);
  assert.match(shareBody, /name:\s*"Obsession AI 收藏清单"/);
  assert.match(shareBody, /exportedAt:\s*new Date\(\)\.toISOString\(\)/);
  assert.match(shareBody, /count:\s*bookmarks\.length/);
  assert.match(shareBody, /bookmarks:\s*bookmarks/);
  assert.match(cleanBody, /title:\s*link\.title/);
  assert.match(cleanBody, /url:\s*link\.url/);
  assert.match(cleanBody, /category:\s*link\.category/);
  assert.match(cleanBody, /if\s*\(Array\.isArray\(link\.tags\)/);
  assert.match(cleanBody, /if\s*\(link\.description\)/);
  assert.match(cleanBody, /if\s*\(link\.note\)/);
  assert.match(cleanBody, /if\s*\(link\.useCase\)/);
  assert.doesNotMatch(cleanBody, /\bvisibility\b/);
  assert.doesNotMatch(cleanBody, /\bfavorite\b/);
  assert.doesNotMatch(cleanBody, /\bimageUrl\b/);
  assert.doesNotMatch(cleanBody, /\bfaviconUrl\b/);

  assert.match(importBody, /\bisBackupImportPayload\(parsed\)/);
  assert.match(app, /\bgetShareImportLinks\b/);
  assert.match(app, /parsed\.bookmarks/);
  assert.match(app, /\bimportBackupPayload\b/);
  assert.match(app, /\bimportShareLinks\b/);
});

test("duplicate manager is available to admins and renders duplicate groups", () => {
  const html = readProjectFile("index.html");
  const app = readProjectFile("app.js");
  const css = readProjectFile("styles.css");

  assert.match(html, /id="openDuplicatesDialog"/);
  assert.match(html, /id="duplicatesDialog"/);
  assert.match(html, /id="duplicatesDialogBody"/);
  assert.match(app, /openDuplicatesDialog/);
  assert.match(app, /renderDuplicatesDialog/);
  assert.match(app, /getDuplicateGroups/);
  assert.match(app, /renderDuplicateGroup/);
  assert.match(app, /elements\.openDuplicatesDialog\.hidden\s*=\s*!state\.adminToken/);
  assert.match(app, /elements\.openDuplicatesDialog\.addEventListener\("click",\s*openDuplicatesDialog\)/);
  assert.match(css, /\.duplicate-groups/);
  assert.match(css, /\.duplicate-group/);
  assert.match(css, /\.duplicate-row/);
});

test("second batch UX, backup safety, and installability controls are wired", () => {
  const html = readProjectFile("index.html");
  const app = readProjectFile("app.js");
  const css = readProjectFile("styles.css");
  const pkg = JSON.parse(readProjectFile("package.json"));
  const importBackupBody = extractFunction(app, "importBackupPayload");
  const launcherBody = extractFunction(app, "getQuickLauncherItems");

  assert.match(html, /<meta name="description"/);
  assert.match(html, /<meta name="theme-color"/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /rel="manifest"/);
  assert.match(html, /id="topbarMoreMenu"/);
  assert.match(html, /class="control-primary-row"/);
  assert.match(html, /class="control-view-row"/);
  assert.match(html, /id="densityToggleButton"/);
  assert.match(html, /id="savedViewSelect"/);
  assert.match(html, /id="saveFilterViewButton"/);
  assert.match(html, /id="backupPreviewDialog"/);
  assert.match(html, /id="backupPreviewBody"/);
  assert.match(html, /id="confirmBackupImport"/);
  assert.match(html, /id="adminHealthPanel"/);
  assert.match(html, /id="deletedUndoList"/);

  assert.match(app, /RESULT_DENSITY_KEY\s*=\s*"sparkbox\.result-density\.v1"/);
  assert.match(app, /SAVED_FILTER_VIEWS_KEY\s*=\s*"sparkbox\.saved-filter-views\.v1"/);
  assert.match(app, /DELETED_ITEMS_KEY\s*=\s*"sparkbox\.deleted-items\.v1"/);
  assert.match(app, /\bshowBackupImportPreview\b/);
  assert.match(app, /\bbuildBackupImportPlan\b/);
  assert.match(app, /\brenderBackupImportPreview\b/);
  assert.match(app, /\bconfirmBackupImport\b/);
  assert.match(importBackupBody, /buildBackupImportPlan\(parsed\)/);
  assert.match(importBackupBody, /plan\.conflicts/);
  assert.match(app, /\brenderAdminHealth\b/);
  assert.match(app, /\brenderDeletedItems\b/);
  assert.match(app, /\bundoDeletedItem\b/);
  assert.match(app, /\bmergeDuplicateGroup\b/);
  assert.match(app, /\btoggleResultDensity\b/);
  assert.match(app, /\bsaveCurrentFilterView\b/);
  assert.match(app, /\bapplySavedFilterView\b/);
  assert.match(app, /topbarMoreMenu:\s*document\.getElementById\("topbarMoreMenu"\)/);
  assert.match(app, /\bcloseTopbarMoreMenu\b/);
  assert.match(app, /\bsyncTopbarMoreMenuState\b/);
  assert.match(app, /\bbindTopbarMoreMenu\b/);
  assert.match(app, /document\.addEventListener\("click",\s*handleTopbarMoreOutsideClick/);
  assert.match(app, /document\.addEventListener\("keydown",\s*handleTopbarMoreKeydown/);
  assert.match(app, /event\.key === "Escape"/);
  assert.match(app, /event\.target\.closest\("select,\s*option,\s*label\.export-mode"\)/);
  assert.match(launcherBody, /toCategoryLauncherItems\(\)/);
  assert.match(launcherBody, /toTagLauncherItems\(\)/);

  assert.match(css, /\.topbar-more/);
  assert.match(css, /\.topbar-more\.is-open summary/);
  assert.match(css, /\.control-primary-row/);
  assert.match(css, /\.control-view-row/);
  assert.match(css, /\.link-grid\.is-compact/);
  assert.match(css, /\.backup-preview/);
  assert.match(css, /\.admin-health/);
  assert.match(css, /\.saved-view-controls/);

  assert.equal(pkg.scripts.test, "node --test tests/*.test.mjs");
  assert.match(pkg.scripts.check, /node --check app\.js/);
  assert.equal(pkg.scripts.build, "node scripts/build.mjs");
  assert.equal(pkg.scripts["sync:dist"], undefined);
});

test("third batch management polish uses in-app dialogs and daily topic history", () => {
  const html = readProjectFile("index.html");
  const app = readProjectFile("app.js");
  const css = readProjectFile("styles.css");
  const saveViewBody = extractFunction(app, "saveCurrentFilterView");
  const renameBody = extractFunction(app, "renameTaxonomy");
  const deleteTaxonomyBody = extractFunction(app, "deleteTaxonomy");
  const removeLocalBody = extractFunction(app, "removeLocalLink");
  const removeRemoteBody = extractFunction(app, "removeRemoteLink");
  const removeNoteBody = extractFunction(app, "removeRemoteNote");
  const rememberBody = extractFunction(app, "rememberDeletedItem");
  const backupPreviewBody = extractFunction(app, "renderBackupImportPreview");
  const adminHealthBody = extractFunction(app, "renderAdminHealth");
  const openItemBody = extractFunction(app, "openItem");

  assert.match(html, /id="adminStatusBar"/);
  assert.match(html, /id="actionDialog"/);
  assert.match(html, /id="actionDialogInput"/);
  assert.match(html, /id="actionDialogConfirm"/);
  assert.match(html, /id="dailyTopicHistory"/);
  assert.match(app, /DAILY_TOPIC_HISTORY_KEY\s*=\s*"sparkbox\.daily-topic-history\.v1"/);
  assert.match(app, /actionDialogResolve/);
  assert.match(app, /\bopenActionDialog\b/);
  assert.match(app, /\bconfirmActionDialog\b/);
  assert.match(app, /\bpromptActionDialog\b/);
  assert.match(app, /\brenderAdminStatusBar\b/);
  assert.match(app, /\brecordDailyTopicHistory\b/);
  assert.match(app, /\brenderDailyTopicHistory\b/);
  assert.doesNotMatch(saveViewBody, /window\.prompt/);
  assert.doesNotMatch(renameBody, /window\.prompt/);
  assert.doesNotMatch(deleteTaxonomyBody, /window\.confirm/);
  assert.doesNotMatch(removeLocalBody, /window\.confirm/);
  assert.doesNotMatch(removeRemoteBody, /window\.confirm/);
  assert.doesNotMatch(removeNoteBody, /window\.confirm/);
  assert.match(saveViewBody, /promptActionDialog/);
  assert.match(renameBody, /promptActionDialog/);
  assert.match(deleteTaxonomyBody, /confirmActionDialog/);
  assert.match(removeRemoteBody, /confirmActionDialog/);
  assert.match(removeNoteBody, /confirmActionDialog/);
  assert.match(rememberBody, /snapshot\.url\s*=\s*item\.url/);
  assert.match(rememberBody, /snapshot\.visibility\s*=\s*item\.visibility/);
  assert.match(rememberBody, /snapshot\.deletedFrom\s*=\s*"cloud"/);
  assert.match(adminHealthBody, /isBackupStale/);
  assert.match(adminHealthBody, /getProviderHealthSummary/);
  assert.match(app, /\bfunction getProviderHealthSummary\b/);
  assert.doesNotMatch(app, /window\.alert/);
  assert.match(openItemBody, /openActionDialog/);
  assert.match(openItemBody, /showCancel:\s*false/);
  assert.match(css, /\.action-dialog-message[\s\S]*white-space:\s*pre-wrap/);
  assert.doesNotMatch(adminHealthBody, /apiKey/);
  assert.match(backupPreviewBody, /backup-preview-groups/);
  assert.match(backupPreviewBody, /renderBackupPreviewGroup/);
  assert.match(css, /\.admin-status-bar/);
  assert.match(css, /\.action-dialog/);
  assert.match(css, /\.daily-topic-history/);
  assert.match(css, /\.backup-preview-groups/);
});
test("static asset versioning and browser smoke test entry are wired", () => {
  const html = readProjectFile("index.html");
  const pkg = JSON.parse(readProjectFile("package.json"));

  assert.doesNotMatch(html, /20260705-uncategorized/);
  assert.match(html, /<script type="module" src="src\/main\.js"><\/script>/);
  assert.match(html, /property="og:site_name"/);
  assert.match(html, /name="twitter:card"/);
  assert.equal(pkg.scripts["test:smoke"], "node --test tests/smoke.playwright.mjs");
});

test("backup import detects internal conflicts and exposes failed-item retry", () => {
  const html = readProjectFile("index.html");
  const app = readProjectFile("app.js");
  const planBody = extractFunction(app, "buildBackupImportPlan");
  const importBody = extractFunction(app, "importBackupPayload");
  const executeBody = extractFunction(app, "executeBackupImportEntries");
  const retryBody = extractFunction(app, "retryFailedBackupImport");

  assert.match(html, /id="retryBackupImport"/);
  assert.match(app, /failedBackupImport:\s*null/);
  assert.match(planBody, /incomingLinkIds/);
  assert.match(planBody, /incomingLinkUrls/);
  assert.match(planBody, /incomingNoteIds/);
  assert.match(planBody, /incomingNoteKeys/);
  assert.match(planBody, /incomingLinkIds\.has|incomingLinkUrls\.has/);
  assert.match(importBody, /executeBackupImportEntries/);
  assert.match(executeBody, /try[\s\S]*catch/);
  assert.match(executeBody, /failures\.push/);
  assert.match(executeBody, /successes\.push/);
  assert.match(retryBody, /state\.failedBackupImport/);
  assert.match(retryBody, /executeBackupImportEntries/);
  assert.match(app, /if\s*\(!result\.failures\.length\)[\s\S]*saveLastBackupAt\(\)/);
  assert.doesNotMatch(importBody, /return;\s*var links\s*=/);
});

test("cloud links and notes load concurrently and preserve partial success", () => {
  const app = readProjectFile("app.js");
  const loadBody = extractFunction(app, "loadRemoteLinks");

  assert.match(loadBody, /Promise\.allSettled/);
  assert.match(loadBody, /fetchLinksPage\(requestOptions,\s*null\)/);
  assert.match(loadBody, /fetchNotesPage\(requestOptions,\s*null\)/);
  assert.match(loadBody, /linkResult\.status\s*===\s*"fulfilled"/);
  assert.match(loadBody, /noteResult\.status\s*===\s*"fulfilled"/);
  assert.doesNotMatch(loadBody, /state\.remoteLinks\s*=\s*\[\][\s\S]*state\.notes\s*=\s*\[\]/);
});

test("remote lists load the first page fast and finish remaining pages in background", () => {
  const app = readProjectFile("app.js");

  assert.match(app, /INITIAL_PAGE_LIMIT\s*=\s*100/);
  const linksPage = extractFunction(app, "fetchLinksPage");
  assert.match(linksPage, /buildPageUrl\("\/api\/links",\s*token\)/);
  assert.match(linksPage, /nextCursor/);
  const notesPage = extractFunction(app, "fetchNotesPage");
  assert.match(notesPage, /buildPageUrl\("\/api\/notes",\s*token\)/);
  assert.match(notesPage, /nextCursor/);

  const remaining = extractFunction(app, "loadRemainingRemote");
  assert.match(remaining, /state\.remoteLoadGeneration/);
  assert.match(remaining, /hasPageToken\(linksCursor\)/);
  assert.match(remaining, /appendRemotePage\(state\.remoteLinks/);
  assert.match(remaining, /appendRemotePage\(state\.notes/);
  assert.match(remaining, /rebuildVisibleLinks/);
  assert.match(remaining, /rebuildTaxonomy/);

  const ensure = extractFunction(app, "ensureRemoteComplete");
  assert.match(ensure, /state\.remoteFullLoad/);

  const exportBody = extractFunction(app, "exportLinks");
  assert.match(exportBody, /ensureRemoteComplete/);
  const backupBody = extractFunction(app, "exportFullBackup");
  assert.match(backupBody, /ensureRemoteComplete/);
});

test("public cloud data is cached locally for offline reading", () => {
  const app = readProjectFile("app.js");
  const html = readProjectFile("index.html");

  const save = extractFunction(app, "saveCloudSnapshot");
  assert.match(save, /VISIBILITY_PRIVATE/);
  assert.match(save, /localStorage\.setItem\(\s*CLOUD_CACHE_KEY/);

  const loadBody = extractFunction(app, "loadRemoteLinks");
  assert.match(loadBody, /loadCloudSnapshot\(\)/);
  assert.match(loadBody, /offlineCacheMode = true/);

  const notice = extractFunction(app, "renderOfflineNotice");
  assert.match(notice, /offlineCacheMode/);
  assert.match(notice, /hidden = false/);
  assert.match(app, /renderOfflineNotice\(\)/);
  assert.match(html, /id="offlineNotice"/);
});

test("qr tool uses a vendored library and renders to canvas", () => {
  const app = readProjectFile("app.js");
  const html = readProjectFile("index.html");
  const worker = readProjectFile("service-worker.js");
  const lib = readProjectFile("qrcode-generator.js");
  const build = readProjectFile("scripts/build.mjs");
  const qrModule = readProjectFile("src/toolbox/qr.js");

  assert.match(lib, /MIT license/);
  assert.doesNotMatch(html, /<script[^>]+src="qrcode-generator\.js"/);
  assert.doesNotMatch(worker, /PRECACHE_URLS[\s\S]*\/qrcode-generator\.js/);
  assert.match(worker, /\/src\/core\/runtime\.js/);
  assert.match(build, /qrcode-generator\.js/);
  assert.match(qrModule, /import\("\.\.\/\.\.\/qrcode-generator\.js"\)/);
  assert.match(qrModule, /import\("\.\.\/\.\.\/jsQR\.js"\)/);

  assert.match(app, /id: "qr-generator"/);
  const dispatchBody = extractFunction(app, "renderToolboxDialog");
  assert.match(dispatchBody, /ensureLazyFeature\("qr",\s*elements\.toolboxDialogBody,\s*function \(\)/);
  assert.match(dispatchBody, /module\.loadQrLibraries\(\)/);

  const matrix = extractFunction(app, "buildQrMatrix");
  assert.match(matrix, /stringToBytesFuncs\["UTF-8"\]/);
  const draw = extractFunction(app, "drawQrToCanvas");
  assert.match(draw, /getContext\("2d"\)/);
  const qrTool = extractFunction(app, "renderQrGeneratorTool");
  assert.match(qrTool, /toolQrInput/);
  assert.doesNotMatch(qrTool, /https?:\/\/(unpkg|cdn|jsdelivr)/);

  assert.match(html, /id="qrDialog"/);
  assert.match(html, /id="qrCanvas"/);
  assert.match(html, /class="qr-button"/);
  const cardBody = extractFunction(app, "createCard");
  assert.match(cardBody, /openQrDialog\(link\.title,\s*link\.url\)/);
});

test("countdown tool persists locally with yearly repeat support", () => {
  const app = readProjectFile("app.js");

  assert.match(app, /TOOLBOX_COUNTDOWNS_KEY\s*=\s*"toolbox\.countdowns\.v1"/);
  assert.match(app, /id: "countdown-days"/);
  const dispatchBody = extractFunction(app, "renderToolboxDialog");
  assert.match(dispatchBody, /renderCountdownDaysTool\(\)/);

  const loadBody = extractFunction(app, "loadToolCountdowns");
  assert.match(loadBody, /TOOLBOX_COUNTDOWNS_KEY/);
  const nextDate = extractFunction(app, "getNextCountdownDate");
  assert.match(nextDate, /repeatYearly/);
  const daysBody = extractFunction(app, "getCountdownDaysLeft");
  assert.match(daysBody, /86400000/);
  const toolBody = extractFunction(app, "renderCountdownDaysTool");
  assert.match(toolBody, /toolCountdownForm/);
  assert.match(toolBody, /toolCountdownYearly/);
  assert.match(toolBody, /saveToolCountdowns\(\)/);
});

test("markdown notes render through a vendored safe renderer", () => {
  const app = readProjectFile("app.js");
  const html = readProjectFile("index.html");
  const worker = readProjectFile("service-worker.js");
  const build = readProjectFile("scripts/build.mjs");

  assert.match(html, /<script src="markdown\.js"><\/script>/);
  assert.match(worker, /\/markdown\.js/);
  assert.match(worker, /\/src\/core\/markdown\.js/);
  assert.match(build, /markdown\.js/);
  assert.match(html, /<div class="action-dialog-message" id="actionDialogMessage"><\/div>/);

  const dialogBody = extractFunction(app, "openActionDialog");
  assert.match(dialogBody, /window\.setMarkdown\(/);
  assert.match(dialogBody, /markdown-body/);

  const sharedBody = extractFunction(app, "handleSharedPayload");
  assert.match(sharedBody, /buildSharedNoteDraft\(sharedTitle,\s*sharedText\)/);
  assert.match(sharedBody, /prefill: true/);
  const draftBody = extractFunction(app, "buildSharedNoteDraft");
  assert.match(draftBody, /VISIBILITY_PRIVATE/);

  const noteDialogBody = extractFunction(app, "openNoteDialog");
  assert.match(noteDialogBody, /options && options\.prefill/);
  assert.match(noteDialogBody, /draft && !prefill/);

  const cardBody = extractFunction(app, "renderNoteCard");
  assert.match(cardBody, /点击查看完整笔记/);
  assert.match(cardBody, /markdown: true/);
  assert.match(cardBody, /renderMarkdownElement\(/);
});

test("second wave of toolbox tools is wired end to end", () => {
  const app = readProjectFile("app.js");
  const dispatchBody = extractFunction(app, "renderToolboxDialog");

  ["image-compress", "unit-convert", "base64-tool", "text-diff"].forEach((id) => {
    assert.match(app, new RegExp('id: "' + id + '"'));
  });
  ["renderImageCompressTool", "renderUnitConvertTool", "renderBase64Tool", "renderTextDiffTool"].forEach((fn) => {
    assert.match(dispatchBody, new RegExp(fn + "\\(\\)"));
  });

  const compress = extractFunction(app, "renderImageCompressTool");
  assert.match(compress, /canvasToBlob/);
  const convert = extractFunction(app, "convertTemperature");
  assert.match(convert, /273\.15/);
  const base64 = extractFunction(app, "renderBase64Tool");
  assert.match(base64, /TextEncoder/);
  assert.match(base64, /TextDecoder/);
  const diff = extractFunction(app, "buildLineDiff");
  assert.match(diff, /Math\.max/);
  assert.match(diff, /type: "removed"/);
});

test("word cards can speak via browser speech synthesis", () => {
  const app = readProjectFile("app.js");
  const speak = extractFunction(app, "speakWord");
  assert.match(speak, /speechSynthesis/);
  assert.match(speak, /en-US/);
  const words = extractFunction(app, "renderDailyWords");
  assert.match(words, /word-speak/);
  assert.match(words, /speakWord\(word\.word\)/);
});

test("browser bookmark export and import are wired", () => {
  const app = readProjectFile("app.js");
  const html = readProjectFile("index.html");

  assert.match(html, /<option value="bookmarks">浏览器书签<\/option>/);
  const exportBody = extractFunction(app, "exportLinks");
  assert.match(exportBody, /exportBrowserBookmarks/);
  const buildBody = extractFunction(app, "buildBookmarkExportHtml");
  assert.match(buildBody, /NETSCAPE-Bookmark-file-1/);
  assert.match(buildBody, /escapeBookmarkHtml/);

  assert.match(html, /text\/html,\.html,\.htm/);
  const importBody = extractFunction(app, "importLinks");
  assert.match(importBody, /isBookmarkHtmlFile/);
  assert.match(importBody, /importBrowserBookmarks/);
  const parseBody = extractFunction(app, "parseBrowserBookmarks");
  assert.match(parseBody, /DOMParser/);
  assert.match(parseBody, /querySelectorAll\("a\[href\]"\)/);
  const runBody = extractFunction(app, "importBrowserBookmarks");
  assert.match(runBody, /VISIBILITY_PRIVATE/);
  assert.match(runBody, /saveRemoteLink/);
});

test("reading list marks and filter work locally", () => {
  const app = readProjectFile("app.js");
  const html = readProjectFile("index.html");

  assert.match(app, /READING_LIST_KEY\s*=\s*"sparkbox\.reading-list\.v1"/);
  assert.match(html, /id="readingListFilterButton"/);
  assert.match(html, /class="later-button"/);

  const filtersBody = extractFunction(app, "matchesCurrentFilters");
  assert.match(filtersBody, /matchesReadingListFilter/);
  const loadBody = extractFunction(app, "loadReadingList");
  assert.match(loadBody, /READING_LIST_KEY/);
  const cardBody = extractFunction(app, "createCard");
  assert.match(cardBody, /toggleReadingMark\(link\.url\)/);
  const resetBody = extractFunction(app, "resetFilters");
  assert.match(resetBody, /readingListOnly = false/);
});

test("dead link checker uses the admin endpoint in batches", () => {
  const app = readProjectFile("app.js");
  const html = readProjectFile("index.html");

  assert.match(html, /id="checkLinksButton"/);
  const checkBody = extractFunction(app, "runDeadLinkCheck");
  assert.match(checkBody, /\/api\/check-links/);
  assert.match(checkBody, /ensureRemoteComplete/);
  assert.match(checkBody, /batchSize = 20/);
  assert.match(checkBody, /confirmActionDialog/);
});

test("note dialog supports voice input via speech recognition", () => {
  const app = readProjectFile("app.js");
  const html = readProjectFile("index.html");

  assert.match(html, /id="noteVoiceButton"/);
  assert.match(app, /webkitSpeechRecognition/);
  const bindBody = extractFunction(app, "bindNoteVoiceInput");
  assert.match(bindBody, /getSpeechRecognition/);
  const startBody = extractFunction(app, "startNoteVoiceInput");
  assert.match(startBody, /zh-CN/);
  assert.match(startBody, /appendVoiceText/);
  const closeBody = extractFunction(app, "closeNoteDialog");
  assert.match(closeBody, /stopNoteVoiceInput/);
});

test("radar sends admin credentials and explains cache-only public access", () => {
  const app = readProjectFile("app.js");

  const loadBody = extractFunction(app, "loadDailyRadar");
  assert.match(loadBody, /state\.adminToken \? \{ headers: adminHeaders\(\) \}/);

  const statusBody = extractFunction(app, "renderDailyStatus");
  assert.match(statusBody, /公开访问只读缓存/);
  assert.match(statusBody, /强制刷新/);
  assert.match(app, /function describeRadarSource/);
  const describeBody = extractFunction(app, "describeRadarSource");
  assert.match(describeBody, /stale/);
  assert.match(describeBody, /抓取失败/);
});

test("open counters power the most-used sort order", () => {
  const app = readProjectFile("app.js");
  const html = readProjectFile("index.html");

  assert.match(html, /<option value="opens">最常用<\/option>/);
  assert.match(app, /OPEN_COUNTS_KEY\s*=\s*"sparkbox\.open-counts\.v1"/);
  const recordBody = extractFunction(app, "recordRecentOpen");
  assert.match(recordBody, /recordOpenCount\(link\)/);
  const sortBody = extractFunction(app, "sortLinks");
  assert.match(sortBody, /state\.sort === "opens"/);
  assert.match(sortBody, /getOpenCount\(b\) - getOpenCount\(a\)/);
});

test("search results highlight matched keywords safely", () => {
  const app = readProjectFile("app.js");
  const css = readProjectFile("styles.css");

  const highlight = extractFunction(app, "applySearchHighlight");
  assert.match(highlight, /renderTextWithMarks/);
  assert.match(app, /mark\.textContent/);
  const cardBody = extractFunction(app, "createCard");
  assert.match(cardBody, /applySearchHighlight\(title/);
  assert.match(css, /^mark \{/m);
});

test("service worker updates surface a reload banner", () => {
  const app = readProjectFile("app.js");
  const html = readProjectFile("index.html");
  const worker = readProjectFile("service-worker.js");

  assert.match(worker, /SW_VERSION\s*=\s*"sparkbox-sw-/);
  assert.match(worker, /postMessage\(\{ type: "sw-updated"/);
  assert.match(html, /id="updateBanner"/);
  assert.match(html, /id="updateReloadButton"/);
  const handler = extractFunction(app, "handleServiceWorkerVersion");
  assert.match(handler, /SW_VERSION_KEY/);
  assert.match(app, /elements\.updateReloadButton\.addEventListener/);
});

test("color and regex tools are wired into the toolbox", () => {
  const app = readProjectFile("app.js");
  const dispatchBody = extractFunction(app, "renderToolboxDialog");

  ["color-tool", "regex-tool"].forEach((id) => {
    assert.match(app, new RegExp('id: "' + id + '"'));
  });
  assert.match(dispatchBody, /renderColorTool\(\)/);
  assert.match(dispatchBody, /renderRegexTool\(\)/);

  const luminance = extractFunction(app, "getRelativeLuminance");
  assert.match(luminance, /0\.2126/);
  const contrast = extractFunction(app, "getContrastRatio");
  assert.match(contrast, /lighter \+ 0\.05\) \/ \(darker \+ 0\.05\)/);
  const colorTool = extractFunction(app, "renderColorTool");
  assert.match(colorTool, /toolColorPicker/);
  assert.match(colorTool, /toolContrastRatio/);
  const regexTool = extractFunction(app, "renderRegexTool");
  assert.match(regexTool, /new RegExp\(pattern,\s*flags\)/);
  assert.match(regexTool, /regex\.lastIndex \+= 1/);
});

test("retired D1 backup entry points cannot export or upload plaintext", () => {
  const workflow = readProjectFile(".github/workflows/backup.yml");
  const legacyScript = readProjectFile("scripts/backup-to-git.sh");
  assert.match(workflow, /workflow_dispatch/);
  assert.match(workflow, /contents: read/);
  assert.doesNotMatch(workflow, /cron:|secrets\.|d1 export|git push|contents: write/);
  assert.match(workflow, /exit 1/);
  assert.doesNotMatch(legacyScript, /npm run backup|git (?:push|hash-object|commit-tree)|wrangler/);
  assert.match(legacyScript, /exit 1/);
});
test("shared JSON requests time out cleanly and preserve caller cancellation", () => {
  const app = readProjectFile("app.js");
  const requestBody = extractFunction(app, "requestJson");

  assert.match(app, /API_REQUEST_TIMEOUT_MS\s*=\s*30000/);
  assert.match(requestBody, /AbortController/);
  assert.match(requestBody, /requestOptions\.timeoutMs/);
  assert.match(requestBody, /delete requestOptions\.timeoutMs/);
  assert.match(requestBody, /externalSignal/);
  assert.match(requestBody, /addEventListener\("abort"/);
  assert.match(requestBody, /removeEventListener\("abort"/);
  assert.match(requestBody, /clearTimeout/);
  assert.match(requestBody, /error\.name === "AbortError"/);
  assert.match(requestBody, /REQUEST_TIMEOUT_MESSAGE/);
  assert.match(requestBody, /OFFLINE_MESSAGE/);
  assert.match(requestBody, /NETWORK_ERROR_MESSAGE/);
  assert.match(requestBody, /typeof navigator === "undefined"/);
  assert.match(requestBody, /isLikelyNetworkError\(error\)/);
  assert.match(app, /getRequestErrorMessage\(body, response\.status\)/);
  const networkErrHelper = extractFunction(app, "isLikelyNetworkError");
  assert.match(networkErrHelper, /TypeError/);
  assert.match(networkErrHelper, /network request failed/i);
  const friendlyErrorMessage = extractFunction(app, "getFriendlyErrorMessage");
  assert.match(friendlyErrorMessage, /error\.status === 401 \|\| error\.status === 403/);
  assert.match(friendlyErrorMessage, /管理员口令无效或已过期/);
  assert.match(app, /Number\(status\) === 429/);
  assert.match(app, /请求过于频繁，请稍后再试。/);
  assert.match(app, /Number\(status\) === 403/);
  assert.match(app, /请求被拒绝，请稍后重试。/);
  assert.match(app, /Number\(status\) >= 500/);
  assert.match(app, /D1_ERROR\|SQLITE_ERROR\|SQLITE_CONSTRAINT/);
  assert.match(app, /云端服务暂时不可用，请稍后重试。/);
  const toastBody = extractFunction(app, "showToast");
  assert.match(toastBody, /showToast\.lastMessage/);
  assert.match(toastBody, /now - \(showToast\.lastMessageAt/);
  assert.match(app, /error\.status === 401 \|\| error\.status === 403/);
});

test("auth checks treat 401 and 403 as auth failures", () => {
  const app = readProjectFile("app.js");
  const isAuthError = extractFunction(app, "isAdminAuthError");
  const friendlyErrorMessage = extractFunction(app, "getFriendlyErrorMessage");

  assert.match(isAuthError, /error\.status === 401/);
  assert.match(isAuthError, /error\.status === 403/);
  assert.match(friendlyErrorMessage, /error\.status === 401 \|\| error\.status === 403/);
});

test("cloud snapshot cache expires and clears stale copies", () => {
  const app = readProjectFile("app.js");
  const snapshotBody = extractFunction(app, "loadCloudSnapshot");

  assert.match(app, /CLOUD_CACHE_KEY\s*=/);
  assert.match(app, /CLOUD_CACHE_TTL_MS/);
  assert.match(snapshotBody, /JSON\.parse\(raw\)/);
  assert.match(snapshotBody, /var savedAt = new Date\(snapshot\.savedAt \|\| \"\"\)/);
  assert.match(snapshotBody, /var ageMs = Date\.now\(\) - Number\(savedAt\.getTime\(\)\)/);
  assert.match(snapshotBody, /ageMs > CLOUD_CACHE_TTL_MS/);
  assert.match(snapshotBody, /localStorage\.removeItem\(CLOUD_CACHE_KEY\)/);
  assert.match(snapshotBody, /return null;/);
});

test("cloud snapshot is saved only after complete remote fetch path", () => {
  const app = readProjectFile("app.js");
  const loadBody = extractFunction(app, "loadRemoteLinks");
  const remainingBody = extractFunction(app, "loadRemainingRemote");

  assert.match(loadBody, /var bothFirstPageLoaded = linkResult\.status === "fulfilled" && noteResult\.status === "fulfilled"/);
  assert.match(loadBody, /else if \(bothFirstPageLoaded\) \{\s*migrateCompletedReadingList\(\);\s*saveCloudSnapshot\(\);\s*\}/);
  assert.match(remainingBody, /var hasSyncFailure = firstPageComplete === false;/);
  assert.match(remainingBody, /hasSyncFailure = true;/);
  assert.match(
    remainingBody,
    /if \(generation === state\.remoteLoadGeneration\) \{\s*if \(hasSyncFailure\) \{\s*state\.remoteFailure = TOAST_SYNC_INTERRUPTED;\s*\} else \{\s*if \([^\n]*\) migrateCompletedReadingList\(\);\s*saveCloudSnapshot\(\);/
  );
  assert.match(remainingBody, /if \(pages\[0\]\.status === "rejected" && pages\[1\]\.status === "rejected"\) \{\s*hasSyncFailure = true;/);
});

test("cloud-related toasts use shared constants", () => {
  const app = readProjectFile("app.js");
  const loadBody = extractFunction(app, "loadRemoteLinks");
  const remainingBody = extractFunction(app, "loadRemainingRemote");

  assert.match(app, /TOAST_PARTIAL_REMOTE_UNAVAILABLE/);
  assert.match(app, /TOAST_OFFLINE_CACHE_MODE/);
  assert.match(app, /TOAST_REMOTE_FALLBACK_LOCAL/);
  assert.match(app, /TOAST_ADMIN_TOKEN_INVALID/);
  assert.match(app, /TOAST_SYNC_INTERRUPTED/);
  assert.match(loadBody, /showToast\(TOAST_ADMIN_TOKEN_INVALID\)/);
  assert.match(loadBody, /showToast\(TOAST_PARTIAL_REMOTE_UNAVAILABLE \+ failures\.join\("；"\)\)/);
  assert.match(loadBody, /showToast\(TOAST_OFFLINE_CACHE_MODE, 3600\)/);
  assert.match(loadBody, /TOAST_REMOTE_FALLBACK_LOCAL/);
  assert.match(remainingBody, /showToast\(TOAST_SYNC_INTERRUPTED\)/);
});

test("offline load uses no-cache hint when snapshot is empty", () => {
  const app = readProjectFile("app.js");
  const loadBody = extractFunction(app, "loadRemoteLinks");

  assert.match(app, /OFFLINE_NO_CACHE_MESSAGE/);
  assert.match(loadBody, /linkResult\.status === "rejected" && noteResult\.status === "rejected"/);
  assert.match(loadBody, /snapshot && \(snapshot\.links\.length \|\| snapshot\.notes\.length\)/);
  assert.match(loadBody, /state\.offlineCacheMode = true/);
  assert.match(loadBody, /state\.offlineSavedAtLabel = snapshot\.label/);
  assert.match(loadBody, /failures\.push\(OFFLINE_NO_CACHE_MESSAGE\)/);
  assert.match(loadBody, /typeof navigator === "undefined" \|\| !navigator\.onLine/);
});
