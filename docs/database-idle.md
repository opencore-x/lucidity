# Database activity while Lucidity is idle

The API used to claim Smart Capture jobs every second, maintain recurring tasks
every minute, and check enabled push reminders every 15 seconds. A connected
computer also wrote presence once a minute on WebSocket pongs. These queries
continued with no phone open or queued work, preventing Neon's five-minute idle
timeout from suspending compute.

The Smart Capture polling incident, the decision to wake workers from task writes, and future rollout measurements are tracked in [issue #405](https://github.com/opencore-x/lucidity/issues/405).

Successful task-related API writes now wake the workers. Smart Capture drains
its durable queue and schedules deferred work using its availability, lease and
provider-cooldown deadlines. Recurring tasks advance at midnight in their own
time zones; database triggers still maintain a series when it changes. Reminder
delivery schedules its next eligible reminder, delivery retry, expired lease or
provider receipt check. Socket heartbeats update only in-memory liveness;
computer identity and last activity are persisted on connection, metadata changes
and application traffic.

The saved `lastSeenAt` deliberately trades timestamp precision for lower Neon
compute usage. A computer that connects at 09:00, stays idle and disconnects at
17:00 can still show 09:00 as its saved "last seen" time. Live online/offline
detection still uses the socket. The decision from 27 September 2026, deployment
observations and future changes are tracked in
[issue #404](https://github.com/opencore-x/lucidity/issues/404).

Workers reconcile on startup and at most an hour after their previous sweep, to
recover work after a server crash, a direct database write or work handled by
another replica. Trash retention still runs hourly. Idle databases can sleep
between these sweeps. Recovery on another replica can take up to an hour; normal
API writes wake their own replica immediately. Reminders still run while the app
is closed, since that is when push notifications are needed.

These are API changes and require an API deployment, with no migration or mobile
release. Disabling `JEV_CAPTURE_ENABLED` alone does not stop the other workers.
Use Neon's compute activity after deployment to verify idle periods: active
clients, external integrations and other deployments sharing the database can
still keep it awake. Neon's [scale-to-zero documentation](https://neon.com/docs/introduction/scale-to-zero)
describes the five-minute inactivity window.
