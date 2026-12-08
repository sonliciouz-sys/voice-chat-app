# Voicey — Live build update notifications

Each Voicey page receives its current build ID server-rendered in `window.RAZA_BUILD`.

**Everyone (including users on the voice page):** The browser opens an EventSource
connection to `/events/build`. When Render replaces the service after a successful
GitHub deployment, EventSource reconnects to the new service and receives its build
ID. If it differs from the loaded version, Voicey opens an update popup. The user
can choose Update now or Later. "Update now" reloads the browser, so an active
WebRTC call will disconnect **only when the user clicks to update**.

A `/version` no-cache fetch every 20 seconds is a fallback, including while the
page is backgrounded. Focus, network recovery and page resume also trigger checks.
Other tabs on the same origin are notified using localStorage events.

Old/new versions are shortened GitHub commit hashes when Render supplies
`RENDER_GIT_COMMIT`; otherwise they are content hashes. Static JS/CSS URLs are
versioned using the build ID to prevent browser caching stale scripts.

**Deployment:** Push the extracted files to GitHub and deploy the latest commit on
Render. Do not change your mounted persistent disk or `DATA_DIR=/var/data`.

**Limits:** The first deployment of this fix cannot make already-open older pages
start monitoring if they originally loaded a version of the voice page missing the
build marker. Those visitors must refresh once to install the new notifier. After
that, future updates are automatic. Sleeping computers or fully suspended browser
tabs cannot process a notification until the operating system/browser resumes them.
If Render is down during deployment, a notification occurs only once the new version
is actually serving traffic; this is not a GitHub push notification.
