# Live Trace Web

The web portal uses the sibling `live_attendance_ai` backend and pairs classroom
cameras running `resp_code`. The backend owns student profiles, face templates,
lessons and attendance. Paired cameras synchronize their assigned class, recognize
faces locally and submit attendance events. The web portal refreshes attendance
and device sync status every five seconds while the relevant tab is open.

## Windows setup

Keep the three repositories as siblings. From this directory run:

```powershell
.\Install.ps1
.\Start.ps1
```

`Install.ps1` installs the backend dependencies and builds Next.js. `Start.ps1`
starts FastAPI on port 8070 and the web portal at `http://127.0.0.1:3070`.
The backend listens on the LAN by default so Raspberry Pi devices can connect.
Use `LIVETRACE_BACKEND_DIR` for a different backend checkout, and
`LIVETRACE_BACKEND_HOST=127.0.0.1` for a loopback-only deployment. For a remote
deployment, use an HTTPS origin and set `LIVETRACE_BACKEND_URL` before building the
frontend so its API proxy points at that backend.

In the web portal, register students with face photos, pair a camera under
Devices with its exact class, and configure the Pi with the displayed token and
the reachable backend URL (for example `http://192.168.1.100:8070`). A device's
face-template status changes from Not synced yet or Update pending to Up to date
when the Pi acknowledges the current gallery. Open a session for the class and
monitor the attendance roster in Sessions.

## Integration test

Build the frontend with its default backend URL and stop any running instances
on ports 3070 and 8070. In a Python environment containing the backend dependencies,
install `requests` and `playwright`. Microsoft Edge must be installed.

```powershell
python -m pip install requests playwright
python test_system.py -v
```

The test starts temporary local servers and an isolated database, uses the actual
browser enrollment, pairing, version update and attendance UI, and invokes the
Raspberry matching and delivery pipeline with synthetic face inference. It does
not enroll real people or require a physical camera. Override the sibling paths
with `LIVETRACE_BACKEND_DIR` and `LIVETRACE_RASPBERRY_DIR` if needed.
