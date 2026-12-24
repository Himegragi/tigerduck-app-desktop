/** Drops a course file open still waiting for its download. */
export function forgetPendingOpen() {
  void window.tigerDuck.forgetPendingCourseFileOpen().catch(() => {});
}
