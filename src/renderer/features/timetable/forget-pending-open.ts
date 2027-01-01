/** Like Mac, doing something else on the page drops the opening of a file still downloading. */
export function forgetPendingOpen() {
  void window.tigerDuck.forgetPendingCourseFileOpen().catch(() => {});
}
