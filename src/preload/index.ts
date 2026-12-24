import type { CourseDownloadProgress } from "../shared/course-materials";
import { contextBridge, ipcRenderer } from "electron";
import { IPC_CHANNELS, type DesktopApi, type SchoolLoginSuccess } from "../shared/desktop-api";
import type { DeviceSettingsSnapshot } from "../shared/device-settings";
import type { HomeGreetingCopy } from "../shared/home-greeting";
import type { Localization } from "../shared/localization.mjs";
import type { SyncStatus } from "../shared/sync-status";
import type { TlsPinPrompt } from "../shared/tls-pins";

const api: DesktopApi = {
  takeTimetableLink: () => ipcRenderer.invoke(IPC_CHANNELS.takeTimetableLink),
  onTimetableLinkAvailable: (listener) => {
    const notify = () => listener();
    ipcRenderer.on(IPC_CHANNELS.timetableLinkAvailable, notify);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.timetableLinkAvailable, notify);
  },
  getAppVersion: () => ipcRenderer.invoke(IPC_CHANNELS.getAppVersion),
  getLocalization: () => ipcRenderer.invoke(IPC_CHANNELS.getLocalization),
  setAppLanguage: (language) => ipcRenderer.invoke(IPC_CHANNELS.setAppLanguage, language),
  onLocalizationChanged: (listener) => {
    const notify = (_event: unknown, localization: Localization) => listener(localization);
    ipcRenderer.on(IPC_CHANNELS.localizationChanged, notify);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.localizationChanged, notify);
  },
  openSettingsWindow: () => ipcRenderer.invoke(IPC_CHANNELS.openSettingsWindow),
  openLicensesWindow: () => ipcRenderer.invoke(IPC_CHANNELS.openLicensesWindow),
  getLicenses: () => ipcRenderer.invoke(IPC_CHANNELS.getLicenses),
  openLicenseWebsite: (identity) => ipcRenderer.invoke(IPC_CHANNELS.openLicenseWebsite, identity),
  getDeviceSettings: () => ipcRenderer.invoke(IPC_CHANNELS.getDeviceSettings),
  setDeviceSetting: (key, value) => ipcRenderer.invoke(IPC_CHANNELS.setDeviceSetting, key, value),
  onDeviceSettingsChanged: (listener) => {
    const notify = (_event: unknown, settings: DeviceSettingsSnapshot) => listener(settings);
    ipcRenderer.on(IPC_CHANNELS.deviceSettingsChanged, notify);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.deviceSettingsChanged, notify);
  },
  getUpdateRequired: () => ipcRenderer.invoke(IPC_CHANNELS.getUpdateRequired),
  onUpdateRequired: (listener) => {
    const notify = () => listener();
    ipcRenderer.on(IPC_CHANNELS.updateRequired, notify);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.updateRequired, notify);
  },
  getMoodleCacheSize: () => ipcRenderer.invoke(IPC_CHANNELS.getMoodleCacheSize),
  clearMoodleCache: () => ipcRenderer.invoke(IPC_CHANNELS.clearMoodleCache),
  getBackendEndpoint: () => ipcRenderer.invoke(IPC_CHANNELS.getBackendEndpoint),
  getHomeGreeting: () => ipcRenderer.invoke(IPC_CHANNELS.getHomeGreeting),
  refreshHomeGreeting: () => ipcRenderer.invoke(IPC_CHANNELS.refreshHomeGreeting),
  onHomeGreetingChanged: (listener) => {
    const notify = (_event: unknown, copy: HomeGreetingCopy | undefined) => listener(copy);
    ipcRenderer.on(IPC_CHANNELS.homeGreetingChanged, notify);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.homeGreetingChanged, notify);
  },
  saveBackendEndpoint: (value) => ipcRenderer.invoke(IPC_CHANNELS.saveBackendEndpoint, value),
  resetBackendEndpoint: () => ipcRenderer.invoke(IPC_CHANNELS.resetBackendEndpoint),
  confirmBackendEndpointChange: () => ipcRenderer.invoke(IPC_CHANNELS.confirmBackendEndpointChange),
  openTigerDuckWebsite: () => ipcRenderer.invoke(IPC_CHANNELS.openTigerDuckWebsite),
  copyTimetableShareLink: (link) => ipcRenderer.invoke(IPC_CHANNELS.copyTimetableShareLink, link),
  copyCourseDetail: (value) => ipcRenderer.invoke(IPC_CHANNELS.copyCourseDetail, value),
  openAboutLink: (link) => ipcRenderer.invoke(IPC_CHANNELS.openAboutLink, link),
  setScreenCaptureProtected: (isProtected) => ipcRenderer.invoke(IPC_CHANNELS.setScreenCaptureProtected, isProtected),
  getTlsPinPrompt: () => ipcRenderer.invoke(IPC_CHANNELS.getTlsPinPrompt),
  onTlsPinPromptChanged: (listener) => {
    const notify = (_event: unknown, prompt: TlsPinPrompt | null) => listener(prompt);
    ipcRenderer.on(IPC_CHANNELS.tlsPinPromptChanged, notify);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.tlsPinPromptChanged, notify);
  },
  answerTlsPinPrompt: (id, proceed) => ipcRenderer.invoke(IPC_CHANNELS.answerTlsPinPrompt, id, proceed),
  openServerStatus: () => ipcRenderer.invoke(IPC_CHANNELS.openServerStatus),
  getCachedBulletinList: () => ipcRenderer.invoke(IPC_CHANNELS.getCachedBulletinList),
  listBulletins: (cursor) => ipcRenderer.invoke(IPC_CHANNELS.listBulletins, cursor),
  getBulletinTaxonomy: () => ipcRenderer.invoke(IPC_CHANNELS.getBulletinTaxonomy),
  getCachedBulletin: (id) => ipcRenderer.invoke(IPC_CHANNELS.getCachedBulletin, id),
  getBulletin: (id) => ipcRenderer.invoke(IPC_CHANNELS.getBulletin, id),
  openBulletinSource: (id) => ipcRenderer.invoke(IPC_CHANNELS.openBulletinSource, id),
  openBulletinLink: (url) => ipcRenderer.invoke(IPC_CHANNELS.openBulletinLink, url),
  getReadBulletinIds: () => ipcRenderer.invoke(IPC_CHANNELS.getReadBulletinIds),
  setBulletinsRead: (ids, isRead) => ipcRenderer.invoke(IPC_CHANNELS.setBulletinsRead, ids, isRead),
  signInToSchool: (studentId, password, tigerSyncEnabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.signInToSchool, studentId, password, tigerSyncEnabled),
  getSchoolStudentId: () => ipcRenderer.invoke(IPC_CHANNELS.getSchoolStudentId),
  getCachedScoreHistory: () => ipcRenderer.invoke(IPC_CHANNELS.getCachedScoreHistory),
  getScoreHistory: () => ipcRenderer.invoke(IPC_CHANNELS.getScoreHistory),
  refreshScoreHistory: () => ipcRenderer.invoke(IPC_CHANNELS.refreshScoreHistory),
  getCachedInformationSystem: (language) => ipcRenderer.invoke(IPC_CHANNELS.getCachedInformationSystem, language),
  getInformationSystem: (language, forceRefresh) => ipcRenderer.invoke(IPC_CHANNELS.getInformationSystem, language, forceRefresh),
  openInformationSystemLink: (url) => ipcRenderer.invoke(IPC_CHANNELS.openInformationSystemLink, url),
  onSchoolAccountChanged: (listener) => {
    const notify = (_event: unknown, login: SchoolLoginSuccess | null) => listener(login);
    ipcRenderer.on(IPC_CHANNELS.schoolAccountChanged, notify);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.schoolAccountChanged, notify);
  },
  getCachedAssignments: () => ipcRenderer.invoke(IPC_CHANNELS.getCachedAssignments),
  getAssignmentSemester: () => ipcRenderer.invoke(IPC_CHANNELS.getAssignmentSemester),
  getCachedCalendar: () => ipcRenderer.invoke(IPC_CHANNELS.getCachedCalendar),
  refreshAssignments: (partOfGlobalRefresh = false) =>
    ipcRenderer.invoke(IPC_CHANNELS.refreshAssignments, partOfGlobalRefresh),
  hurryTransientReads: () => ipcRenderer.invoke(IPC_CHANNELS.hurryTransientReads),
  openAssignmentInMoodle: (id) => ipcRenderer.invoke(IPC_CHANNELS.openAssignmentInMoodle, id),
  refreshCalendar: () => ipcRenderer.invoke(IPC_CHANNELS.refreshCalendar),
  signOut: () => ipcRenderer.invoke(IPC_CHANNELS.signOut),
  deletesUnsyncedData: () => ipcRenderer.invoke(IPC_CHANNELS.deletesUnsyncedData),
  getTigerSyncPreferences: () => ipcRenderer.invoke(IPC_CHANNELS.getTigerSyncPreferences),
  setTigerSyncPreferences: (patch) => ipcRenderer.invoke(IPC_CHANNELS.setTigerSyncPreferences, patch),
  penPalLastSharingDevice: () => ipcRenderer.invoke(IPC_CHANNELS.penPalLastSharingDevice),
  confirmTigerSyncOff: (which) => ipcRenderer.invoke(IPC_CHANNELS.confirmTigerSyncOff, which),
  getTigerSyncConflict: () => ipcRenderer.invoke(IPC_CHANNELS.getTigerSyncConflict),
  resolveTigerSyncConflict: (keepLocal) => ipcRenderer.invoke(IPC_CHANNELS.resolveTigerSyncConflict, keepLocal),
  getAssignmentMarkConflict: () => ipcRenderer.invoke(IPC_CHANNELS.getAssignmentMarkConflict),
  resolveAssignmentMarkConflict: (keepLocal) =>
    ipcRenderer.invoke(IPC_CHANNELS.resolveAssignmentMarkConflict, keepLocal),
  requestTigerSync: (joinRunning = false) => ipcRenderer.invoke(IPC_CHANNELS.requestTigerSync, joinRunning),
  getSyncStatus: () => ipcRenderer.invoke(IPC_CHANNELS.getSyncStatus),
  onSyncStatusChanged: (listener) => {
    const notify = (_event: unknown, status: SyncStatus) => listener(status);
    ipcRenderer.on(IPC_CHANNELS.syncStatusChanged, notify);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.syncStatusChanged, notify);
  },
  onCoursesSynced: (listener) => {
    const notify = () => listener();
    ipcRenderer.on(IPC_CHANNELS.coursesSynced, notify);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.coursesSynced, notify);
  },
  getCourseCatalog: (semester) => ipcRenderer.invoke(IPC_CHANNELS.getCourseCatalog, semester),
  deleteCourse: (semester, courseNo) => ipcRenderer.invoke(IPC_CHANNELS.deleteCourse, semester, courseNo),
  setCatalogCourseAdded: (semester, courseNo, added) => ipcRenderer.invoke(IPC_CHANNELS.setCatalogCourseAdded, semester, courseNo, added),
  timetableShareTerms: () => ipcRenderer.invoke(IPC_CHANNELS.timetableShareTerms),
  timetableSemesters: () => ipcRenderer.invoke(IPC_CHANNELS.timetableSemesters),
  historicalTimetable: (semester) => ipcRenderer.invoke(IPC_CHANNELS.historicalTimetable, semester),
  refreshTimetable: (partOfGlobalRefresh = false) =>
    ipcRenderer.invoke(IPC_CHANNELS.refreshTimetable, partOfGlobalRefresh),
  downloadedCourseFile: (action, semester, courseNo, url, source = "materials") => ipcRenderer.invoke(IPC_CHANNELS.downloadedCourseFile, action, semester, courseNo, url, source),
  onCourseDownloadsChanged: listener => {
    const notify = (_event: unknown, progress: CourseDownloadProgress[]) => listener(progress);
    ipcRenderer.on(IPC_CHANNELS.courseDownloadsChanged, notify);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.courseDownloadsChanged, notify);
  },
  getCourseDownloads: () => ipcRenderer.invoke(IPC_CHANNELS.getCourseDownloads),
  openCourseFile: (semester, courseNo, url, cancel = false, source = "materials") =>
    ipcRenderer.invoke(IPC_CHANNELS.openCourseFile, semester, courseNo, url, cancel, source),
  dragCourseFile: (semester, courseNo, url, source = "materials") => ipcRenderer.invoke(IPC_CHANNELS.dragCourseFile, semester, courseNo, url, source),
  forgetPendingCourseFileOpen: () => ipcRenderer.invoke(IPC_CHANNELS.forgetPendingCourseFileOpen),
  getCourseMaterials: (semester, courseNo) => ipcRenderer.invoke(IPC_CHANNELS.getCourseMaterials, semester, courseNo),
  getSavedMoodlePage: (page, ...ids) => ipcRenderer.invoke(IPC_CHANNELS.getSavedMoodlePage, page, ...ids),
  getCachedCourseMoodleAssignments: (semester, courseNo) => ipcRenderer.invoke(IPC_CHANNELS.getCachedCourseMoodleAssignments, semester, courseNo),
  getAnnouncementSummary: (semester, courseNo) => ipcRenderer.invoke(IPC_CHANNELS.getAnnouncementSummary, semester, courseNo),
  getCourseAnnouncements: (semester, courseNo) => ipcRenderer.invoke(IPC_CHANNELS.getCourseAnnouncements, semester, courseNo),
  getCourseForums: (semester, courseNo) => ipcRenderer.invoke(IPC_CHANNELS.getCourseForums, semester, courseNo),
  markDiscussionViewed: (id, ...course) => ipcRenderer.invoke(IPC_CHANNELS.markDiscussionViewed, id, ...course),
  getDiscussionPosts: id => ipcRenderer.invoke(IPC_CHANNELS.getDiscussionPosts, id),
  getForumDiscussions: forumId => ipcRenderer.invoke(IPC_CHANNELS.getForumDiscussions, forumId),
  getCourseMoodleGrades: (semester, courseNo) => ipcRenderer.invoke(IPC_CHANNELS.getCourseMoodleGrades, semester, courseNo),
  openMemberPicture: (semester, courseNo, id) => ipcRenderer.invoke(IPC_CHANNELS.openMemberPicture, semester, courseNo, id),
  getMemberProfile: (semester, courseNo, id) => ipcRenderer.invoke(IPC_CHANNELS.getMemberProfile, semester, courseNo, id),
  getCourseMembers: (semester, courseNo) => ipcRenderer.invoke(IPC_CHANNELS.getCourseMembers, semester, courseNo),
  openCourseMaterial: (module, cmid) => ipcRenderer.invoke(IPC_CHANNELS.openCourseMaterial, module, cmid),
  getCourseMoodleAssignments: (semester, courseNo) => ipcRenderer.invoke(IPC_CHANNELS.getCourseMoodleAssignments, semester, courseNo),
  openForumDiscussion: id => ipcRenderer.invoke(IPC_CHANNELS.openForumDiscussion, id),
  openMoodleActivity: activity => ipcRenderer.invoke(IPC_CHANNELS.openMoodleActivity, activity),
  openCourseMoodleAssignment: cmid => ipcRenderer.invoke(IPC_CHANNELS.openCourseMoodleAssignment, cmid),
  hasMoodleCourse: (semester, courseNo) => ipcRenderer.invoke(IPC_CHANNELS.hasMoodleCourse, semester, courseNo),
  getCourseMoodleSummary: (semester, courseNo) => ipcRenderer.invoke(IPC_CHANNELS.getCourseMoodleSummary, semester, courseNo),
  openMoodleCourse: (semester, courseNo) => ipcRenderer.invoke(IPC_CHANNELS.openMoodleCourse, semester, courseNo),
  getCourseSyllabus: (semester, courseNo) => ipcRenderer.invoke(IPC_CHANNELS.getCourseSyllabus, semester, courseNo),
  openCourseWebsite: url => ipcRenderer.invoke(IPC_CHANNELS.openCourseWebsite, url),
  getImportedTimetables: () => ipcRenderer.invoke(IPC_CHANNELS.getImportedTimetables),
  getOwnNickname: () => ipcRenderer.invoke(IPC_CHANNELS.getOwnNickname),
  onPenPalsSynced: (listener) => {
    const notify = () => listener();
    ipcRenderer.on(IPC_CHANNELS.penPalsSynced, notify);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.penPalsSynced, notify);
  },
  importTimetable: (code, nickname, replaceId) => ipcRenderer.invoke(IPC_CHANNELS.importTimetable, code, nickname, replaceId),
  renameImportedTimetable: (id, nickname) => ipcRenderer.invoke(IPC_CHANNELS.renameImportedTimetable, id, nickname),
  deleteImportedTimetable: id => ipcRenderer.invoke(IPC_CHANNELS.deleteImportedTimetable, id),
  getCachedTimetable: () => ipcRenderer.invoke(IPC_CHANNELS.getCachedTimetable),
  getCachedCourseChanges: () => ipcRenderer.invoke(IPC_CHANNELS.getCachedCourseChanges),
  refreshCourseChanges: () => ipcRenderer.invoke(IPC_CHANNELS.refreshCourseChanges),
  getCourseOverrides: () => ipcRenderer.invoke(IPC_CHANNELS.getCourseOverrides),
  reassignCourseColors: () => ipcRenderer.invoke(IPC_CHANNELS.reassignCourseColors),
  saveCourseOverride: (semester, courseNo, edit) =>
    ipcRenderer.invoke(IPC_CHANNELS.saveCourseOverride, semester, courseNo, edit),
  getAssignmentPersonalMarks: () => ipcRenderer.invoke(IPC_CHANNELS.getAssignmentPersonalMarks),
  setAssignmentPersonalMark: (id, mark) => ipcRenderer.invoke(IPC_CHANNELS.setAssignmentPersonalMark, id, mark),
  onMoodleCacheCleared: listener => {
    const notify = () => listener();
    ipcRenderer.on(IPC_CHANNELS.moodleCacheCleared, notify);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.moodleCacheCleared, notify);
  },
  onAssignmentMarksSynced: (listener) => {
    const notify = () => listener();
    ipcRenderer.on(IPC_CHANNELS.assignmentMarksSynced, notify);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.assignmentMarksSynced, notify);
  },
};

contextBridge.exposeInMainWorld("tigerDuck", api);
