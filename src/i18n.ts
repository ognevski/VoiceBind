import type { LocalEngineId, ModelPrecision, UiLanguage } from "./types";

export interface LocalEngineMetaText {
  title: string;
  desc: string;
  latency: string;
  badge?: string;
  badgeTone?: "recommended" | "stable" | "fast";
}

export interface TooltipText {
  title: string;
  body: string;
}

export interface Translations {
  app: {
    title: string;
    loading: string;
  };
  nav: {
    subtitle: string;
    badge: string;
    binds: string;
    catalog: string;
    liveLog: string;
    settings: string;
    speechLangTooltip: string;
    toTray: string;
    toTrayTooltip: string;
    disableAllBinds: string;
    bindsDisabled: string;
    disableAllTooltip: string;
    collapseSidebar: string;
    expandSidebar: string;
  };
  folders: {
    sectionTitle: string;
    all: string;
    addFolder: string;
    importJson: string;
    disableAllFolders: string;
    allFoldersDisabled: string;
    disableAllFoldersTooltip: string;
    searchPlaceholder: string;
    noFoldersMatch: string;
    menuTooltip: string;
    exportTooltip: string;
    editTooltip: string;
    deleteTooltip: string;
    enableTooltip: string;
    editTitle: string;
    newTitle: string;
    subtitle: string;
    nameLabel: string;
    namePlaceholder: string;
    iconUrlLabel: string;
    iconUrlHint: string;
    phase2Title: string;
    phase2Timer: string;
    phase2Infinite: string;
    phase2DurationLabel: string;
    phase2ActiveTimer: (sec: number) => string;
    phase2ActiveInfinite: string;
    addAwakeningBtn: string;
    editAwakeningBtn: string;
    activateAwakeningBtn: string;
    deactivateAwakeningBtn: string;
    awakeningModalTitle: string;
    awakeningModalSubtitle: string;
    awakeningTriggerPhraseLabel: string;
    awakeningTriggerPhrasePlaceholder: string;
    awakeningTriggerModeLabel: string;
    awakeningTriggerVoice: string;
    awakeningTriggerSound: string;
    awakeningSoundHint: string;
    awakeningExistingTrigger: (name: string) => string;
    keepBaseBindsLabel: string;
    keepBaseBindsHint: string;
    keepBaseActiveBadge: string;
    hideBaseActiveBadge: string;
    hiddenInPhase2Badge: string;
    folderDisabledBadge: string;
    addPhase2SkillBtn: string;
    phase2SkillsCount: (count: number) => string;
    awakeningNoTriggerHint: string;
    resetBtn: string;
    saveBtn: string;
    errEmptyName: string;
    errEmptyAwakeningPhrase: string;
    folderLabel: string;
    triggersPhase2Label: string;
    triggersPhase2Hint: string;
    phaseScopeLabel: string;
    scopeBoth: string;
    scopePhase1: string;
    scopePhase2: string;
    phase2PhrasesLabel: string;
    phase2PhrasesPlaceholder: string;
    phase2BadgeTrigger: string;
    phase2BadgeScope1: string;
    phase2BadgeScope2: string;
    phase2LogStart: (name: string) => string;
    phase2LogExpired: (name: string) => string;
    phase2LogReset: (name: string) => string;
  };
  catalog: {
    searchPlaceholder: string;
    sortPopular: string;
    sortNew: string;
    refreshTooltip: string;
    publishBtn: string;
    authBtn: string;
    logoutBtn: string;
    loading: string;
    emptyTitle: string;
    emptyHint: string;
    byAuthor: (name: string) => string;
    bindsStat: (count: number) => string;
    installBtn: string;
    installingBtn: string;
    installedBtn: string;
    likeTooltip: string;
    likedTooltip: string;
    dateToday: (time: string) => string;
    dateYesterday: (time: string) => string;
    deleteTooltip: string;
    installedNotice: (name: string) => string;
    deletedNotice: (name: string) => string;
    errEmptyFolderData: string;
    previewTitle: (name: string) => string;
    previewSummary: (total: number) => string;
    previewMacrosHeading: (count: number) => string;
    previewNoMacros: string;
    previewSanitizedWarning: (
      launchCount: number,
      winKeyBinds: number,
      macroSteps: number,
      emptyMacros: number
    ) => string;
    previewRemovedStepsBadge: (count: number) => string;
    previewEmptyMacroDropped: string;
    previewConfirmBtn: string;
    previewCancelBtn: string;
    loginTitle: string;
    registerTitle: string;
    authSubtitle: string;
    loginTab: string;
    registerTab: string;
    loginLabel: string;
    loginPlaceholder: string;
    usernameLabel: string;
    usernamePlaceholder: string;
    emailLabel: string;
    passwordLabel: string;
    loginSubmitBtn: string;
    registerSubmitBtn: string;
    errFillAllFields: string;
    verifyTitle: string;
    verifySentTo: (email: string) => string;
    verifyCodeLabel: string;
    verifySubmitBtn: string;
    verifyBackBtn: string;
    errInvalidCode: string;
    orDivider: string;
    discordLoginBtn: string;
    discordWaiting: string;
    discordWaitingHint: string;
    discordTimeoutErr: string;
    publishTitle: string;
    publishSubtitle: string;
    selectFolderLabel: string;
    buildNameLabel: string;
    gameLabel: string;
    descriptionLabel: string;
    descriptionPlaceholder: string;
    publishSafetyNote: string;
    publishStatsSummary: (kept: number, excludedLaunch: number, strippedSamples: number) => string;
    publishSubmitBtn: string;
    publishingBtn: string;
    errNoFolderSelected: string;
    publishFolderTooltip: string;
  };
  dock: {
    offlineEngine: (engine: LocalEngineId, precision: ModelPrecision) => string;
    deepgramHint: string;
    groqHint: string;
    soundOnlyLabel: string;
    soundOnlyHint: string;
    speechAboveGate: string;
    waitingCommand: string;
    microphoneFallback: string;
    pressListenHint: string;
    noiseGateTooltip: string;
    listening: string;
    listen: string;
  };
  binds: {
    missingModelTitle: (engineName: string, lang: string, precision: ModelPrecision) => string;
    missingModelHint: string;
    checkModels: string;
    goSettings: string;
    searchPlaceholder: string;
    filterAll: string;
    filterOnly: (lang: string) => string;
    addBind: string;
    soundBadge: string;
    soundDspBadge: string;
    samplesCount: (count: number) => string;
    holdBadge: (formatted: string) => string;
    emptyTitle: string;
    emptySearchTitle: string;
    emptyHint: string;
    forLangMode: (lang: string) => string;
    test: string;
    testTooltip: string;
    testMacroTooltip: string;
    testLaunchTooltip: string;
    editTooltip: string;
    deleteTooltip: string;
  };
  modal: {
    editTitle: string;
    newTitle: string;
    subtitle: string;
    modeVoice: string;
    modeSound: string;
    phrasesLabel: string;
    phrasesPlaceholder: string;
    soundNameLabel: string;
    soundNamePlaceholder: string;
    samplesLabel: string;
    samplesHint: string;
    recordSoundBtn: string;
    stopRecordBtn: string;
    recordingSoundBtn: string;
    recordingTimer: (elapsedSec: string, maxSec: string) => string;
    reRecordTooltip: string;
    playSampleTooltip: string;
    stopSampleTooltip: string;
    deleteSampleTooltip: string;
    trimBtn: string;
    autoTrimBtn: string;
    denoiseBtn: string;
    resetSampleBtn: string;
    sampleEditorHint: string;
    sampleTakeLabel: (idx: number) => string;
    soundThresholdLabel: string;
    bindThresholdLabel: string;
    bindThresholdHint: string;
    bindThresholdDefault: string;
    holdLabel: (defaultMs: number) => string;
    holdPlaceholder: (defaultMs: number) => string;
    unitMs: string;
    unitSec: string;
    triggerLangLabel: string;
    cooldownLabel: (defaultMs: number) => string;
    cooldownPlaceholder: (defaultMs: number) => string;
    actionTypeLabel: string;
    actionKey: string;
    actionMacro: string;
    actionLaunch: string;
    macroBulkTitle: string;
    macroApplyAllBtn: string;
    macroHoldRangeLabel: string;
    macroDelayRangeLabel: string;
    macroMinPlaceholder: string;
    macroMaxPlaceholder: string;
    macroAddKeyBtn: string;
    macroQuickRecordBtn: string;
    macroStopRecordBtn: string;
    macroClearBtn: string;
    macroRecordingHint: string;
    macroEmptyHint: string;
    macroCaptureStepTooltip: string;
    macroHoldShort: string;
    macroDelayShort: string;
    macroRandomHint: string;
    errEmptyMacro: string;
    launchTargetLabel: string;
    launchTargetPlaceholder: string;
    browseFileBtn: string;
    launchAutoSteamHint: (uri: string) => string;
    launchCooldownNote: string;
    keyCaptureLabel: string;
    pressAnyKey: string;
    notSelected: string;
    listeningBadge: string;
    captureBadge: string;
    manualKeyTitle: string;
    quickPresets: string;
    errEmptyPhrases: string;
    errEmptySoundName: string;
    errNoSamples: string;
    errEmptyKey: string;
    errEmptyLaunchTarget: string;
    errMinCooldown: string;
    errInvalidHold: string;
    cancel: string;
    saving: string;
    save: string;
  };
  log: {
    streamActive: string;
    streamPaused: string;
    entriesCount: (count: number) => string;
    clear: string;
    emptyTitle: string;
    emptyHint: string;
    launchInfo: (target: string) => string;
    soundMatchInfo: (scorePct: number) => string;
    matchInfo: (text: string, scorePct: number) => string;
    phraseLabel: (ms: number) => string;
    ms: string;
    diagDsp: string;
    diagBuffer: string;
    diagQueue: string;
    diagHoldWait: string;
    diagPttMuted: string;
    statusAccepted: string;
    statusDuplicate: string;
    testWavBtn: string;
    testingWavLabel: string;
    wavSummary: (file: string, accepted: number, duplicates: number, elapsedMs: number) => string;
    emergencyStopLog: string;
  };
  settings: {
    uiLanguageTitle: string;
    uiLanguageDesc: string;
    russianLabel: string;
    englishLabel: string;
    engineTitle: string;
    modelReady: (badge: string) => string;
    modelMissingBadge: string;
    localTitle: string;
    localSubtitle: (engine: LocalEngineId, precision: ModelPrecision) => string;
    localCatalogTitle: string;
    localCatalogSubtitle: string;
    vadReadyBadge: string;
    vadAutoBadge: string;
    activePill: string;
    downloadSmartBtn: (langBadge: string) => string;
    downloadGigaamRuBtn: string;
    downloadParakeetEnBtn: string;
    downloadToneRuBtn: string;
    downloadingLabel: string;
    menuBtnTooltip: string;
    menuLanguages: string;
    menuLangRu: string;
    menuLangEn: string;
    menuLangMulti: string;
    menuQuantization: string;
    menuInt8: string;
    menuFp32: string;
    menuGigaamInt8Note: string;
    menuGigaamV4Int8Note: string;
    menuToneFp32Note: string;
    toneRuOnlyWarning: string;
    toneSwitchToRuBtn: string;
    menuDownloadAction: string;
    menuInstalledLabel: string;
    menuDeleteLangTooltip: string;
    menuDeleteModel: string;
    engines: Record<LocalEngineId, LocalEngineMetaText>;
    groqTitle: string;
    groqSubtitle: string;
    deepgramTitle: string;
    deepgramSubtitle: string;
    deepgramKeyLabel: string;
    groqKeyLabel: string;
    hideKey: string;
    showKey: string;
    baseUrlLabel: string;
    modelLabel: string;
    deepgramModelLabel: string;
    deepgramModelPlaceholder: string;
    testConnection: string;
    micSectionTitle: string;
    inputDeviceLabel: string;
    systemDefault: string;
    defaultSuffix: string;
    refreshMicsTooltip: string;
    noiseGateLabel: string;
    noiseSuppressionTitle: string;
    noiseSuppressionDesc: string;
    priorityLabel: string;
    prioritySpeechFirst: string;
    prioritySpeechFirstDesc: string;
    prioritySoundFirst: string;
    prioritySoundFirstDesc: string;
    prioritySpeechOnly: string;
    prioritySpeechOnlyDesc: string;
    prioritySoundOnly: string;
    prioritySoundOnlyDesc: string;
    phase2ResetHotkeyLabel: string;
    phase2ResetHotkeyHint: string;
    emergencyStopLabel: string;
    emergencyStopHint: string;
    listenModeTitle: string;
    listenModeAlways: string;
    listenModeAlwaysDesc: string;
    listenModeHold: string;
    listenModeHoldDesc: string;
    holdKeyLabel: string;
    discordPttTitle: string;
    discordPttDesc: string;
    discordPttKeyLabel: string;
    threeModesTitle: string;
    modeInstantTitle: string;
    modeInstantDesc: string;
    modeFastWordsTitle: string;
    modeFastWordsDesc: string;
    modeAccurateTitle: string;
    modeAccurateDesc: string;
    hotwordsLabel: string;
    cooldownLabel: string;
    keyHoldLabel: string;
    fuzzyLabel: string;
    groqVadLabel: string;
    bgSectionTitle: string;
    minimizeToTrayTitle: string;
    minimizeToTrayDesc: string;
    simpleGlassTitle: string;
    simpleGlassDesc: string;
    startupAnimationTitle: string;
    startupAnimationDesc: string;
    replayStartupBtn: string;
    msUnit: string;
  };
  tooltips: {
    noiseGate: TooltipText;
    noiseSuppression: TooltipText;
    recognitionPriority: TooltipText;
    hotwords: TooltipText;
    cooldown: TooltipText;
    keyHold: TooltipText;
    fuzzyThreshold: TooltipText;
    groqVad: TooltipText;
    quantizationOverview: TooltipText;
    quantizationInt8: TooltipText;
    quantizationFp32: TooltipText;
    holdPerBind: TooltipText;
    soundThreshold: TooltipText;
    steamAppId: TooltipText;
    simpleGlass: TooltipText;
    engines: Record<LocalEngineId, TooltipText>;
  };
  btnTooltips: {
    sidebar: {
      collapse: string;
      expand: string;
      toTray: string;
      navBinds: string;
      navCatalog: string;
      navLog: string;
      navSettings: string;
      foldersToggle: string;
      allFolders: string;
      addFolder: string;
      importFolder: string;
      disableAllFolders: string;
      allFoldersOff: string;
      folderToggle: string;
      folderMenu: string;
      menuEdit: string;
      menuExport: string;
      menuPublish: string;
      menuDelete: string;
      listenStart: string;
      listenStop: string;
      langRu: string;
      langEn: string;
    };
    binds: {
      folderToggle: string;
      filterAll: string;
      filterCurrent: string;
      addBind: string;
      recheckModels: string;
      goSettings: string;
      addAwakening: string;
      editAwakening: string;
      activateAwakening: string;
      deactivateAwakening: string;
      addPhase2Skill: string;
      keepBaseToggle: string;
      testKey: string;
      testMacro: string;
      testLaunch: string;
      editBind: string;
      deleteBind: string;
      toggleBind: string;
    };
    catalog: {
      sortPopular: string;
      sortNew: string;
      refresh: string;
      publish: string;
      auth: string;
      logout: string;
      install: string;
      like: string;
      unlike: string;
      deleteBuild: string;
      previewCancel: string;
      previewConfirm: string;
      discordLogin: string;
      loginTab: string;
      registerTab: string;
      loginSubmit: string;
      registerSubmit: string;
      verifyBack: string;
      verifySubmit: string;
      publishSubmit: string;
      gamePreset: string;
    };
    log: {
      testWav: string;
      clear: string;
    };
    settings: {
      modeInstant: string;
      modeFastWords: string;
      modeAccurate: string;
      sttLocal: string;
      sttGroq: string;
      sttDeepgram: string;
      refreshMics: string;
      showKey: string;
      hideKey: string;
      testCloud: string;
      listenAlways: string;
      listenHold: string;
      captureHoldKey: string;
      discordPttToggle: string;
      capturePttKey: string;
      captureResetKey: string;
      captureEmergencyKey: string;
      minimizeToTray: string;
      startupAnimation: string;
      replayStartup: string;
      uiLangRu: string;
      uiLangEn: string;
    };
    engine: {
      downloadModel: string;
      downloadMissingLang: string;
      menuBtn: string;
      menuDownloadLang: string;
      menuDeleteLang: string;
      deleteAllModel: string;
      switchToRu: string;
    };
    modal: {
      modeVoice: string;
      modeSound: string;
      triggerLangRu: string;
      triggerLangEn: string;
      triggerLangAll: string;
      resetThreshold: string;
      recordSound: string;
      stopRecord: string;
      actionKey: string;
      actionMacro: string;
      actionLaunch: string;
      holdUnitMs: string;
      holdUnitSec: string;
      captureKey: string;
      presetKey: string;
      browseFile: string;
      triggersPhase2: string;
      scopeBoth: string;
      scopePhase1: string;
      scopePhase2: string;
      saveBind: string;
      cancel: string;
      samplePlay: string;
      sampleStop: string;
      sampleReRecord: string;
      sampleDelete: string;
      sampleTrim: string;
      sampleAutoTrim: string;
      sampleDenoise: string;
      sampleReset: string;
      macroApplyAll: string;
      macroAddKey: string;
      macroQuickRecord: string;
      macroStopRecord: string;
      macroClear: string;
      macroCaptureStep: string;
      macroMoveUp: string;
      macroMoveDown: string;
      macroDeleteStep: string;
      folderSave: string;
      awakeningSave: string;
    };
  };
}

export function engineShortName(engine: LocalEngineId | string): string {
  switch (engine) {
    case "gigaam_parakeet":
      return "GigaAM / Parakeet";
    case "gigaam_v4":
      return "GigaAM v4";
    case "t_one":
      return "T-one RU";
    case "kws":
      return "KWS";
    case "whisper":
      return "Whisper Base";
    default:
      return "GigaAM / Parakeet";
  }
}

export const TRANSLATIONS: Record<UiLanguage, Translations> = {
  ru: {
    app: {
      title: "VoiceBind — Голосовой биндер",
      loading: "Загрузка VoiceBind…",
    },
    nav: {
      subtitle: "Голосовой биндер клавиш",
      badge: "Ultra-Low Latency",
      binds: "Бинды",
      catalog: "Каталог",
      liveLog: "Живой лог",
      settings: "Настройки",
      speechLangTooltip: "Язык распознавания речи",
      toTray: "В трей",
      toTrayTooltip: "Свернуть в системный трей (0% GPU)",
      disableAllBinds: "Выкл. все бинды",
      bindsDisabled: "Бинды выключены",
      disableAllTooltip: "Мгновенно приостановить срабатывание всех биндов во всех папках",
      collapseSidebar: "Свернуть панель",
      expandSidebar: "Развернуть панель",
    },
    folders: {
      sectionTitle: "Папки",
      all: "Все папки",
      addFolder: "Папка",
      importJson: "Импорт",
      disableAllFolders: "Выкл. все",
      allFoldersDisabled: "Все папки выключены",
      disableAllFoldersTooltip: "Выключить все папки сразу, чтобы быстро включить только нужную",
      searchPlaceholder: "Поиск папок...",
      noFoldersMatch: "Папки не найдены",
      menuTooltip: "Действия с папкой",
      exportTooltip: "Экспортировать папку в .json",
      editTooltip: "Настроить папку",
      deleteTooltip: "Удалить папку",
      enableTooltip: "Вкл / выкл папку",
      editTitle: "Редактировать папку",
      newTitle: "Новая папка (профиль)",
      subtitle: "Группировка биндов и аватарка по ссылке",
      nameLabel: "Название папки",
      namePlaceholder: "например: Инвокер, CS2, Стрим",
      iconUrlLabel: "Ссылка на картинку (URL)",
      iconUrlHint: "Прямая ссылка https://... без копирования файла на диск. При ошибке покажется первая буква.",
      phase2Title: "Awakening · 2-я фаза",
      phase2Timer: "Таймер",
      phase2Infinite: "Бесконечная",
      phase2DurationLabel: "Длительность фазы",
      phase2ActiveTimer: (sec) => `Фаза 2: ${sec}с`,
      phase2ActiveInfinite: "Фаза 2: ∞",
      addAwakeningBtn: "Добавить Awakening",
      editAwakeningBtn: "Настроить",
      activateAwakeningBtn: "Активировать",
      deactivateAwakeningBtn: "Выключить",
      awakeningModalTitle: "Настройка Awakening (2-я фаза)",
      awakeningModalSubtitle: "Задайте фразу активации, длительность и поведение обычных биндов",
      awakeningTriggerPhraseLabel: "Фраза активации (синонимы через запятую)",
      awakeningTriggerPhrasePlaceholder: "например: пробуждение, ульта, awaken",
      awakeningTriggerModeLabel: "Тип триггера",
      awakeningTriggerVoice: "Голос",
      awakeningTriggerSound: "Звук (DSP)",
      awakeningSoundHint: "Звуковые образцы настраиваются в редакторе бинда после сохранения.",
      awakeningExistingTrigger: (name) => `Триггер: ${name}`,
      keepBaseBindsLabel: "Не скрывать обычные фразы во время Awakening",
      keepBaseBindsHint: "Если включено, во 2-й фазе работают одновременно и бинды Фазы 1, и бинды Фазы 2.",
      keepBaseActiveBadge: "Ф1 + Ф2 активны",
      hideBaseActiveBadge: "Только Ф2 (Ф1 скрыты)",
      hiddenInPhase2Badge: "скрыт в Ф2",
      folderDisabledBadge: "Папка выключена",
      addPhase2SkillBtn: "Скилл Ф2",
      phase2SkillsCount: (count) => `Скиллов Ф2: ${count}`,
      awakeningNoTriggerHint: "Можно активировать кнопкой или добавить фразу-триггер.",
      resetBtn: "Сбросить",
      saveBtn: "Сохранить папку",
      errEmptyName: "Введите название папки.",
      errEmptyAwakeningPhrase: "Введите фразу активации для Awakening.",
      folderLabel: "Папка (профиль)",
      triggersPhase2Label: "Запускает Вторую фазу (Awakening)",
      triggersPhase2Hint: "Выполнит действие бинда и переведёт его папку во Вторую фазу",
      phaseScopeLabel: "Активность в фазах",
      scopeBoth: "Всегда",
      scopePhase1: "Фаза 1",
      scopePhase2: "Фаза 2",
      phase2PhrasesLabel: "Фразы во Второй фазе (необязательно, через запятую)",
      phase2PhrasesPlaceholder: "оставьте пустым, чтобы использовать обычные фразы",
      phase2BadgeTrigger: "→ Ф2",
      phase2BadgeScope1: "Ф1",
      phase2BadgeScope2: "Ф2",
      phase2LogStart: (name) => `Вторая фаза запущена: «${name}»`,
      phase2LogExpired: (name) => `Вторая фаза завершена (таймер): «${name}»`,
      phase2LogReset: (name) => `Вторая фаза сброшена: «${name}»`,
    },
    catalog: {
      searchPlaceholder: "Поиск по названию, игре или автору...",
      sortPopular: "Популярные",
      sortNew: "Новые",
      refreshTooltip: "Обновить каталог",
      publishBtn: "Опубликовать",
      authBtn: "Войти / Регистрация",
      logoutBtn: "Выйти",
      loading: "Загрузка каталога…",
      emptyTitle: "Сборки не найдены",
      emptyHint: "Попробуйте изменить запрос или опубликуйте свою первую папку.",
      byAuthor: (name) => `автор: ${name}`,
      bindsStat: (count) => `${count} бинд.`,
      installBtn: "Установить",
      installingBtn: "Установка…",
      installedBtn: "Установлено",
      likeTooltip: "Поставить лайк",
      likedTooltip: "Убрать лайк",
      dateToday: (time) => `Сегодня, ${time}`,
      dateYesterday: (time) => `Вчера, ${time}`,
      deleteTooltip: "Удалить сборку из каталога",
      installedNotice: (name) => `Папка «${name}» успешно импортирована в ваши бинды!`,
      deletedNotice: (name) => `Сборка «${name}» удалена из каталога.`,
      errEmptyFolderData: "Сервер вернул пустые данные папки.",
      previewTitle: (name) => `Проверка импорта: «${name}»`,
      previewSummary: (total) => `Будет добавлено биндов: ${total}`,
      previewMacrosHeading: (count) => `Макросы в сборке (${count}) — проверьте шаги:`,
      previewNoMacros: "В этой сборке нет макросов.",
      previewSanitizedWarning: (launchCount, winKeyBinds, macroSteps, emptyMacros) => {
        const parts: string[] = [];
        if (launchCount > 0) parts.push(`запуск программ: ${launchCount}`);
        if (winKeyBinds > 0) parts.push(`бинды с Win/Meta/Ctrl+Esc: ${winKeyBinds}`);
        if (macroSteps > 0) parts.push(`шаги макросов с Win/Meta/Ctrl+Esc: ${macroSteps}`);
        if (emptyMacros > 0) parts.push(`опустевшие макросы: ${emptyMacros}`);
        return `Удалено при проверке безопасности — ${parts.join(", ")}.`;
      },
      previewRemovedStepsBadge: (count) => `удалено шагов: ${count}`,
      previewEmptyMacroDropped: "Макрос полностью удалён (содержал только запрещённые клавиши).",
      previewConfirmBtn: "Установить сборку",
      previewCancelBtn: "Отмена",
      loginTitle: "Вход в каталог",
      registerTitle: "Регистрация в каталоге",
      authSubtitle: "Нужен только для публикации и удаления своих сборок",
      loginTab: "Вход",
      registerTab: "Регистрация",
      loginLabel: "Почта или ник",
      loginPlaceholder: "email@example.com или nickname",
      usernameLabel: "Никнейм",
      usernamePlaceholder: "например: InvokerMain",
      emailLabel: "Электронная почта",
      passwordLabel: "Пароль",
      loginSubmitBtn: "Войти",
      registerSubmitBtn: "Создать аккаунт",
      errFillAllFields: "Заполните все поля.",
      verifyTitle: "Подтверждение почты",
      verifySentTo: (email) => `Мы отправили 6-значный код на ${email}`,
      verifyCodeLabel: "6-значный код подтверждения",
      verifySubmitBtn: "Подтвердить",
      verifyBackBtn: "Назад",
      errInvalidCode: "Введите 6-значный код из письма.",
      orDivider: "или",
      discordLoginBtn: "Войти через Discord",
      discordWaiting: "Ожидание входа в браузере...",
      discordWaitingHint: "Завершите авторизацию в открывшейся вкладке Discord.",
      discordTimeoutErr: "Время ожидания входа через Discord истекло (3 мин).",
      publishTitle: "Опубликовать сборку",
      publishSubtitle: "Поделитесь папкой биндов в общем каталоге VoiceBind",
      selectFolderLabel: "Папка для публикации",
      buildNameLabel: "Название сборки",
      gameLabel: "Игра",
      descriptionLabel: "Описание",
      descriptionPlaceholder: "Кратко опишите команды, комбо и настройки фаз...",
      publishSafetyNote: "Ради безопасности launch-бинды и локальные звуковые сэмплы (WAV) автоматически исключаются при публикации.",
      publishStatsSummary: (kept, exLaunch, stripped) =>
        `Будет отправлено биндов: ${kept} · исключено launch: ${exLaunch} · очищено WAV: ${stripped}`,
      publishSubmitBtn: "Опубликовать",
      publishingBtn: "Публикация…",
      errNoFolderSelected: "Выберите папку для публикации.",
      publishFolderTooltip: "Опубликовать папку в каталог",
    },
    dock: {
      offlineEngine: (engine, precision) =>
        `${engineShortName(engine)} · ${precision.toUpperCase()}`,
      deepgramHint: "0% CPU · WebSocket",
      groqHint: "0% CPU · HTTP",
      soundOnlyLabel: "Только звуки",
      soundOnlyHint: "DSP · без STT",
      speechAboveGate: "Речь выше Noise Gate",
      waitingCommand: "Ожидание команды…",
      microphoneFallback: "Микрофон",
      pressListenHint: "Нажмите «Слушать» для запуска",
      noiseGateTooltip: "Порог Noise Gate",
      listening: "Слушаю",
      listen: "Слушать",
    },
    binds: {
      missingModelTitle: (engineName, lang, precision) =>
        `Модель ${engineName} (${lang} · ${precision.toUpperCase()}) ещё не скачана`,
      missingModelHint:
        "Перейдите в Настройки, чтобы скачать выбранную модель, или переключитесь на облачный API (Groq / Deepgram).",
      checkModels: "Проверить",
      goSettings: "Открыть настройки",
      searchPlaceholder: "Поиск по фразе или клавише...",
      filterAll: "Все",
      filterOnly: (lang) => `Только ${lang}`,
      addBind: "Добавить бинд",
      soundBadge: "Звук",
      soundDspBadge: "DSP",
      samplesCount: (count) => `${count}/5`,
      holdBadge: (formatted) => `удерж. ${formatted}`,
      emptyTitle: "Бинды ещё не добавлены",
      emptySearchTitle: "Ничего не найдено по запросу",
      emptyHint: "Нажмите «Добавить бинд», задайте голосовые фразы и захватите клавишу.",
      forLangMode: (lang) => `(для режима ${lang})`,
      test: "Тест",
      testTooltip: "Проверить нажатие клавиши",
      testMacroTooltip: "Выполнить цепочку макроса",
      testLaunchTooltip: "Проверить запуск приложения / ссылки",
      editTooltip: "Редактировать бинд",
      deleteTooltip: "Удалить бинд",
    },
    modal: {
      editTitle: "Редактировать бинд",
      newTitle: "Новый бинд",
      subtitle: "Мгновенная эмуляция клавиш через hardware scan-коды",
      modeVoice: "Голос",
      modeSound: "Звук",
      phrasesLabel: "Голосовые фразы (синонимы через запятую)",
      phrasesPlaceholder: "например: прыжок, прыгай",
      soundNameLabel: "Название звукового триггера",
      soundNamePlaceholder: "например: Открытие бутылки, хлопок",
      samplesLabel: "Аудио-образцы (1–5 дублей)",
      samplesHint: "Ручная запись до 10 сек (3–5 эталонов: спокойно, быстро, громко) — тишина обрезается автоматически",
      recordSoundBtn: "Начать запись",
      stopRecordBtn: "Остановить",
      recordingSoundBtn: "Запись…",
      recordingTimer: (elapsed, max) => `${elapsed} / ${max} сек`,
      reRecordTooltip: "Перезаписать дубль",
      playSampleTooltip: "Прослушать образец",
      stopSampleTooltip: "Остановить воспроизведение",
      deleteSampleTooltip: "Удалить образец",
      trimBtn: "Обрезать",
      autoTrimBtn: "Автообрезка тишины",
      denoiseBtn: "Убрать шум",
      resetSampleBtn: "Отменить",
      sampleEditorHint: "Перетяните ползунки начала и конца, чтобы точно обрезать запись",
      sampleTakeLabel: (idx) => `Дубль #${idx}`,
      soundThresholdLabel: "Чувствительность совпадения",
      bindThresholdLabel: "Индивидуальный порог чувствительности",
      bindThresholdHint: "Для коротких слов ставьте выше (88–95%), для длинных можно мягче (72–82%)",
      bindThresholdDefault: "По умолчанию (глобальный)",
      holdLabel: (ms) => `Удержание (по умолч. ${ms} мс)`,
      holdPlaceholder: (ms) => `${ms}`,
      unitMs: "мс",
      unitSec: "сек",
      triggerLangLabel: "Язык срабатывания",
      cooldownLabel: (ms) => `Кулдаун, мс (по умолч. ${ms})`,
      cooldownPlaceholder: (ms) => `${ms} мс`,
      actionTypeLabel: "Действие при срабатывании",
      actionKey: "Клавиша",
      actionMacro: "Макрос",
      actionLaunch: "Запуск",
      macroBulkTitle: "Применить ко всем шагам (и дефолт для новых)",
      macroApplyAllBtn: "Применить",
      macroHoldRangeLabel: "Удержание от / до (мс)",
      macroDelayRangeLabel: "Пауза после от / до (мс)",
      macroMinPlaceholder: "от",
      macroMaxPlaceholder: "до (фикс.)",
      macroAddKeyBtn: "Добавить клавишу",
      macroQuickRecordBtn: "Быстрая запись цепочки",
      macroStopRecordBtn: "Стоп запись",
      macroClearBtn: "Очистить",
      macroRecordingHint: "Нажимайте клавиши по порядку (например Q, W, W, R). Нажмите Escape или «Стоп запись» для завершения.",
      macroEmptyHint: "Добавьте клавиши кнопкой выше или включите «Быстрая запись цепочки» (например, для комбо Q → W → W → R).",
      macroCaptureStepTooltip: "Кликните, чтобы перезаписать клавишу шага",
      macroHoldShort: "уд.",
      macroDelayShort: "пауза",
      macroRandomHint: "Если второе поле пустое — используется фиксированная задержка. Случайное значение выбирается заново для каждого шага.",
      errEmptyMacro: "Добавьте хотя бы одну клавишу в макрос.",
      launchTargetLabel: "Путь к файлу, ссылка или Steam AppID",
      launchTargetPlaceholder: "steam://rungameid/730 или C:\\...\\game.exe",
      browseFileBtn: "Выбрать файл",
      launchAutoSteamHint: (uri) => `Автоподстановка: ${uri}`,
      launchCooldownNote: "Для запуска действует встроенная защита от двойного старта: минимум 5 сек (5000 мс).",
      keyCaptureLabel: "Клавиша или комбинация (кликните поле для захвата)",
      pressAnyKey: "Нажмите любую клавишу или комбинацию…",
      notSelected: "Не выбрано",
      listeningBadge: "Слушаю",
      captureBadge: "Захват",
      manualKeyTitle: "Или введите вручную (например ctrl+c)",
      quickPresets: "Быстрый выбор:",
      errEmptyPhrases: "Введите хотя бы одну голосовую фразу (синонимы через запятую).",
      errEmptySoundName: "Введите название звукового триггера.",
      errNoSamples: "Запишите хотя бы один звуковой образец.",
      errEmptyKey: "Задайте или захватите клавишу.",
      errEmptyLaunchTarget: "Укажите путь к программе (.exe/.lnk), ссылку или Steam AppID.",
      errMinCooldown: "Кулдаун не может быть отрицательным (от 0 мс).",
      errInvalidHold: "Удержание должно быть от 15 мс до 60 сек.",
      cancel: "Отмена",
      saving: "Сохранение…",
      save: "Сохранить бинд",
    },
    log: {
      streamActive: "Поток активен (события только при открытом окне)",
      streamPaused: "Прослушка на паузе",
      entriesCount: (count) => `Записей: ${count}`,
      clear: "Очистить лог",
      emptyTitle: "Живой поток распознавания пуст",
      emptyHint:
        "Включите прослушку и произнесите команду — здесь появятся частичные гипотезы, срабатывания биндов и точная задержка в миллисекундах.",
      launchInfo: (target) => `Запуск: ${target}`,
      soundMatchInfo: (pct) => `совпадение звука ${pct}%`,
      matchInfo: (text, pct) => `из «${text}» · совп. ${pct}%`,
      phraseLabel: (ms) => `фраза ${ms} мс`,
      ms: "мс",
      diagDsp: "DSP + Engine",
      diagBuffer: "Буфер",
      diagQueue: "FIFO",
      diagHoldWait: "Ожидание Hold",
      diagPttMuted: "Discord PTT заглушает",
      statusAccepted: "ACCEPTED",
      statusDuplicate: "DUPLICATE",
      testWavBtn: "Прогнать WAV",
      testingWavLabel: "Тест WAV…",
      wavSummary: (file, acc, dup, ms) =>
        `WAV «${file}»: ${acc} ACCEPTED, ${dup} DUPLICATE (${ms} мс)`,
      emergencyStopLog: "Экстренная остановка: очередь FIFO очищена, все зажатые клавиши отпущены",
    },
    settings: {
      uiLanguageTitle: "Язык интерфейса / Interface Language",
      uiLanguageDesc: "Язык интерфейса и меню системного трея (независим от языка распознавания)",
      russianLabel: "Русский",
      englishLabel: "English",
      engineTitle: "Движок распознавания речи",
      modelReady: (badge) => badge,
      modelMissingBadge: "Не скачана",
      localTitle: "Локально (Sherpa)",
      localSubtitle: (engine, precision) =>
        `${engineShortName(engine)} · ${precision.toUpperCase()}`,
      localCatalogTitle: "Локальные модели Sherpa-ONNX",
      localCatalogSubtitle:
        "Выберите движок, скачивайте только нужные языки и меняйте квантование через «...»",
      vadReadyBadge: "Silero VAD готов",
      vadAutoBadge: "Silero VAD докачается автоматически",
      activePill: "Активна",
      downloadSmartBtn: (langBadge) => `Скачать (${langBadge})`,
      downloadGigaamRuBtn: "Скачать GigaAM v2 (RU)",
      downloadParakeetEnBtn: "Скачать Parakeet (EN)",
      downloadToneRuBtn: "Скачать T-one (RU)",
      downloadingLabel: "Загрузка…",
      menuBtnTooltip: "Языки, квантование и удаление",
      menuLanguages: "Языки",
      menuLangRu: "Русский (RU)",
      menuLangEn: "English (EN)",
      menuLangMulti: "Мультиязычная (RU + EN)",
      menuQuantization: "Квантование",
      menuInt8: "INT8 (Быстрая)",
      menuFp32: "FP32 (Точная)",
      menuGigaamInt8Note: "GigaAM v2 (RU) доступен только в INT8 · Parakeet (EN) поддерживает FP32",
      menuGigaamV4Int8Note: "GigaAM v4 (RU+EN) поставляется с INT8-энкодером и FP32 decoder/joiner",
      menuToneFp32Note: "T-one (RU) поставляется только в FP32 (model.onnx, 8 кГц)",
      toneRuOnlyWarning: "T-one поддерживает только русский язык. Переключите язык распознавания на RU для работы команд.",
      toneSwitchToRuBtn: "Переключить на RU",
      menuDownloadAction: "Скачать",
      menuInstalledLabel: "Скачана",
      menuDeleteLangTooltip: "Удалить этот язык",
      menuDeleteModel: "Удалить файлы модели",
      engines: {
        gigaam_parakeet: {
          title: "GigaAM v2 (RU) / Parakeet (EN) (+ Silero VAD)",
          desc: "Самый стабильный и точный вариант для русского (GigaAM v2) и английского (Parakeet TDT)",
          latency: "~200–350 мс",
          badge: "★ Рекомендуемая",
          badgeTone: "recommended",
        },
        gigaam_v4: {
          title: "GigaAM v4 (RU + EN) (+ Silero VAD)",
          desc: "Новая офлайн-версия GigaAM (RNN-T INT8) — повышенная точность, русский и английский одновременно",
          latency: "~200–350 мс",
          badge: "Новое · RU+EN",
          badgeTone: "stable",
        },
        t_one: {
          title: "T-one (RU Streaming · 8 кГц)",
          desc: "Потоковая русская CTC-модель (блоки ~300 мс, 8 кГц) — быстрый отклик прямо на промежуточном тексте без VAD",
          latency: "~150–300 мс",
          badge: "RU · 8 кГц",
          badgeTone: "stable",
        },
        kws: {
          title: "Keyword Spotter (KWS)",
          desc: "Мгновенный триггер строго по фразам биндов (keywords.txt) без мусорного текста",
          latency: "~40–100 мс",
          badge: "Ультра-быстрая",
          badgeTone: "fast",
        },
        whisper: {
          title: "Whisper Base (+ Silero VAD)",
          desc: "Запасная универсальная мультиязычная модель с одновременным RU + EN",
          latency: "~350–600 мс",
        },
      },
      groqTitle: "Groq / OpenAI",
      groqSubtitle: "Whisper Turbo HTTP · 0% CPU",
      deepgramTitle: "Deepgram",
      deepgramSubtitle: "Live WebSocket · 0% CPU",
      deepgramKeyLabel: "Deepgram API Key",
      groqKeyLabel: "Groq / OpenAI API Key",
      hideKey: "Скрыть ключ",
      showKey: "Показать ключ",
      baseUrlLabel: "Base URL",
      modelLabel: "Model",
      deepgramModelLabel: "Модель Deepgram (необязательно)",
      deepgramModelPlaceholder: "nova-2 (или пусто для по умолчанию)",
      testConnection: "Проверить подключение",
      micSectionTitle: "Микрофон и точность распознавания",
      inputDeviceLabel: "Входное устройство (микрофон)",
      systemDefault: "Системный по умолчанию",
      defaultSuffix: "(по умолчанию)",
      refreshMicsTooltip: "Обновить список микрофонов",
      noiseGateLabel: "Noise Gate (порог тишины)",
      noiseSuppressionTitle: "Шумоподавление (High-Pass + мягкий фильтр)",
      noiseSuppressionDesc:
        "Срезает гул < 80 Гц и тихий фоновый шум. Оставьте выключенным для точного распознавания щелчков, хлопков и свиста.",
      priorityLabel: "Режим распознавания",
      prioritySpeechFirst: "ИИ → Звуки",
      prioritySpeechFirstDesc: "Сначала речь, потом звуки",
      prioritySoundFirst: "Звуки → ИИ",
      prioritySoundFirstDesc: "Сначала звуки, потом речь",
      prioritySpeechOnly: "Только ИИ",
      prioritySpeechOnlyDesc: "Звуки (DSP) выключены",
      prioritySoundOnly: "Только звуки",
      prioritySoundOnlyDesc: "ИИ и VAD выключены",
      phase2ResetHotkeyLabel: "Клавиша сброса Второй фазы",
      phase2ResetHotkeyHint: "Глобальная клавиша (работает в играх): досрочно сбрасывает таймерную и бесконечную Фазу 2",
      emergencyStopLabel: "Экстренная остановка (Emergency Stop)",
      emergencyStopHint: "Глобальный хоткей: мгновенно очищает FIFO-очередь макросов и отправляет KeyUp всем зажатым клавишам",
      listenModeTitle: "Режим прослушивания (защита от Discord)",
      listenModeAlways: "Always Listening",
      listenModeAlwaysDesc: "Слушает постоянно во всех окнах",
      listenModeHold: "Hold to Listen",
      listenModeHoldDesc: "Только пока зажата клавиша",
      holdKeyLabel: "Клавиша удержания",
      discordPttTitle: "Discord PTT Suppression",
      discordPttDesc: "Пока зажата клавиша Push-to-Talk в Discord, бинды временно глушатся (работает глобально в любом окне).",
      discordPttKeyLabel: "Клавиша PTT",
      threeModesTitle: "Быстрый выбор режима распознавания",
      modeInstantTitle: "Instant · Online DTW",
      modeInstantDesc: "10–20 мс · щелчки, свист, сэмплы",
      modeFastWordsTitle: "Fast Words · Streaming",
      modeFastWordsDesc: "Потоковые комбо слов без пауз (KWS)",
      modeAccurateTitle: "Accurate · GigaAM",
      modeAccurateDesc: "Длинные произвольные фразы",
      hotwordsLabel: "Hotwords Boost (усиление биндов)",
      cooldownLabel: "Кулдаун срабатывания",
      keyHoldLabel: "Удержание клавиши (для игр)",
      fuzzyLabel: "Порог нечёткого совпадения (strsim)",
      groqVadLabel: "Пауза конца фразы (VAD Groq)",
      bgSectionTitle: "Оптимизация фона и GPU",
      minimizeToTrayTitle: "Сворачивать в трей при закрытии",
      minimizeToTrayDesc:
        "При нажатии «X» окно скрывается в системный трей — WebView не тратит GPU, а бинды продолжают работать.",
      simpleGlassTitle: "Упрощённое стекло (экономия GPU)",
      simpleGlassDesc:
        "Отключает backdrop-filter blur для снижения нагрузки на видеокарту в тяжёлых играх.",
      startupAnimationTitle: "Анимация запуска",
      startupAnimationDesc:
        "Кинематографичный оверлей в стиле Discord Phoenix при старте приложения.",
      replayStartupBtn: "Повторить",
      msUnit: "мс",
    },
    tooltips: {
      noiseGate: {
        title: "Noise Gate (Порог тишины · RMS)",
        body: "Фильтр фонового шума микрофона (клавиатура, кулеры). При 0 фильтр полностью отключён (передаётся весь сигнал); слишком высокий порог может обрезать начало слов.",
      },
      noiseSuppression: {
        title: "Потоковое шумоподавление",
        body: "Лёгкий причинный (causal) фильтр гула < 80 Гц и тихого фона. Может ослаблять очень короткие щелчки и свист — по умолчанию выключен.",
      },
      recognitionPriority: {
        title: "Режим распознавания",
        body: "«ИИ → Звуки» и «Звуки → ИИ» задают порядок проверки без двойного срабатывания. «Только ИИ» полностью отключает DSP. «Только звуки» отключает речевой ИИ/VAD и позволяет слушать даже без скачанной модели речи.",
      },
      hotwords: {
        title: "Hotwords Boost (Усиление биндов)",
        body: "Насколько сильно нейросеть «притягивает» похожие звуки к фразам ваших биндов. Выше — чаще срабатывает нужное слово в шумной обстановке, но возрастает риск ложных срабатываний.",
      },
      cooldown: {
        title: "Кулдаун срабатывания",
        body: "Пауза в миллисекундах после активации бинда (можно выставить 0 мс для мгновенных повторов). Для запуска приложений всегда действует минимум 5000 мс.",
      },
      keyHold: {
        title: "Удержание клавиши",
        body: "Сколько миллисекунд клавиша остаётся зажатой между KeyDown и KeyUp. Важно для игр, которые пропускают слишком короткие клики (обычно 30–100 мс).",
      },
      fuzzyThreshold: {
        title: "Порог нечёткого совпадения (strsim)",
        body: "Насколько точно распознанное слово должно совпадать с биндом. Например, 75–84% позволяет срабатывать даже при мелких неточностях дикции или распознавания.",
      },
      groqVad: {
        title: "Пауза конца фразы (Groq VAD)",
        body: "Длительность тишины после слова, по которой облачный буфер завершается и отправляется на распознавание. Меньше — быстрее отклик, но не обрывайте фразы.",
      },
      quantizationOverview: {
        title: "Квантование весов (INT8 / FP32)",
        body: "INT8 — лёгкая сжатая модель для игр с минимальной задержкой. FP32 — полная точность без сжатия весов (чуть точнее, но сильнее нагружает CPU и ОЗУ).",
      },
      quantizationInt8: {
        title: "INT8 — Быстрая",
        body: "Квантованная 8-битная модель: минимальная нагрузка на CPU, меньше памяти и максимальная скорость отклика для игр.",
      },
      quantizationFp32: {
        title: "FP32 — Точная",
        body: "Полная 32-битная модель без сжатия весов: чуть выше точность на сложных словах и акцентах, но выше нагрузка на CPU и объём ОЗУ.",
      },
      holdPerBind: {
        title: "Индивидуальное удержание клавиши",
        body: "Оставьте пустым для глобального значения из настроек, либо задайте длительность в мс или сек (например, 2.5 сек). Долгое удержание выполняется в фоне и не блокирует распознавание.",
      },
      soundThreshold: {
        title: "Порог совпадения звука",
        body: "Минимальное сходство спектрограммы с записанными образцами (по умолчанию 78%). Выше — меньше ложных срабатываний от речи и шума, ниже — легче срабатывает при разной громкости.",
      },
      steamAppId: {
        title: "Где взять Steam AppID",
        body: "Откройте страницу игры в магазине Steam: AppID — это число в URL, например store.steampowered.com/app/730/ (для CS2 введите просто 730 или steam://rungameid/730).",
      },
      simpleGlass: {
        title: "Упрощённое стекло (экономия GPU)",
        body: "Отключает размытие фона (backdrop-filter blur), снижая нагрузку на видеокарту во время тяжёлых игр или записи экрана.",
      },
      engines: {
        gigaam_parakeet: {
          title: "GigaAM v2 (RU) / Parakeet TDT (EN)",
          body: "Фишка: самый стабильный и точный движок — профильные модели отдельно для русского (GigaAM v2) и английского (Parakeet TDT) с Silero VAD.",
        },
        gigaam_v4: {
          title: "GigaAM v4 (RU + EN) · RNN-T INT8",
          body: "Фишка: новое поколение GigaAM (ai-sage/GigaAM-v4, конвертация sherpa-onnx NeMo Transducer). Работает офлайн с Silero VAD и понимает русский + английский без переключения языка.",
        },
        t_one: {
          title: "T-one (RU Streaming · 8 кГц)",
          body: "Фишка: потоковая русская CTC-модель от VoiceKit (блоки ~300 мс, частота 8 кГц). Срабатывает на промежуточных результатах без ожидания Silero VAD.",
        },
        kws: {
          title: "Keyword Spotter (KWS)",
          body: "Фишка: мгновенно ищет строго фразы ваших биндов по keywords.txt и игнорирует постороннюю речь без мусорного текста.",
        },
        whisper: {
          title: "Whisper Base + Silero VAD",
          body: "Фишка: запасная универсальная офлайн-модель OpenAI Whisper, понимает RU + EN одновременно с высокой устойчивостью к шумам.",
        },
      },
    },
    btnTooltips: {
      sidebar: {
        collapse: "Свернуть боковую панель в узкую полосу иконок",
        expand: "Развернуть боковую панель с названиями и списком папок",
        toTray: "Скрыть окно в системный трей (0% нагрузки на GPU, прослушивание продолжит работать)",
        navBinds: "Перейти к списку голосовых и звуковых биндов",
        navCatalog: "Открыть каталог готовых сборок сообщества",
        navLog: "Открыть живой лог распознавания и диагностику задержки",
        navSettings: "Открыть настройки движков, микрофона и горячих клавиш",
        foldersToggle: "Свернуть или развернуть список папок",
        allFolders: "Показать бинды сразу из всех папок",
        addFolder: "Создать новую папку (профиль) для группировки биндов",
        importFolder: "Импортировать папку биндов из локального файла .json",
        disableAllFolders: "Выключить все папки разом, чтобы затем вручную включить только нужные",
        allFoldersOff: "Все папки уже выключены — включите нужную папку переключателем справа",
        folderToggle: "Включить или выключить срабатывание всех биндов в этой папке",
        folderMenu: "Открыть действия с папкой: изменение, экспорт, публикация, удаление",
        menuEdit: "Изменить название и ссылку на иконку папки",
        menuExport: "Сохранить папку и её бинды в файл .json",
        menuPublish: "Поделиться этой папкой в общем каталоге VoiceBind",
        menuDelete: "Удалить папку (её бинды перенесутся в папку по умолчанию)",
        listenStart: "Начать захват микрофона и распознавание команд",
        listenStop: "Остановить прослушивание микрофона",
        langRu: "Переключить распознавание речи на русский язык",
        langEn: "Переключить распознавание речи на английский язык",
      },
      binds: {
        folderToggle: "Включить или выключить срабатывание всех биндов текущей папки",
        filterAll: "Показать бинды для всех языков",
        filterCurrent: "Показать только бинды, подходящие под текущий язык распознавания",
        addBind: "Создать новый голосовой или звуковой бинд",
        recheckModels: "Повторно проверить наличие скачанных локальных моделей",
        goSettings: "Перейти в Настройки, чтобы скачать модель или выбрать облачный API",
        addAwakening: "Настроить фразу активации, длительность и поведение 2-й фазы (Awakening)",
        editAwakening: "Изменить параметры Awakening для этой папки",
        activateAwakening: "Вручную включить 2-ю фазу (Awakening) для этой папки",
        deactivateAwakening: "Сбросить 2-ю фазу и вернуться к обычным биндам",
        addPhase2Skill: "Добавить новый бинд, который работает только во время 2-й фазы",
        keepBaseToggle: "Если включено, обычные бинды Фазы 1 остаются активны вместе со скиллами Фазы 2",
        testKey: "Тестово нажать привязанную клавишу прямо сейчас",
        testMacro: "Тестово выполнить всю цепочку макроса",
        testLaunch: "Проверить запуск указанного приложения или ссылки",
        editBind: "Открыть редактор этого бинда",
        deleteBind: "Удалить этот бинд безвозвратно",
        toggleBind: "Включить или временно приостановить этот бинд",
      },
      catalog: {
        sortPopular: "Сначала показывать сборки с наибольшим числом лайков и установок",
        sortNew: "Сначала показывать недавно опубликованные сборки",
        refresh: "Принудительно загрузить свежий список сборок (мимо 60-секундного кэша)",
        publish: "Опубликовать свою папку в общий каталог сообщества",
        auth: "Войти или зарегистрироваться для публикации и удаления своих сборок",
        logout: "Выйти из аккаунта каталога на этом устройстве",
        install: "Загрузить сборку и открыть окно проверки безопасности перед импортом",
        like: "Поставить лайк этой сборке",
        unlike: "Убрать свой лайк с этой сборки",
        deleteBuild: "Удалить вашу сборку из каталога",
        previewCancel: "Закрыть просмотр без импорта сборки",
        previewConfirm: "Подтвердить импорт безопасных биндов в новую папку",
        discordLogin: "Авторизоваться через Discord в системном браузере",
        loginTab: "Переключиться на вход по почте или нику",
        registerTab: "Переключиться на создание нового аккаунта",
        loginSubmit: "Войти в аккаунт каталога",
        registerSubmit: "Создать аккаунт и отправить 6-значный код на почту",
        verifyBack: "Вернуться к форме входа или регистрации",
        verifySubmit: "Подтвердить почту введённым 6-значным кодом",
        publishSubmit: "Отправить очищенную сборку в каталог (без launch-биндов и WAV)",
        gamePreset: "Подставить название этой игры",
      },
      log: {
        testWav: "Прогнать тестовый WAV-файл через движок без реального нажатия клавиш",
        clear: "Очистить историю записей и сбросить счётчик срабатываний",
      },
      settings: {
        modeInstant: "Мгновенный отклик по записанным звуковым образцам (Online DTW, без STT)",
        modeFastWords: "Потоковый поиск строго по словам из биндов (Sherpa KWS)",
        modeAccurate: "Максимальная точность распознавания речи (GigaAM v2 / Parakeet TDT)",
        sttLocal: "Полностью офлайн на вашем ПК через Sherpa-ONNX (без интернета)",
        sttGroq: "Облачное распознавание через HTTP API Groq / OpenAI (0% CPU)",
        sttDeepgram: "Потоковое облачное распознавание через Deepgram WebSocket (0% CPU)",
        refreshMics: "Обновить список подключённых микрофонов",
        showKey: "Показать API-ключ",
        hideKey: "Скрыть API-ключ",
        testCloud: "Отправить тестовый запрос для проверки API-ключа и соединения",
        listenAlways: "Микрофон слушает команды постоянно, пока активно прослушивание",
        listenHold: "Команды распознаются только пока зажата выбранная клавиша",
        captureHoldKey: "Нажмите, чтобы назначить клавишу удержания для прослушивания",
        discordPttToggle: "Глушить срабатывание биндов, пока вы говорите в Discord по Push-to-Talk",
        capturePttKey: "Нажмите, чтобы указать ту же клавишу Push-to-Talk, что и в Discord",
        captureResetKey: "Нажмите, чтобы назначить глобальный хоткей сброса 2-й фазы (Awakening)",
        captureEmergencyKey: "Нажмите, чтобы назначить хоткей экстренного отпускания клавиш и остановки макросов",
        minimizeToTray: "При нажатии на крестик сворачивать окно в трей вместо выхода",
        startupAnimation: "Показывать короткую неоновую заставку при запуске приложения",
        replayStartup: "Проиграть стартовую анимацию ещё раз прямо сейчас",
        uiLangRu: "Переключить текст интерфейса на русский язык",
        uiLangEn: "Переключить текст интерфейса на английский язык",
      },
      engine: {
        downloadModel: "Скачать файлы этой модели в папку данных приложения",
        downloadMissingLang: "Докачать недостающий языковой пакет для выбранного языка речи",
        menuBtn: "Открыть выбор языков, квантования (INT8 / FP32) и удаление модели",
        menuDownloadLang: "Скачать этот языковой пакет",
        menuDeleteLang: "Удалить файлы только этого языка с диска",
        deleteAllModel: "Полностью удалить все скачанные файлы этой модели",
        switchToRu: "Переключить язык распознавания речи на RU (требуется для T-one)",
      },
      modal: {
        modeVoice: "Срабатывание по произнесённым словам или фразам",
        modeSound: "Срабатывание по записанному звуковому образцу (хлопок, щелчок, короткое слово)",
        triggerLangRu: "Бинд активен только в русском режиме распознавания",
        triggerLangEn: "Бинд активен только в английском режиме распознавания",
        triggerLangAll: "Бинд активен в обоих языковых режимах",
        resetThreshold: "Сбросить индивидуальный порог и использовать глобальный из настроек",
        recordSound: "Начать запись звукового образца с микрофона (до 10 сек)",
        stopRecord: "Остановить запись и сохранить звуковой дубль",
        actionKey: "Нажать и удержать одну клавишу или сочетание (например, Ctrl+C)",
        actionMacro: "Выполнить цепочку клавиш со случайными или точными задержками",
        actionLaunch: "Запустить программу, Steam-игру (по AppID) или ссылку",
        holdUnitMs: "Указывать длительность удержания клавиши в миллисекундах",
        holdUnitSec: "Указывать длительность удержания клавиши в секундах",
        captureKey: "Нажмите и нажмите нужную клавишу или комбинацию на клавиатуре",
        presetKey: "Быстро подставить эту клавишу или сочетание",
        browseFile: "Выбрать исполняемый файл (.exe) или ярлык (.lnk) на компьютере",
        triggersPhase2: "При срабатывании этот бинд переведёт свою папку во 2-ю фазу (Awakening)",
        scopeBoth: "Бинд работает и в обычном режиме, и во время 2-й фазы",
        scopePhase1: "Бинд работает только в обычной 1-й фазе (если не включено «Не скрывать»)",
        scopePhase2: "Бинд активируется только пока включена 2-я фаза (Awakening)",
        saveBind: "Сохранить бинд и применить его к активному распознаванию",
        cancel: "Закрыть окно без сохранения изменений",
        samplePlay: "Прослушать этот звуковой образец",
        sampleStop: "Остановить воспроизведение образца",
        sampleReRecord: "Перезаписать этот дубль новым звуком с микрофона",
        sampleDelete: "Удалить этот звуковой дубль",
        sampleTrim: "Обрезать образец по выбранным маркерам начала и конца",
        sampleAutoTrim: "Автоматически убрать тишину в начале и конце записи",
        sampleDenoise: "Ослабить фоновый шум и низкочастотный гул в образце",
        sampleReset: "Восстановить исходную запись до всех правок",
        macroApplyAll: "Применить указанные диапазоны удержания и пауз ко всем шагам",
        macroAddKey: "Добавить новый шаг клавиши в конец цепочки",
        macroQuickRecord: "Записывать нажатия с клавиатуры подряд как шаги макроса (Esc — стоп)",
        macroStopRecord: "Остановить запись последовательности клавиш",
        macroClear: "Удалить все шаги из этого макроса",
        macroCaptureStep: "Нажмите, чтобы переназначить клавишу для этого шага",
        macroMoveUp: "Переместить шаг выше в цепочке",
        macroMoveDown: "Переместить шаг ниже в цепочке",
        macroDeleteStep: "Удалить этот шаг из макроса",
        folderSave: "Сохранить название и иконку папки",
        awakeningSave: "Сохранить триггер и настройки 2-й фазы для этой папки",
      },
    },
  },
  en: {
    app: {
      title: "VoiceBind — Voice Keybinder",
      loading: "Loading VoiceBind…",
    },
    nav: {
      subtitle: "Voice Keybinder",
      badge: "Ultra-Low Latency",
      binds: "Binds",
      catalog: "Catalog",
      liveLog: "Live Log",
      settings: "Settings",
      speechLangTooltip: "Speech recognition language",
      toTray: "To Tray",
      toTrayTooltip: "Minimize to system tray (0% GPU)",
      disableAllBinds: "Disable All",
      bindsDisabled: "Binds Disabled",
      disableAllTooltip: "Instantly suspend all binds across every folder",
      collapseSidebar: "Collapse sidebar",
      expandSidebar: "Expand sidebar",
    },
    folders: {
      sectionTitle: "Folders",
      all: "All Folders",
      addFolder: "Folder",
      importJson: "Import",
      disableAllFolders: "Disable All",
      allFoldersDisabled: "All folders disabled",
      disableAllFoldersTooltip: "Turn off every folder so you can quickly enable just the one you need",
      searchPlaceholder: "Search folders...",
      noFoldersMatch: "No folders found",
      menuTooltip: "Folder actions",
      exportTooltip: "Export folder to .json",
      editTooltip: "Edit folder",
      deleteTooltip: "Delete folder",
      enableTooltip: "Enable / disable folder",
      editTitle: "Edit Folder",
      newTitle: "New Folder (Profile)",
      subtitle: "Organize binds and set an avatar URL",
      nameLabel: "Folder name",
      namePlaceholder: "e.g. Invoker, CS2, Stream",
      iconUrlLabel: "Image URL",
      iconUrlHint: "Direct https://... link (not copied to disk). Falls back to first letter if unreachable.",
      phase2Title: "Awakening · Phase 2",
      phase2Timer: "Timer",
      phase2Infinite: "Infinite",
      phase2DurationLabel: "Phase 2 duration",
      phase2ActiveTimer: (sec) => `Phase 2: ${sec}s`,
      phase2ActiveInfinite: "Phase 2: ∞",
      addAwakeningBtn: "Add Awakening",
      editAwakeningBtn: "Configure",
      activateAwakeningBtn: "Activate",
      deactivateAwakeningBtn: "Deactivate",
      awakeningModalTitle: "Configure Awakening (Phase 2)",
      awakeningModalSubtitle: "Set the activation trigger, duration, and base bind behavior",
      awakeningTriggerPhraseLabel: "Activation phrase (comma-separated synonyms)",
      awakeningTriggerPhrasePlaceholder: "e.g. awaken, ult, phase two",
      awakeningTriggerModeLabel: "Trigger type",
      awakeningTriggerVoice: "Voice",
      awakeningTriggerSound: "Sound (DSP)",
      awakeningSoundHint: "Sound samples can be recorded in the bind editor after saving.",
      awakeningExistingTrigger: (name) => `Trigger: ${name}`,
      keepBaseBindsLabel: "Keep regular phrases active during Awakening",
      keepBaseBindsHint: "When enabled, both Phase 1 and Phase 2 binds stay active together.",
      keepBaseActiveBadge: "P1 + P2 active",
      hideBaseActiveBadge: "P2 only (P1 hidden)",
      hiddenInPhase2Badge: "hidden in P2",
      folderDisabledBadge: "Folder disabled",
      addPhase2SkillBtn: "P2 Skill",
      phase2SkillsCount: (count) => `P2 skills: ${count}`,
      awakeningNoTriggerHint: "Activate manually or add a trigger phrase.",
      resetBtn: "Reset",
      saveBtn: "Save Folder",
      errEmptyName: "Enter a folder name.",
      errEmptyAwakeningPhrase: "Enter an activation phrase for Awakening.",
      folderLabel: "Folder (profile)",
      triggersPhase2Label: "Triggers Phase 2 (Awakening)",
      triggersPhase2Hint: "Performs this bind's action and switches its folder into Phase 2",
      phaseScopeLabel: "Phase activity",
      scopeBoth: "Always",
      scopePhase1: "Phase 1",
      scopePhase2: "Phase 2",
      phase2PhrasesLabel: "Phase 2 phrases (optional, comma-separated)",
      phase2PhrasesPlaceholder: "leave empty to reuse normal phrases",
      phase2BadgeTrigger: "→ P2",
      phase2BadgeScope1: "P1",
      phase2BadgeScope2: "P2",
      phase2LogStart: (name) => `Phase 2 started: "${name}"`,
      phase2LogExpired: (name) => `Phase 2 ended (timer): "${name}"`,
      phase2LogReset: (name) => `Phase 2 reset: "${name}"`,
    },
    catalog: {
      searchPlaceholder: "Search by title, game, or author...",
      sortPopular: "Popular",
      sortNew: "New",
      refreshTooltip: "Refresh catalog",
      publishBtn: "Publish",
      authBtn: "Sign In / Register",
      logoutBtn: "Log Out",
      loading: "Loading catalog…",
      emptyTitle: "No builds found",
      emptyHint: "Try another search query or publish your first folder.",
      byAuthor: (name) => `by ${name}`,
      bindsStat: (count) => `${count} binds`,
      installBtn: "Install",
      installingBtn: "Installing…",
      installedBtn: "Installed",
      likeTooltip: "Like this build",
      likedTooltip: "Remove like",
      dateToday: (time) => `Today, ${time}`,
      dateYesterday: (time) => `Yesterday, ${time}`,
      deleteTooltip: "Delete build from catalog",
      installedNotice: (name) => `Folder "${name}" imported into your binds!`,
      deletedNotice: (name) => `Build "${name}" deleted from catalog.`,
      errEmptyFolderData: "Server returned empty folder data.",
      previewTitle: (name) => `Import review: "${name}"`,
      previewSummary: (total) => `Binds to import: ${total}`,
      previewMacrosHeading: (count) => `Macros in build (${count}) — review all steps:`,
      previewNoMacros: "No macros in this build.",
      previewSanitizedWarning: (launchCount, winKeyBinds, macroSteps, emptyMacros) => {
        const parts: string[] = [];
        if (launchCount > 0) parts.push(`launch actions: ${launchCount}`);
        if (winKeyBinds > 0) parts.push(`Win/Meta/Ctrl+Esc key binds: ${winKeyBinds}`);
        if (macroSteps > 0) parts.push(`Win/Meta/Ctrl+Esc macro steps: ${macroSteps}`);
        if (emptyMacros > 0) parts.push(`emptied macros: ${emptyMacros}`);
        return `Removed during safety sanitization — ${parts.join(", ")}.`;
      },
      previewRemovedStepsBadge: (count) => `steps removed: ${count}`,
      previewEmptyMacroDropped: "Macro dropped entirely (contained only blocked keys).",
      previewConfirmBtn: "Install Build",
      previewCancelBtn: "Cancel",
      loginTitle: "Sign In",
      registerTitle: "Create Account",
      authSubtitle: "Only required to publish or delete your own builds",
      loginTab: "Sign In",
      registerTab: "Register",
      loginLabel: "Email or username",
      loginPlaceholder: "email@example.com or nickname",
      usernameLabel: "Username",
      usernamePlaceholder: "e.g. InvokerMain",
      emailLabel: "Email",
      passwordLabel: "Password",
      loginSubmitBtn: "Sign In",
      registerSubmitBtn: "Register",
      errFillAllFields: "Please fill in all fields.",
      verifyTitle: "Verify Email",
      verifySentTo: (email) => `We sent a 6-digit code to ${email}`,
      verifyCodeLabel: "6-digit verification code",
      verifySubmitBtn: "Verify",
      verifyBackBtn: "Back",
      errInvalidCode: "Enter the 6-digit code from your email.",
      orDivider: "or",
      discordLoginBtn: "Sign in with Discord",
      discordWaiting: "Waiting for browser login...",
      discordWaitingHint: "Complete authorization in the opened Discord tab.",
      discordTimeoutErr: "Discord sign-in timed out (3 min).",
      publishTitle: "Publish Build",
      publishSubtitle: "Share a bind folder with the VoiceBind community catalog",
      selectFolderLabel: "Folder to publish",
      buildNameLabel: "Build name",
      gameLabel: "Game",
      descriptionLabel: "Description",
      descriptionPlaceholder: "Briefly describe voice commands, macros, and Phase 2 setup...",
      publishSafetyNote: "For security, launch binds and local sound WAV samples are automatically excluded before publishing.",
      publishStatsSummary: (kept, exLaunch, stripped) =>
        `Binds included: ${kept} · launch excluded: ${exLaunch} · WAV cleared: ${stripped}`,
      publishSubmitBtn: "Publish",
      publishingBtn: "Publishing…",
      errNoFolderSelected: "Select a folder to publish.",
      publishFolderTooltip: "Publish folder to catalog",
    },
    dock: {
      offlineEngine: (engine, precision) =>
        `${engineShortName(engine)} · ${precision.toUpperCase()}`,
      deepgramHint: "0% CPU · WebSocket",
      groqHint: "0% CPU · HTTP",
      soundOnlyLabel: "Sounds Only",
      soundOnlyHint: "DSP · no STT",
      speechAboveGate: "Speech above Noise Gate",
      waitingCommand: "Waiting for command…",
      microphoneFallback: "Microphone",
      pressListenHint: "Click \"Listen\" to start",
      noiseGateTooltip: "Noise Gate threshold",
      listening: "Listening",
      listen: "Listen",
    },
    binds: {
      missingModelTitle: (engineName, lang, precision) =>
        `${engineName} (${lang} · ${precision.toUpperCase()}) model is not downloaded`,
      missingModelHint:
        "Open Settings to download the selected engine or switch to Cloud API (Groq / Deepgram).",
      checkModels: "Refresh",
      goSettings: "Open Settings",
      searchPlaceholder: "Search by phrase or key...",
      filterAll: "All",
      filterOnly: (lang) => `${lang} only`,
      addBind: "Add Bind",
      soundBadge: "Sound",
      soundDspBadge: "DSP",
      samplesCount: (count) => `${count}/5`,
      holdBadge: (formatted) => `hold ${formatted}`,
      emptyTitle: "No binds added yet",
      emptySearchTitle: "No binds match your search",
      emptyHint: "Click \"Add Bind\", enter voice phrases, and capture a key.",
      forLangMode: (lang) => `(for ${lang} mode)`,
      test: "Test",
      testTooltip: "Test key press",
      testMacroTooltip: "Run macro sequence",
      testLaunchTooltip: "Test launching this app / link",
      editTooltip: "Edit bind",
      deleteTooltip: "Delete bind",
    },
    modal: {
      editTitle: "Edit Bind",
      newTitle: "New Bind",
      subtitle: "Instant key emulation via hardware scan codes",
      modeVoice: "Voice",
      modeSound: "Sound",
      phrasesLabel: "Voice phrases (comma-separated synonyms)",
      phrasesPlaceholder: "e.g. jump, hop",
      soundNameLabel: "Sound trigger name",
      soundNamePlaceholder: "e.g. Bottle pop, clap",
      samplesLabel: "Audio samples (1–5 takes)",
      samplesHint: "Manual recording up to 10 sec (3–5 takes: calm, fast, loud) — edge silence is auto-trimmed",
      recordSoundBtn: "Start Recording",
      stopRecordBtn: "Stop",
      recordingSoundBtn: "Recording…",
      recordingTimer: (elapsed, max) => `${elapsed} / ${max} s`,
      reRecordTooltip: "Re-record take",
      playSampleTooltip: "Play sample",
      stopSampleTooltip: "Stop playback",
      deleteSampleTooltip: "Delete sample",
      trimBtn: "Trim",
      autoTrimBtn: "Auto-Trim",
      denoiseBtn: "Denoise",
      resetSampleBtn: "Reset",
      sampleEditorHint: "Drag the start and end handles to trim the exact region",
      sampleTakeLabel: (idx) => `Take #${idx}`,
      soundThresholdLabel: "Match sensitivity",
      bindThresholdLabel: "Individual sensitivity threshold",
      bindThresholdHint: "Use stricter values for short words (88–95%) and looser ones for long words (72–82%)",
      bindThresholdDefault: "Default (global)",
      holdLabel: (ms) => `Hold (default ${ms} ms)`,
      holdPlaceholder: (ms) => `${ms}`,
      unitMs: "ms",
      unitSec: "sec",
      triggerLangLabel: "Trigger language",
      cooldownLabel: (ms) => `Cooldown, ms (default ${ms})`,
      cooldownPlaceholder: (ms) => `${ms} ms`,
      actionTypeLabel: "Action on trigger",
      actionKey: "Key",
      actionMacro: "Macro",
      actionLaunch: "Launch",
      macroBulkTitle: "Apply to all steps (and default for new)",
      macroApplyAllBtn: "Apply",
      macroHoldRangeLabel: "Hold min / max (ms)",
      macroDelayRangeLabel: "Delay after min / max (ms)",
      macroMinPlaceholder: "min",
      macroMaxPlaceholder: "max (fixed)",
      macroAddKeyBtn: "Add Key",
      macroQuickRecordBtn: "Quick Chain Record",
      macroStopRecordBtn: "Stop Recording",
      macroClearBtn: "Clear",
      macroRecordingHint: "Press keys in sequence (e.g. Q, W, W, R). Press Escape or Stop Recording when done.",
      macroEmptyHint: "Click + Add Key or enable Quick Chain Record (e.g. for combos like Q → W → W → R).",
      macroCaptureStepTooltip: "Click to re-capture this step's key",
      macroHoldShort: "hold",
      macroDelayShort: "delay",
      macroRandomHint: "Leave max blank for a fixed timing. Random timings are rolled independently for every step in the chain.",
      errEmptyMacro: "Add at least one key step to the macro.",
      launchTargetLabel: "App path, URL, or Steam AppID",
      launchTargetPlaceholder: "steam://rungameid/730 or C:\\...\\game.exe",
      browseFileBtn: "Browse",
      launchAutoSteamHint: (uri) => `Auto-formatted: ${uri}`,
      launchCooldownNote: "Launch actions enforce a built-in double-launch guard: minimum 5 sec (5000 ms).",
      keyCaptureLabel: "Key or combination (click field to capture)",
      pressAnyKey: "Press any key or combination…",
      notSelected: "Not selected",
      listeningBadge: "Listening",
      captureBadge: "Capture",
      manualKeyTitle: "Or enter manually (e.g. ctrl+c)",
      quickPresets: "Quick presets:",
      errEmptyPhrases: "Enter at least one voice phrase (comma-separated synonyms).",
      errEmptySoundName: "Enter a name for the sound trigger.",
      errNoSamples: "Record at least one sound sample.",
      errEmptyKey: "Specify or capture a key.",
      errEmptyLaunchTarget: "Enter an app path (.exe/.lnk), URL, or Steam AppID.",
      errMinCooldown: "Cooldown cannot be negative (minimum 0 ms).",
      errInvalidHold: "Hold duration must be between 15 ms and 60 sec.",
      cancel: "Cancel",
      saving: "Saving…",
      save: "Save Bind",
    },
    log: {
      streamActive: "Stream active (events sent only while window is visible)",
      streamPaused: "Listening paused",
      entriesCount: (count) => `Entries: ${count}`,
      clear: "Clear Log",
      emptyTitle: "Live recognition log is empty",
      emptyHint:
        "Start listening and speak a command — partial hypotheses, triggered binds, and exact latency in milliseconds will appear here.",
      launchInfo: (target) => `Launch: ${target}`,
      soundMatchInfo: (pct) => `sound match ${pct}%`,
      matchInfo: (text, pct) => `from "${text}" · match ${pct}%`,
      phraseLabel: (ms) => `phrase ${ms} ms`,
      ms: "ms",
      diagDsp: "DSP + Engine",
      diagBuffer: "Buffer",
      diagQueue: "FIFO",
      diagHoldWait: "Waiting for Hold",
      diagPttMuted: "Discord PTT muted",
      statusAccepted: "ACCEPTED",
      statusDuplicate: "DUPLICATE",
      testWavBtn: "Test WAV",
      testingWavLabel: "Testing WAV…",
      wavSummary: (file, acc, dup, ms) =>
        `WAV "${file}": ${acc} ACCEPTED, ${dup} DUPLICATE (${ms} ms)`,
      emergencyStopLog: "Emergency Stop: FIFO queue cleared and all held keys released",
    },
    settings: {
      uiLanguageTitle: "Interface Language / Язык интерфейса",
      uiLanguageDesc: "Language for UI text and system tray menu (independent of speech language)",
      russianLabel: "Русский",
      englishLabel: "English",
      engineTitle: "Speech Recognition Engine",
      modelReady: (badge) => badge,
      modelMissingBadge: "Not installed",
      localTitle: "Local (Sherpa)",
      localSubtitle: (engine, precision) =>
        `${engineShortName(engine)} · ${precision.toUpperCase()}`,
      localCatalogTitle: "Local Sherpa-ONNX Engines",
      localCatalogSubtitle:
        "Select an engine, install only needed languages on demand, or tune quantization via \"...\"",
      vadReadyBadge: "Silero VAD ready",
      vadAutoBadge: "Silero VAD installs automatically",
      activePill: "Active",
      downloadSmartBtn: (langBadge) => `Download (${langBadge})`,
      downloadGigaamRuBtn: "Download GigaAM v2 (RU)",
      downloadParakeetEnBtn: "Download Parakeet (EN)",
      downloadToneRuBtn: "Download T-one (RU)",
      downloadingLabel: "Downloading…",
      menuBtnTooltip: "Languages, quantization, and disk management",
      menuLanguages: "Languages",
      menuLangRu: "Russian (RU)",
      menuLangEn: "English (EN)",
      menuLangMulti: "Multilingual (RU + EN)",
      menuQuantization: "Quantization",
      menuInt8: "INT8 (Fast)",
      menuFp32: "FP32 (Accurate)",
      menuGigaamInt8Note: "GigaAM v2 (RU) is INT8-only upstream · Parakeet (EN) supports FP32",
      menuGigaamV4Int8Note: "GigaAM v4 (RU+EN) ships with INT8 encoder and FP32 decoder/joiner",
      menuToneFp32Note: "T-one (RU) ships as FP32 only (model.onnx, 8 kHz)",
      toneRuOnlyWarning: "T-one supports Russian only. Switch speech recognition language to RU to trigger Russian binds.",
      toneSwitchToRuBtn: "Switch to RU",
      menuDownloadAction: "Download",
      menuInstalledLabel: "Installed",
      menuDeleteLangTooltip: "Delete this language",
      menuDeleteModel: "Delete model files",
      engines: {
        gigaam_parakeet: {
          title: "GigaAM v2 (RU) / Parakeet (EN) (+ Silero VAD)",
          desc: "Most stable & accurate setup using GigaAM v2 for Russian and Parakeet TDT for English",
          latency: "~200–350 ms",
          badge: "★ Recommended",
          badgeTone: "recommended",
        },
        gigaam_v4: {
          title: "GigaAM v4 (RU + EN) (+ Silero VAD)",
          desc: "Newer offline GigaAM generation (RNN-T INT8) — higher accuracy with simultaneous Russian + English",
          latency: "~200–350 ms",
          badge: "New · RU+EN",
          badgeTone: "stable",
        },
        t_one: {
          title: "T-one (RU Streaming · 8 kHz)",
          desc: "Streaming Russian CTC model (~300 ms blocks, 8 kHz) — triggers directly on partial transcripts without VAD",
          latency: "~150–300 ms",
          badge: "RU · 8 kHz",
          badgeTone: "stable",
        },
        kws: {
          title: "Keyword Spotter (KWS)",
          desc: "Instant trigger strictly on your bound phrases (auto keywords.txt) with zero junk text",
          latency: "~40–100 ms",
          badge: "Ultra-Fast",
          badgeTone: "fast",
        },
        whisper: {
          title: "Whisper Base (+ Silero VAD)",
          desc: "Universal fallback offline multilingual model supporting simultaneous RU + EN",
          latency: "~350–600 ms",
        },
      },
      groqTitle: "Groq / OpenAI",
      groqSubtitle: "Whisper Turbo HTTP · 0% CPU",
      deepgramTitle: "Deepgram",
      deepgramSubtitle: "Live WebSocket · 0% CPU",
      deepgramKeyLabel: "Deepgram API Key",
      groqKeyLabel: "Groq / OpenAI API Key",
      hideKey: "Hide key",
      showKey: "Show key",
      baseUrlLabel: "Base URL",
      modelLabel: "Model",
      deepgramModelLabel: "Deepgram Model (optional)",
      deepgramModelPlaceholder: "nova-2 (or empty for default)",
      testConnection: "Test Connection",
      micSectionTitle: "Microphone & Recognition Tuning",
      inputDeviceLabel: "Input Device (Microphone)",
      systemDefault: "System Default",
      defaultSuffix: "(default)",
      refreshMicsTooltip: "Refresh microphone list",
      noiseGateLabel: "Noise Gate (silence threshold)",
      noiseSuppressionTitle: "Noise Suppression (High-Pass + soft gate)",
      noiseSuppressionDesc:
        "Cuts rumble < 80 Hz and quiet background hiss. Keep off so crisp clicks, claps, and whistles stay untouched.",
      priorityLabel: "Recognition Mode",
      prioritySpeechFirst: "AI → Sounds",
      prioritySpeechFirstDesc: "Speech first, then sounds",
      prioritySoundFirst: "Sounds → AI",
      prioritySoundFirstDesc: "Sounds first, then speech",
      prioritySpeechOnly: "AI Only",
      prioritySpeechOnlyDesc: "DSP fully disabled",
      prioritySoundOnly: "Sounds Only",
      prioritySoundOnlyDesc: "Speech AI & VAD disabled",
      phase2ResetHotkeyLabel: "Phase 2 Reset Hotkey",
      phase2ResetHotkeyHint: "Global key (works in fullscreen games): cancels timer or infinite Phase 2",
      emergencyStopLabel: "Emergency Stop Hotkey",
      emergencyStopHint: "Global hotkey: immediately clears the FIFO macro queue and sends KeyUp for every held key",
      listenModeTitle: "Listening Mode (Discord Protection)",
      listenModeAlways: "Always Listening",
      listenModeAlwaysDesc: "Always active across any window",
      listenModeHold: "Hold to Listen",
      listenModeHoldDesc: "Active only while key is held",
      holdKeyLabel: "Hold key",
      discordPttTitle: "Discord PTT Suppression",
      discordPttDesc: "Temporarily mutes bind triggers while your Discord Push-to-Talk key is held (global in any window).",
      discordPttKeyLabel: "PTT key",
      threeModesTitle: "Quick Engine Mode",
      modeInstantTitle: "Instant · Online DTW",
      modeInstantDesc: "10–20 ms · clicks, whistles, samples",
      modeFastWordsTitle: "Fast Words · Streaming",
      modeFastWordsDesc: "Continuous word combos without pauses (KWS)",
      modeAccurateTitle: "Accurate · GigaAM",
      modeAccurateDesc: "Longer arbitrary phrases",
      hotwordsLabel: "Hotwords Boost (bind biasing)",
      cooldownLabel: "Trigger Cooldown",
      keyHoldLabel: "Key Hold Duration (for games)",
      fuzzyLabel: "Fuzzy Match Threshold (strsim)",
      groqVadLabel: "End-of-Speech Silence (Groq VAD)",
      bgSectionTitle: "Background & GPU Optimization",
      minimizeToTrayTitle: "Minimize to tray on close",
      minimizeToTrayDesc:
        "Clicking \"X\" hides the window to the system tray — WebView uses 0% GPU while binds keep running.",
      simpleGlassTitle: "Simplified Glass (GPU Saver)",
      simpleGlassDesc:
        "Disables backdrop-filter blur to reduce GPU load during demanding games.",
      startupAnimationTitle: "Startup Animation",
      startupAnimationDesc:
        "Cinematic Discord Phoenix-style splash overlay when VoiceBind launches.",
      replayStartupBtn: "Replay",
      msUnit: "ms",
    },
    tooltips: {
      noiseGate: {
        title: "Noise Gate (RMS Threshold)",
        body: "Microphone background noise filter for keyboard clicks and fans. At 0 the gate is disabled (all audio passes through); setting it too high may clip soft word beginnings.",
      },
      noiseSuppression: {
        title: "Streaming Noise Suppression",
        body: "Lightweight causal 80 Hz high-pass and soft background floor filter. May attenuate short clicks and whistles — disabled by default.",
      },
      recognitionPriority: {
        title: "Recognition Mode",
        body: "AI → Sounds and Sounds → AI set the check order without double-triggering. AI Only completely disables DSP. Sounds Only turns off speech AI/VAD and lets you listen even with no speech model installed.",
      },
      hotwords: {
        title: "Hotwords Boost",
        body: "Controls how strongly the neural decoder biases similar sounds toward your bound phrases. Higher values boost recall in noisy rooms, but can increase false triggers.",
      },
      cooldown: {
        title: "Trigger Cooldown",
        body: "Pause window in milliseconds after a bind triggers (can be set to 0 ms for instant repeats). Launch actions always keep a 5000 ms safety guard.",
      },
      keyHold: {
        title: "Key Hold Duration",
        body: "How long (in ms) the key stays pressed between KeyDown and KeyUp. Crucial for games that ignore ultra-short synthetic taps (typically 30–100 ms).",
      },
      fuzzyThreshold: {
        title: "Fuzzy Match Threshold (strsim)",
        body: "How closely the spoken transcript must match your bind phrase. Lowering to ~75–84% allows slight pronunciation or ASR typos to still trigger cleanly.",
      },
      groqVad: {
        title: "End-of-Speech Silence (Groq VAD)",
        body: "Trailing silence duration before sending the utterance to Groq/OpenAI. Lower is faster, higher prevents cutting off pauses between words.",
      },
      quantizationOverview: {
        title: "Model Quantization (INT8 / FP32)",
        body: "INT8 is lightweight and ultra-fast for gaming. FP32 uses full uncompressed weights for slightly higher accuracy at higher CPU and RAM cost.",
      },
      quantizationInt8: {
        title: "INT8 — Fast",
        body: "Lightweight quantized weights: lowest latency (~50–100 ms), tiny RAM footprint, and minimal CPU usage while gaming.",
      },
      quantizationFp32: {
        title: "FP32 — Accurate",
        body: "Full-precision uncompressed weights: marginally better accuracy on tricky words or accents, with heavier CPU and RAM usage.",
      },
      holdPerBind: {
        title: "Per-Bind Key Hold Duration",
        body: "Leave empty to use the global setting, or enter a custom duration in ms or sec (e.g. 2.5 sec). Long holds run asynchronously without blocking speech or sound recognition.",
      },
      soundThreshold: {
        title: "Sound Match Threshold",
        body: "Minimum spectrogram similarity against your recorded samples (default 78%). Higher values reduce false triggers from speech/noise; lower makes matching more forgiving.",
      },
      steamAppId: {
        title: "Where to find Steam AppID",
        body: "Open the game's Steam Store page: the AppID is the number in the URL, e.g. store.steampowered.com/app/730/ (type just 730 or steam://rungameid/730).",
      },
      simpleGlass: {
        title: "Simplified Glass (GPU Saver)",
        body: "Disables background blur (backdrop-filter) to minimize GPU overhead while playing demanding games or recording.",
      },
      engines: {
        gigaam_parakeet: {
          title: "GigaAM v2 (RU) / Parakeet TDT (EN)",
          body: "Highlights: top stability & accuracy — dedicated models for Russian (GigaAM v2) and English (Parakeet TDT) paired with Silero VAD.",
        },
        gigaam_v4: {
          title: "GigaAM v4 (RU + EN) · RNN-T INT8",
          body: "Highlights: newer GigaAM generation (ai-sage/GigaAM-v4, sherpa-onnx NeMo Transducer export). Runs offline with Silero VAD for bilingual RU+EN recognition without switching languages.",
        },
        t_one: {
          title: "T-one (RU Streaming · 8 kHz)",
          body: "Highlights: streaming Russian CTC model from VoiceKit (~300 ms blocks, 8 kHz). Matches commands on partial transcripts without waiting for Silero VAD.",
        },
        kws: {
          title: "Keyword Spotter (KWS)",
          body: "Highlights: ultra-fast trigger spotting strictly your bound phrases via keywords.txt and ignoring background speech.",
        },
        whisper: {
          title: "Whisper Base + Silero VAD",
          body: "Highlights: universal fallback offline Whisper model supporting RU + EN together with strong background noise tolerance.",
        },
      },
    },
    btnTooltips: {
      sidebar: {
        collapse: "Collapse the sidebar into a compact icon rail",
        expand: "Expand the sidebar to show labels and folder controls",
        toTray: "Hide the window to the system tray (0% GPU while listening stays active)",
        navBinds: "View and manage voice and sound binds",
        navCatalog: "Browse and install community bind packs",
        navLog: "Open the live recognition log and latency diagnostics",
        navSettings: "Configure speech engines, microphone, and hotkeys",
        foldersToggle: "Collapse or expand the folder list",
        allFolders: "Show binds from every folder at once",
        addFolder: "Create a new folder (profile) to organize binds",
        importFolder: "Import a bind folder from a local .json file",
        disableAllFolders: "Disable all folders at once so you can turn on only the ones you need",
        allFoldersOff: "All folders are currently disabled — toggle a folder on to activate it",
        folderToggle: "Enable or disable all binds inside this folder",
        folderMenu: "Folder actions: edit, export, publish, or delete",
        menuEdit: "Edit the folder name and avatar URL",
        menuExport: "Export this folder and its binds to a .json file",
        menuPublish: "Publish this folder to the VoiceBind catalog",
        menuDelete: "Delete this folder (its binds move to the default folder)",
        listenStart: "Start capturing microphone audio and recognizing commands",
        listenStop: "Stop listening to the microphone",
        langRu: "Switch speech recognition language to Russian",
        langEn: "Switch speech recognition language to English",
      },
      binds: {
        folderToggle: "Enable or disable all binds in the selected folder",
        filterAll: "Show binds for all languages",
        filterCurrent: "Show only binds matching the active speech language",
        addBind: "Create a new voice or sound bind",
        recheckModels: "Re-check downloaded local model files on disk",
        goSettings: "Open Settings to download a model or switch to Cloud API",
        addAwakening: "Configure the trigger phrase, duration, and behavior for Phase 2 (Awakening)",
        editAwakening: "Edit Awakening settings for this folder",
        activateAwakening: "Manually activate Phase 2 (Awakening) for this folder",
        deactivateAwakening: "Deactivate Phase 2 and return to base binds",
        addPhase2Skill: "Add a new bind scoped to Phase 2 (Awakening) only",
        keepBaseToggle: "When enabled, Phase 1 binds stay active alongside Phase 2 skills",
        testKey: "Trigger the assigned key press right now",
        testMacro: "Run the entire macro sequence now",
        testLaunch: "Test launching the target app or link",
        editBind: "Open the editor for this bind",
        deleteBind: "Permanently delete this bind",
        toggleBind: "Enable or temporarily disable this bind",
      },
      catalog: {
        sortPopular: "Show builds sorted by popularity and likes",
        sortNew: "Show the most recently published builds first",
        refresh: "Force a fresh fetch from the catalog (bypasses the 60s cache)",
        publish: "Share one of your folders with the community catalog",
        auth: "Sign in or register to publish and manage your own builds",
        logout: "Sign out of your catalog account on this device",
        install: "Download the build and open the safety review dialog before importing",
        like: "Like this build",
        unlike: "Remove your like from this build",
        deleteBuild: "Delete your published build from the catalog",
        previewCancel: "Close the review dialog without importing",
        previewConfirm: "Confirm importing sanitized binds into a new folder",
        discordLogin: "Sign in with Discord in your default browser",
        loginTab: "Switch to email/username sign in",
        registerTab: "Switch to creating a new account",
        loginSubmit: "Sign in to your catalog account",
        registerSubmit: "Create an account and email a 6-digit verification code",
        verifyBack: "Return to the login / registration form",
        verifySubmit: "Verify your email using the 6-digit code",
        publishSubmit: "Upload the sanitized build (launch binds and WAVs excluded)",
        gamePreset: "Use this game name",
      },
      log: {
        testWav: "Run a WAV file through the active engine without pressing real keys",
        clear: "Clear log entries and reset the trigger counter",
      },
      settings: {
        modeInstant: "Ultra-fast matching by recorded sound samples (Online DTW, no STT)",
        modeFastWords: "Streaming spotter that matches strictly your bound phrases (Sherpa KWS)",
        modeAccurate: "Highest speech recognition accuracy (GigaAM v2 / Parakeet TDT)",
        sttLocal: "Offline recognition on your PC via Sherpa-ONNX (no internet needed)",
        sttGroq: "Cloud recognition via Groq / OpenAI HTTP API (0% CPU)",
        sttDeepgram: "Streaming cloud recognition via Deepgram WebSocket (0% CPU)",
        refreshMics: "Refresh the list of connected microphones",
        showKey: "Show API key",
        hideKey: "Hide API key",
        testCloud: "Send a test request to verify your API key and connectivity",
        listenAlways: "Keep recognizing commands continuously while listening is on",
        listenHold: "Recognize commands only while the assigned key is held down",
        captureHoldKey: "Click to assign the Hold-to-Listen key",
        discordPttToggle: "Suppress bind triggers while holding your Discord Push-to-Talk key",
        capturePttKey: "Click to assign the same Push-to-Talk key used in Discord",
        captureResetKey: "Click to assign the global hotkey that resets Phase 2 (Awakening)",
        captureEmergencyKey: "Click to assign the hotkey that releases held keys and stops macros",
        minimizeToTray: "Minimize to the system tray on close instead of exiting",
        startupAnimation: "Play the short neon splash animation when VoiceBind launches",
        replayStartup: "Replay the startup splash animation right now",
        uiLangRu: "Switch interface text to Russian",
        uiLangEn: "Switch interface text to English",
      },
      engine: {
        downloadModel: "Download this engine's files into app data",
        downloadMissingLang: "Download the missing language pack for your current speech language",
        menuBtn: "Choose languages, quantization (INT8 / FP32), or delete model files",
        menuDownloadLang: "Download this language pack",
        menuDeleteLang: "Delete only this language's files from disk",
        deleteAllModel: "Delete all downloaded files for this engine",
        switchToRu: "Switch speech recognition language to RU (required for T-one)",
      },
      modal: {
        modeVoice: "Trigger using spoken words or phrases",
        modeSound: "Trigger using a recorded sound sample (clap, pop, or short word)",
        triggerLangRu: "Bind is active only in Russian recognition mode",
        triggerLangEn: "Bind is active only in English recognition mode",
        triggerLangAll: "Bind is active in both language modes",
        resetThreshold: "Reset custom threshold and fall back to the global setting",
        recordSound: "Start recording a sound sample from your microphone (up to 10s)",
        stopRecord: "Stop recording and save this take",
        actionKey: "Press and hold a single key or combo (e.g. Ctrl+C)",
        actionMacro: "Execute a sequence of keys with fixed or random delays",
        actionLaunch: "Launch an app, Steam game (by AppID), or URL",
        holdUnitMs: "Enter key hold duration in milliseconds",
        holdUnitSec: "Enter key hold duration in seconds",
        captureKey: "Click and press the desired key or shortcut on your keyboard",
        presetKey: "Quickly fill in this key or combo",
        browseFile: "Pick an executable (.exe) or shortcut (.lnk) from disk",
        triggersPhase2: "Triggering this bind switches its folder into Phase 2 (Awakening)",
        scopeBoth: "Bind stays active in both Phase 1 and Phase 2",
        scopePhase1: "Bind runs only in Phase 1 (unless Keep Base Binds is enabled)",
        scopePhase2: "Bind runs only while Phase 2 (Awakening) is active",
        saveBind: "Save this bind and apply it to live recognition",
        cancel: "Close without saving changes",
        samplePlay: "Play this sound sample",
        sampleStop: "Stop sample playback",
        sampleReRecord: "Re-record this take from your microphone",
        sampleDelete: "Delete this recorded sample",
        sampleTrim: "Trim the sample to the selected start and end markers",
        sampleAutoTrim: "Automatically trim leading and trailing silence",
        sampleDenoise: "Reduce background noise and low-frequency hum",
        sampleReset: "Restore the original recording before edits",
        macroApplyAll: "Apply the hold and delay ranges above to every step",
        macroAddKey: "Append a new key step to the macro",
        macroQuickRecord: "Record keypresses sequentially as macro steps (Esc stops)",
        macroStopRecord: "Stop recording the key sequence",
        macroClear: "Remove all steps from this macro",
        macroCaptureStep: "Click to rebind the key for this step",
        macroMoveUp: "Move this step earlier in the sequence",
        macroMoveDown: "Move this step later in the sequence",
        macroDeleteStep: "Delete this step from the macro",
        folderSave: "Save folder name and icon",
        awakeningSave: "Save the Awakening trigger and Phase 2 settings for this folder",
      },
    },
  },
};

export function getTranslations(uiLanguage: UiLanguage | null | undefined): Translations {
  return TRANSLATIONS[uiLanguage === "en" ? "en" : "ru"];
}
