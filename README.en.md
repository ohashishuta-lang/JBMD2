# JBMD2 · One clock, three views

**Why is the aircraft visible on one screen and missing from the next?**

JBMD2 is an open-source, local simulation for studying how teams share information under a deadline. It uses fictional air-defense exercises over maps of Japan. It runs on one computer, and the interface is in Japanese. [日本語の詳しい説明](README.md)

![At 27 seconds, the receiving desk has revision 4. The decision desk has no report.](docs/images/replay.png)

*From left to right, the simulation, the receiving desk and the decision desk. Map adapted from the Geospatial Information Authority of Japan's blank and hillshade tiles. All tracks and communication events are synthetic.*

## Reproduce the result in a terminal

With Git and Node.js 24 or newer, run these commands. No npm packages are needed for the example.

```sh
git clone https://github.com/ohashishuta-lang/JBMD2.git
cd JBMD2
node examples/compare.mjs
```

The [example](examples/compare.mjs) invokes the application's TypeScript simulation and reconstructs the information available at the decision point. It runs two handoffs for each scenario and checks the outcomes. The decision rule is fixed. Proceed only when the report matches the source revision.

| Scenario | Request an update | Forward the report already in hand |
|---|---|---|
| A-02, delayed reply | The reply arrives at 29 s, two seconds after the deadline. Hold. | Revision 4 is current and available by 27 s. Proceed. |
| A-03, standard conditions | Revision 4 arrives by 47 s. Proceed. | Revision 3 is already stale. Hold. |

These examples use seed 247. The second row uses the [baseline](examples/team/baseline.json). The [demo](examples/team/query-drill.json) has a different third round with no reply. The delay model is synthetic. The simulation pauses while you choose, so the timing measures events inside the exercise.

## What can you investigate?

| Question | Example view | Project |
|---|---|---|
| What flight path did the simulated interceptor follow? | Interactive 3D flight replay | [THAAD-Simulation](https://github.com/YehiaGewily/THAAD-Simulation/blob/c7fa0586c27f78fd57fce6f2aedf05f76a8f2c5d/README.md) |
| What was the status of each installation at the end? | After-action report | [Iron Veil](https://github.com/dsouzajoy/iron-veil/blob/d74711c26a9129e63b82fa172fd11727d0d7e2a0/README.md) |
| Why could one teammate see a track while the next could not? | Three synchronized views showing which report reached each desk and when | [JBMD2](docs/team.md) |

These are selected examples from each project's documentation. In JBMD2, a reply received at 29 seconds cannot appear in the decision desk’s view at 27 seconds. You can rewind to the handoff, change just that choice and see whether it would have changed the outcome.

## Run the interactive replay

From the repository root, use Python 3.11. The web UI and map data are bundled. The first installation requires access to Python packages.

```sh
python3.11 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m jbmd serve
```

Open the [local replay](http://127.0.0.1:8712/#team-demo) on the same computer. Leave the terminal open. Press Control+C there to stop the server.

1. The replay opens at **29 s**. Click **確認 00:27** to return to the decision. The middle desk has revision 4. The right desk has no report.
2. Click **遅着 00:29**. The controller records the late reply. The decision desk still shows exactly what it had at the deadline.
3. Select **自分で試す** to replay the exercise yourself. For the first round choose **最新版を照会** (ask for an update), then **確認して進める** (confirm). Select **次の担当へ** to move ahead. In round two try **受信版を送る** (forward) and confirm.
4. After all three rounds, compare perspectives in **3席同時再生**, save the HTML debrief or use **全体地図** and **この場面からやり直す** to repeat a round.

The optional three-window mode uses the same browser profile and computer. Share a [scenario pack](examples/team/) to reproduce conditions without sharing personal choices. The standard test suite stores trials in `~/.jbmd/runs.sqlite3`. Team sessions use browser storage. Keep the server on loopback. Optional observer sharing on a separate port uses plaintext HTTP and is intended only for isolated, trusted networks.

## Explore the code

- [Decision logic](web/team.ts) and [synchronized replay](web/seatHistory.ts) keep later information out of earlier decisions.
- [Scenario packs](web/packs.ts) store the initial conditions and instructor events. [Reports](web/debrief.ts) summarize the decisions.
- The [Python engine](jbmd/engine.py) tests an independent receiver against [seven synthetic cases](docs/scenarios.md). The standard CLI needs no additional packages. Running `python3.11 -m jbmd suite` intentionally returns status 1 because the arrival-order receiver fails two cases. That contrast is part of the exercise.
- For the test suite, run `.venv/bin/python -B -m unittest discover -s tests` from the root. To rebuild the UI, run `cd web && npm ci && npm test && npm run build`. See [validation notes](docs/validation.md) and [the receiver protocol](docs/protocol.md) in Japanese.

## Scope and attribution

The maps provide visual context. Flight paths use relative units, and the display exaggerates terrain. JBMD2 does not connect to live operational systems or predict real-world performance. The optional [space-weather display](docs/feeds.md) requests NOAA data only on demand. It has no effect on the simulation.

Original code is available under the [MIT License](LICENSE). Bundled libraries, maps and datasets keep their own terms. See [attribution and processing details](THIRD_PARTY.md). When reporting an issue, include the version, the smallest synthetic example you can reproduce and what you expected to see. Keep private records and real operational data out of public issues.
