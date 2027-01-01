# #206 schedule_display rendering

Captured by `tests/schedule-display-sync.spec.ts` (first test) in built Electron on Linux
under WSL/Xvfb, with `YOUR_TEST_OUTPUT` set to this folder, from the built product at the
commit that added them. English UI, loopback fake school and backend, synthetic student.

| State | Capture |
| --- | --- |
| Another device has not written yet: classrooms shown | [before-classrooms-shown.png](before/classrooms-shown.png) |
| After the fake backend gains `room: false` and the student refreshes: same courses, no classrooms, no reload | [after-classrooms-hidden.png](after/classrooms-hidden.png) |

`captures.json` records the scenario and the adopted document, including the phone-only
`pin_today` and `card_text_scale` entries and an unknown `future` field, which the same test
then proves survive this device's next write.

Mac parity reference (pinned `3269d07fb1e7add46832108411d665c7555e38e6`, ADR 0004):
`Stores/ScheduleDisplay.swift` reads each flag from the stamped `schedule_display` document
with the defaults in `Backend/Sync/ScheduleDisplayDocument.swift` (`room` on, the others off);
the class table draws classrooms from that same value
(`Features/ClassTable/ClassTableView.swift`, `MacClassTableGrid.swift`). Desktop shows no
control for `pin_today` or `card_text_scale`, as the ticket requires.
