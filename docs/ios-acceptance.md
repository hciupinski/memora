# Manual iOS acceptance

Automated WebKit checks do not establish behavior on a physical iPhone. Run this checklist against private HTTPS after deployment. Record device model, iOS version, deployment digest, date, and observed results. No physical-device acceptance has been performed as part of the local automated build.

- Open the private Tailscale HTTPS address in Safari; sign in and browse synthetic surfaces.
- Add Memora to the Home Screen; verify its icon, name, launch screen, and standalone navigation.
- Check portrait/landscape safe areas, large text, VoiceOver labels/focus, keyboard input, modal focus, and 44px touch targets.
- Open several surfaces online, confirm the last synchronized timestamp, then enable airplane mode and reopen the installed app. Verify cached content and a clear offline/stale indicator.
- Leave the app suspended, update a surface from a producer, resume, and verify launch/visibility reconciliation. Reconnect after a stale cache and confirm the newest revision.
- Simulate cache eviction by clearing website data; verify recovery after sign-in and no claim of retained offline data.
- Configure VAPID; enable notifications through a deliberate tap in the installed PWA. Verify prompt handling, acceptance, denial, multiple devices, surface deep links, and unsubscribe.
- Verify no silent background execution is required; delivery and cache retention remain subject to iOS policies.
- Publish a new application image; verify the update prompt, reload action, offline shell, and cache transition.
- Sign out in one tab/device browser context; confirm the local offline copy is removed from that browser profile. Revoke the owner session server-side and reconnect to confirm sign-in is required.
