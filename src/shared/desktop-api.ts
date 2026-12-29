import type { CourseDownloadProgress } from "./course-materials";
import type { CourseMaterialsPage } from "./course-materials";
import type { AnnouncementSummary, CourseAnnouncement } from "./course-announcements";
import type { MoodleActivity, MoodleGradeReport } from "./moodle-grades";
import type { CourseMember, MemberProfile } from "./course-members";
import type { SharedTimetable } from "./timetable-share";
import type { CourseSyllabus } from "./course-syllabus";
import type { AboutLink } from "./about-links";
import type { AssignmentPersonalMark, AssignmentPersonalMarks } from "./assignment-personal-marks";
import type { AssignmentError, AssignmentRefresh, AssignmentSnapshot, CourseMoodleAssignment } from "./assignments";
import type { BackendEndpointSaveResult, BackendEndpointState } from "./backend-endpoint";
import type { HomeGreetingCopy } from "./home-greeting";
import type { BulletinDetail, BulletinListResult, BulletinTaxonomy, CachedBulletinPage } from "./bulletins";
import type { CalendarRefreshResult, CalendarSnapshot } from "./calendar";
import type { CourseChanges } from "./course-changes";
import type { CourseOverride, CourseOverrideEdit, CourseOverrides } from "./course-overrides";
import type { DeviceSettingKey, DeviceSettings, DeviceSettingsSnapshot } from "./device-settings";
import type { CachedInformationSystem, InformationSystemLanguage, InformationSystemResult } from "./information-system";
import type { LicenseCatalog } from "./licenses";
import type { Localization } from "./localization.mjs";
import type { ScoreHistoryResult, ScoreHistorySnapshot } from "./score-history";
import type { SyncStatus } from "./sync-status";
import type { CatalogConflict, CatalogCourse, CachedTimetable, ImportedTimetable, TimetableRefresh } from "./timetable";
import type { TlsPinPrompt } from "./tls-pins";
import type { AssignmentMarkConflictItem, SyncOffSwitch, TigerSyncConflict, TigerSyncPreferences, TigerSyncSwitch } from "./tigersync";

export const IPC_CHANNELS = {
  getAppVersion: "app:get-version",
  getLocalization: "app:get-localization",
  setAppLanguage: "app:set-language",
  localizationChanged: "app:localization-changed",
  openSettingsWindow: "app:open-settings-window",
  openLicensesWindow: "app:open-licenses-window",
  getLicenses: "app:get-licenses",
  openLicenseWebsite: "app:open-license-website",
  getDeviceSettings: "app:get-device-settings",
  setDeviceSetting: "app:set-device-setting",
  deviceSettingsChanged: "app:device-settings-changed",
  getUpdateRequired: "app:get-update-required",
  updateRequired: "app:update-required",
  getMoodleCacheSize: "moodle:cache-size",
  clearMoodleCache: "moodle:clear-cache",
  moodleCacheCleared: "moodle:cache-cleared",
  getBackendEndpoint: "app:get-backend-endpoint",
  getHomeGreeting: "home:get-greeting",
  refreshHomeGreeting: "home:refresh-greeting",
  homeGreetingChanged: "home:greeting-changed",
  saveBackendEndpoint: "app:save-backend-endpoint",
  resetBackendEndpoint: "app:reset-backend-endpoint",
  confirmBackendEndpointChange: "app:confirm-backend-endpoint-change",
  openTigerDuckWebsite: "app:open-website",
  copyTimetableShareLink: "timetable:copy-share-link",
  copyCourseDetail: "timetable:copy-course-detail",
  openAboutLink: "app:open-about-link",
  setScreenCaptureProtected: "app:set-screen-capture-protected",
  getTlsPinPrompt: "tls-pins:get-prompt",
  tlsPinPromptChanged: "tls-pins:prompt-changed",
  answerTlsPinPrompt: "tls-pins:answer-prompt",
  openServerStatus: "app:open-server-status",
  getCachedBulletinList: "bulletins:cached-list",
  listBulletins: "bulletins:list",
  getBulletinTaxonomy: "bulletins:taxonomy",
  getCachedBulletin: "bulletins:cached-detail",
  getBulletin: "bulletins:detail",
  openBulletinSource: "bulletins:open-source",
  openBulletinLink: "bulletins:open-link",
  getReadBulletinIds: "bulletins:get-read-ids",
  setBulletinsRead: "bulletins:set-read",
  signInToSchool: "school:sign-in",
  getSchoolStudentId: "school:get-student-id",
  getCachedScoreHistory: "school:get-cached-score-history",
  getScoreHistory: "school:get-score-history",
  refreshScoreHistory: "school:refresh-score-history",
  getCachedInformationSystem: "school:get-cached-information-system",
  getInformationSystem: "school:get-information-system",
  openInformationSystemLink: "school:open-information-system-link",
  schoolAccountChanged: "school:account-changed",
  getCachedAssignments: "assignments:cached-list",
  getAssignmentSemester: "assignments:get-semester",
  getCachedCalendar: "calendar:cached",
  refreshAssignments: "assignments:refresh",
  hurryTransientReads: "refresh:hurry-transient-reads",
  openAssignmentInMoodle: "assignments:open-in-moodle",
  refreshCalendar: "calendar:refresh",
  signOut: "account:sign-out",
  deletesUnsyncedData: "account:deletes-unsynced-data",
  getTigerSyncPreferences: "tigersync:get-preferences",
  setTigerSyncPreferences: "tigersync:set-preferences",
  penPalLastSharingDevice: "tigersync:pen-pal-last-sharing-device",
  confirmTigerSyncOff: "tigersync:confirm-off",
  getTigerSyncConflict: "tigersync:get-conflict",
  resolveTigerSyncConflict: "tigersync:resolve-conflict",
  getAssignmentMarkConflict: "tigersync:get-assignment-mark-conflict",
  resolveAssignmentMarkConflict: "tigersync:resolve-assignment-mark-conflict",
  requestTigerSync: "tigersync:request",
  getSyncStatus: "sync-status:get",
  syncStatusChanged: "sync-status:changed",
  coursesSynced: "tigersync:courses-synced",
  getCourseCatalog: "timetable:catalog",
  deleteCourse: "timetable:delete-course",
  setCatalogCourseAdded: "timetable:set-course-added",
  timetableShareTerms: "timetable:share-terms",
  timetableSemesters: "timetable:semesters",
  historicalTimetable: "timetable:historical",
  refreshTimetable: "timetable:refresh",
  openCourseMaterial: "timetable:open-course-material",
  courseDownloadsChanged: "timetable:course-downloads-changed",
  getCourseDownloads: "timetable:get-course-downloads",
  downloadedCourseFile: "timetable:downloaded-course-file",
  dragCourseFile: "timetable:drag-course-file",
  openCourseFile: "timetable:open-course-file",
  forgetPendingCourseFileOpen: "timetable:forget-pending-course-file-open",
  getCourseMaterials: "timetable:get-course-materials",
  getCachedCourseMoodleAssignments: "timetable:get-cached-course-moodle-assignments",
  getSavedMoodlePage: "timetable:get-saved-moodle-page",
  getAnnouncementSummary: "timetable:get-announcement-summary",
  getCourseAnnouncements: "timetable:get-course-announcements",
  getCourseForums: "timetable:get-course-forums",
  markDiscussionViewed: "timetable:mark-discussion-viewed",
  getDiscussionPosts: "timetable:get-discussion-posts",
  getForumDiscussions: "timetable:get-forum-discussions",
  getCourseMoodleGrades: "timetable:get-course-moodle-grades",
  openMemberPicture: "timetable:open-member-picture",
  getMemberProfile: "timetable:get-member-profile",
  getCourseMembers: "timetable:get-course-members",
  getCourseMoodleAssignments: "timetable:get-course-moodle-assignments",
  openForumDiscussion: "timetable:open-forum-discussion",
  openMoodleActivity: "timetable:open-moodle-activity",
  openCourseMoodleAssignment: "timetable:open-course-moodle-assignment",
  hasMoodleCourse: "timetable:has-moodle-course",
  getCourseMoodleSummary: "timetable:get-course-moodle-summary",
  openMoodleCourse: "timetable:open-moodle-course",
  getCourseSyllabus: "timetable:syllabus",
  openCourseWebsite: "timetable:open-website",
  getImportedTimetables: "timetable:imported",
  getOwnNickname: "timetable:own-nickname",
  penPalsSynced: "timetable:pen-pals-synced",
  takeTimetableLink: "timetable:take-link",
  timetableLinkAvailable: "timetable:link-available",
  importTimetable: "timetable:import",
  renameImportedTimetable: "timetable:rename-imported",
  deleteImportedTimetable: "timetable:delete-imported",
  getCachedTimetable: "timetable:cached",
  getCachedCourseChanges: "timetable:cached-course-changes",
  refreshCourseChanges: "timetable:refresh-course-changes",
  getCourseOverrides: "timetable:course-overrides",
  reassignCourseColors: "timetable:reassign-course-colors",
  saveCourseOverride: "timetable:save-course-override",
  getAssignmentPersonalMarks: "assignments:get-personal-marks",
  setAssignmentPersonalMark: "assignments:set-personal-mark",
  assignmentMarksSynced: "tigersync:assignment-marks-synced",
} as const;

export type SchoolLoginError = "invalid-credentials" | "school-unavailable" | "unreachable";
export type BackendSignInError = "backend-unavailable" | "moodle-unreachable" | "moodle-verification-failed";
export type SchoolLoginSuccess = { ok: true; studentId: string; passwordSaved: boolean; backendError?: BackendSignInError };
export type SchoolLoginResult =
  | SchoolLoginSuccess
  | { ok: false; error: SchoolLoginError | "busy" };

export interface DesktopApi {
  getTigerSyncPreferences(): Promise<TigerSyncPreferences>;
  setTigerSyncPreferences(patch: Partial<Pick<TigerSyncPreferences, TigerSyncSwitch>>): Promise<TigerSyncPreferences>;
  /**
   * Whether turning sync off on this device pauses the student's pen pals, from the backend's
   * `last_sharing_device`; `null` when the backend did not say (#218). Asking is then required.
   */
  penPalLastSharingDevice(): Promise<boolean | null>;
  /**
   * Turns a pausing switch off only once the backend took the change (Mac `confirmOff`):
   * rejects without touching the local setting when the backend did not take it.
   */
  confirmTigerSyncOff(which: SyncOffSwitch): Promise<TigerSyncPreferences>;
  /** The difference found after a sync category was switched back on (the TigerSync tab asks). */
  getTigerSyncConflict(): Promise<TigerSyncConflict | undefined>;
  resolveTigerSyncConflict(keepLocal: boolean): Promise<void>;
  /** Assignment marks another device changed over a different mark here (Home asks). */
  getAssignmentMarkConflict(): Promise<AssignmentMarkConflictItem[] | undefined>;
  resolveAssignmentMarkConflict(keepLocal: boolean): Promise<void>;
  requestTigerSync(joinRunning?: boolean): Promise<void>;
  /** What the last syncs found and what is syncing now, kept by the main process for this launch. */
  getSyncStatus(): Promise<SyncStatus>;
  onSyncStatusChanged(listener: (status: SyncStatus) => void): () => void;
  onCoursesSynced(listener: () => void): () => void;
  getAppVersion(): Promise<string>;
  getLocalization(): Promise<Localization>;
  setAppLanguage(language: string): Promise<Localization>;
  onLocalizationChanged(listener: (localization: Localization) => void): () => void;
  openSettingsWindow(): Promise<void>;
  openLicensesWindow(): Promise<void>;
  getLicenses(): Promise<LicenseCatalog>;
  /** Opens the website of the listed package `identity`. */
  openLicenseWebsite(identity: string): Promise<void>;
  getDeviceSettings(): Promise<DeviceSettingsSnapshot>;
  setDeviceSetting<Key extends DeviceSettingKey>(key: Key, value: DeviceSettings[Key]): Promise<DeviceSettingsSnapshot>;
  onDeviceSettingsChanged(listener: (settings: DeviceSettingsSnapshot) => void): () => void;
  getUpdateRequired(): Promise<boolean>;
  onUpdateRequired(listener: () => void): () => void;
  getMoodleCacheSize(): Promise<number>;
  clearMoodleCache(): Promise<number>;
  /** The saved Moodle data is being cleared, so nothing read before this is to stay on screen. */
  onMoodleCacheCleared(listener: () => void): () => void;
  getBackendEndpoint(): Promise<BackendEndpointState>;
  getHomeGreeting(): Promise<HomeGreetingCopy | undefined>;
  refreshHomeGreeting(): Promise<void>;
  onHomeGreetingChanged(listener: (copy: HomeGreetingCopy | undefined) => void): () => void;
  /** Checks the endpoint; another backend is not stored until the student confirms the change. */
  saveBackendEndpoint(value: string): Promise<BackendEndpointSaveResult>;
  /** Goes back to the default endpoint; from another backend, only once the student confirms. */
  resetBackendEndpoint(): Promise<BackendEndpointSaveResult>;
  /** Signs out if needed, then applies the change the last save or reset asked about. */
  confirmBackendEndpointChange(): Promise<BackendEndpointSaveResult>;
  openTigerDuckWebsite(): Promise<void>;
  copyTimetableShareLink(link: string): Promise<void>;
  copyCourseDetail(value: string): Promise<void>;
  openAboutLink(link: AboutLink): Promise<void>;
  setScreenCaptureProtected(isProtected: boolean): Promise<void>;
  getTlsPinPrompt(): Promise<TlsPinPrompt | null>;
  onTlsPinPromptChanged(listener: (prompt: TlsPinPrompt | null) => void): () => void;
  /** Resolves whether the app should refresh as when the student returns to it. */
  answerTlsPinPrompt(id: number, proceed: boolean): Promise<boolean>;
  openServerStatus(): Promise<void>;
  getCachedBulletinList(): Promise<CachedBulletinPage | undefined>;
  listBulletins(cursor: number | null): Promise<BulletinListResult>;
  getBulletinTaxonomy(): Promise<BulletinTaxonomy>;
  getCachedBulletin(id: number): Promise<BulletinDetail | undefined>;
  getBulletin(id: number): Promise<BulletinDetail>;
  openBulletinSource(id: number): Promise<void>;
  openBulletinLink(url: string): Promise<void>;
  getReadBulletinIds(): Promise<number[]>;
  setBulletinsRead(ids: number[], isRead: boolean): Promise<number[]>;
  /** Signs in to the school; `tigerSyncEnabled` is the sign-in screen's TigerSync choice for this account. */
  signInToSchool(studentId: string, password: string, tigerSyncEnabled: boolean): Promise<SchoolLoginResult>;
  getSchoolStudentId(): Promise<string | null>;
  getCachedScoreHistory(): Promise<ScoreHistorySnapshot | undefined>;
  getScoreHistory(): Promise<ScoreHistoryResult>;
  refreshScoreHistory(): Promise<ScoreHistoryResult>;
  getCachedInformationSystem(language: InformationSystemLanguage): Promise<CachedInformationSystem | undefined>;
  getInformationSystem(language: InformationSystemLanguage, forceRefresh?: boolean): Promise<InformationSystemResult>;
  openInformationSystemLink(url: string): Promise<void>;
  /** Every window hears about a sign-in (with its result) or a sign-out (`null`), wherever it happened. */
  onSchoolAccountChanged(listener: (login: SchoolLoginSuccess | null) => void): () => void;
  getCachedAssignments(): Promise<AssignmentSnapshot | undefined>;
  getAssignmentSemester(): Promise<string | undefined>;
  getCachedCalendar(): Promise<CalendarSnapshot | undefined>;
  /** Part of a global refresh: the refresh's own TigerSync pass is the only one it starts. */
  refreshAssignments(partOfGlobalRefresh?: boolean): Promise<AssignmentRefresh>;
  hurryTransientReads(): Promise<void>;
  openAssignmentInMoodle(id: number): Promise<void>;
  refreshCalendar(): Promise<CalendarRefreshResult>;
  signOut(): Promise<void>;
  /**
   * Whether signing out now would delete data not synced with TigerSync. Mac: `SignOutCheck`. Like
   * the Mac app, it answers yes or no, never which data.
   */
  deletesUnsyncedData(): Promise<boolean>;
  getCourseCatalog(semester: string): Promise<CatalogCourse[]>;
  deleteCourse(semester: string, courseNo: string): Promise<void>;
  setCatalogCourseAdded(semester: string, courseNo: string, added: boolean): Promise<CachedTimetable | CatalogConflict>;
  timetableShareTerms(): Promise<SharedTimetable["terms"]>;
  timetableSemesters(): Promise<string[]>;
  historicalTimetable(semester: string): Promise<TimetableRefresh>;
  refreshTimetable(partOfGlobalRefresh?: boolean): Promise<TimetableRefresh>;
  getCachedCourseMoodleAssignments(semester: string, courseNo: string): Promise<CourseMoodleAssignment[]>;
  getAnnouncementSummary(semester: string, courseNo: string): Promise<MoodlePageResult<AnnouncementSummary | null>>;
  getCourseAnnouncements(semester: string, courseNo: string): Promise<MoodlePageResult<CourseAnnouncement[]>>;
  getCourseForums(semester: string, courseNo: string): Promise<MoodlePageResult<import("./course-forums").CourseForum[]>>;
  markDiscussionViewed(discussionId: number, ...course: [] | [semester: string, courseNo: string, forumId: number] |
    [semester: string, courseNo: string, snapshotAt: string, live: boolean]): Promise<void>;
  /** What a Moodle page last saved and when, without reading Moodle. Empty when nothing was saved. */
  getSavedMoodlePage(page: SavedMoodlePage, ...ids: (string | number)[]): Promise<Pick<MoodlePageResult<unknown>, "data" | "snapshotAt">>;
  getDiscussionPosts(discussionId: number): Promise<MoodlePageResult<import("./course-forums").ForumPost[]>>;
  getForumDiscussions(forumId: number): Promise<MoodlePageResult<import("./course-forums").ForumDiscussion[]>>;
  getCourseMoodleGrades(semester: string, courseNo: string): Promise<MoodlePageResult<MoodleGradeReport>>;
  openMemberPicture(semester: string, courseNo: string, memberId: number): Promise<void>;
  getMemberProfile(semester: string, courseNo: string, memberId: number): Promise<MoodlePageResult<MemberProfile>>;
  getCourseMembers(semester: string, courseNo: string): Promise<MoodlePageResult<CourseMember[]>>;
  getCourseMoodleAssignments(semester: string, courseNo: string): Promise<{ items: CourseMoodleAssignment[] } | { error: AssignmentError }>;
  openCourseMaterial(module: "folder" | "resource" | "url", cmid: number): Promise<void>;
  downloadedCourseFile(action: "check" | "reveal", semester: string, courseNo: string, url: string, source?: "materials" | "news" | import("./course-forums").ForumFileSource): Promise<boolean>;
  onCourseDownloadsChanged(listener: (progress: CourseDownloadProgress[]) => void): () => void;
  getCourseDownloads(): Promise<CourseDownloadProgress[]>;
  openCourseFile(semester: string, courseNo: string, url: string, cancel?: boolean, source?: "materials" | "news" | import("./course-forums").ForumFileSource): Promise<import("./moodle-failure").MoodleFailure | undefined>;
  dragCourseFile(semester: string, courseNo: string, url: string, source?: "materials" | "news" | import("./course-forums").ForumFileSource): Promise<import("./moodle-failure").MoodleFailure | undefined>;
  /** The student left the page with course files or did something else on it, so a download asked from it keeps its copy without opening it. */
  forgetPendingCourseFileOpen(): Promise<void>;
  getCourseMaterials(semester: string, courseNo: string): Promise<MoodlePageResult<CourseMaterialsPage>>;
  openForumDiscussion(id: number): Promise<void>;
  openMoodleActivity(activity: MoodleActivity): Promise<void>;
  openCourseMoodleAssignment(cmid: number): Promise<void>;
  hasMoodleCourse(semester: string, courseNo: string): Promise<boolean>;
  getCourseMoodleSummary(semester: string, courseNo: string): Promise<MoodlePageResult<string>>;
  openMoodleCourse(semester: string, courseNo: string): Promise<void>;
  getCourseSyllabus(semester: string, courseNo: string): Promise<CourseSyllabus | undefined>;
  openCourseWebsite(url: string): Promise<void>;
  getImportedTimetables(): Promise<ImportedTimetable[]>;
  /** The student's own synced nickname (#219), or empty when none was set or it was cleared. */
  getOwnNickname(): Promise<string>;
  /** Hears that the drawn imported/pen-pal people changed after a pen pal read (#216). */
  onPenPalsSynced(listener: () => void): () => void;
  takeTimetableLink(): Promise<string | undefined>;
  onTimetableLinkAvailable(listener: () => void): () => void;
  importTimetable(code: string, nickname: string, replaceId?: string): Promise<ImportedTimetable>;
  renameImportedTimetable(id: string, nickname: string): Promise<string>;
  deleteImportedTimetable(id: string): Promise<void>;
  getCachedTimetable(): Promise<CachedTimetable | undefined>;
  getCachedCourseChanges(): Promise<CourseChanges | undefined>;
  refreshCourseChanges(): Promise<CourseChanges | undefined>;
  getCourseOverrides(): Promise<CourseOverrides>;
  reassignCourseColors(): Promise<void>;
  saveCourseOverride(semester: string, courseNo: string, edit: CourseOverrideEdit): Promise<CourseOverride>;
  getAssignmentPersonalMarks(): Promise<AssignmentPersonalMarks>;
  setAssignmentPersonalMark(id: number, mark: AssignmentPersonalMark | null): Promise<void>;
  onAssignmentMarksSynced(listener: () => void): () => void;
}

export type SavedMoodlePage = "assignments" | "materials" | "grades" | "members" | "profiles" | "forums" |
  "discussions" | "posts" | "news" | "news-count" | "summary";

export interface MoodlePageResult<T> {
  data?: T;
  snapshotAt?: string;
  error?: AssignmentError;
  /** The school's own words for refusing the password, when `error` is `sign-in-failed`. */
  reason?: string;
  /** What `error` was, where Mac has words for it. */
  failure?: import("./moodle-failure").MoodleFailure;
}
