# #39 Desktop passive device registration

The existing desktop implementation covers the mock acceptance criteria for #39. The focused suite is `tests/device-registration.spec.ts`.

| Scenario | Existing evidence |
| --- | --- |
| Sign in and register a passive device | The Electron sign-in test expects exactly one registration with the persistent client device ID, platform, app and OS versions, locale, and cloud sync preference. It checks the exact payload, which contains no push token. |
| Restart without adding a second device | The same test restarts Electron with the same profile, expects the same ID and payload, and checks that the mock backend still has one device. It also checks that another sync during the first launch leaves the registration count at one. |
| Remove the device on sign-out | The sign-out test observes the authenticated DELETE, an empty mock device list, and the login screen after relaunch. Further cases cover interrupted removal and retry. |

The desktop sends the device fields from `src/main/device-info.ts:15` and posts them with the locale in `src/main/tigersync/device-registration.ts:34`. Sign-out queues the removal in `src/main/backend-session.ts:236` and sends DELETE by client device ID in `src/main/departing-sessions.ts:113`.

The local #38 backend reference is `f512cc6ed62a3c0fcca39ec67e13bfe18abc05bf`. The registration schema allows an absent push token and an optional locale (`server/auth/schemas.py:173`). Registration upserts by authenticated user and client device ID (`server/routes/user_devices.py:322`). The device list exposes platform and version information (`server/routes/user_devices.py:562`), and DELETE soft-deletes the device and revokes its access (`server/routes/user_devices.py:655`).

The Mac 4.2.17 reference at `792ed2c80d52b644b22dc8e9cf93227036018a3e` uses a stable ID and omits the push token for passive registration (`swift/TigerDuck/Backend/Push/PushDeviceRequests.swift:94`). Sign-out uses that ID to unregister (`swift/TigerDuck/Backend/Push/PushDeviceRequests.swift:127`). Desktop supplies a Windows or Linux OS description and omits the optional Apple device class, hardware model, and notification fields.

Production acceptance remains pending on #38 deployment. On each desktop platform, sign in against the deployed backend, verify the computer is recognizable in the phone's device list, restart and check that it still appears once, then sign out and verify that it disappears.
