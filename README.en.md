# JBMD2 · One clock, three views

[**Try the demo in your browser**](https://ohashishuta-lang.github.io/JBMD2/?lang=en) · [日本語](README.md) · [Run the full simulator](#run-the-interactive-replay) · [Compare two decisions in a terminal](#reproduce-the-result-in-a-terminal) · [Explore the code](#explore-the-code) · [License](LICENSE)

**Why is the aircraft visible on one screen and missing from the next?**

JBMD2 is an open-source simulator for studying how teams share information under a deadline. Run a fictional air-defense exercise over a map of Japan, rewind to a decision and see what each person knew at that moment. Then change how you pass on a report and compare the outcomes. All three desks run on one computer.

**[Send now or wait for an update?](https://ohashishuta-lang.github.io/JBMD2/?lang=en)** Try both choices on your phone or computer. No installation or sign-in. The clock pauses until you choose. Watch what reaches the decision desk, rewind to the deadline, then switch to **Case 02**. The same choice has a different outcome there.

![At 27 seconds, the receiving desk has revision 4. The decision desk has no report.](docs/images/replay-en.png)

*Exercise A-02. From left to right, the control desk, the receiving desk and the decision desk. Map adapted from the Geospatial Information Authority of Japan’s blank map and hillshade tiles. All tracks and communication events are synthetic.*

## What happened in those three seconds?

You have a position report for aircraft A. Your teammate must decide whether to let a second simulated aircraft fly. They can proceed only if they can verify that their copy matches the source. Do you forward the report you have, or ask for a newer one?

| Exercise clock | What happened in the demo |
|---|---|
| **00:26 · Received** | You receive revision 4 (v4) and request an update. While you wait, you keep v4 at your desk. |
| **00:27 · Decision** | The deadline arrives. Your teammate has no report to check, so aircraft B stays on hold. |
| **00:29 · Late reply** | The answer arrives **two seconds too late**. It contains v4, the same report you already had. |

Forwarding v4 immediately would have worked here. In the [baseline example](#reproduce-the-result-in-a-terminal), the copy on hand is already out of date and asking for an update works better. All times are measured from the start of the exercise. The clock pauses while you choose, so you can take your time.

## Run the interactive replay

The full local simulator adds three rounds, instructor controls, separate windows and downloadable reports. Both versions support English and Japanese.

Download and extract the [source ZIP](https://github.com/ohashishuta-lang/JBMD2/archive/refs/heads/main.zip) or clone the repository. Open a terminal in the folder containing `README.md`. The web UI and map data are bundled. You need Python 3.11 and an internet connection for the initial package installation. The browser demo runs without Node.js.

On macOS or Linux, run the following commands.

```sh
python3.11 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m jbmd serve
```

<details>
<summary>Windows PowerShell commands</summary>

These commands assume Python 3.11 and the Python launcher are installed. They have not been tested on Windows.

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m jbmd serve
```

</details>

**Open the replay on this computer** · [English](http://127.0.0.1:8712/?lang=en#team-demo) · [日本語](http://127.0.0.1:8712/?lang=ja#team-demo) · [Default workspace](http://127.0.0.1:8712/)

Keep the terminal open. Press **Control+C** there to stop the server. If you see `ERR_CONNECTION_REFUSED`, check the terminal for startup errors. If port 8712 is busy, append `--port 8720` to the serve command and [open the replay on port 8720](http://127.0.0.1:8720/?lang=en#team-demo). Each port has its own browser storage.

### Follow the handoff

The replay opens paused at **00:29**. The **No delay** label describes the normal connection. In round 2 (A-02), the instructor adds a three-second delay to replies. Use the three buttons below the maps to rewind and step through the round.

1. **Received 00:26** · The **Receiving desk** in the middle has v4 and requests an update.
2. **Decision 00:27** · The **Control desk** on the left shows the aircraft. The **Decision desk** on the right has no report and chooses **Hold**.
3. **Late reply 00:29** · Control now shows v5 at the source and records the late v4 reply. The right-hand view preserves the evidence available at the deadline.

### Change one choice

Select **Try it yourself** to start from round 1. Play both roles in the same window.

1. In round 1, select **Request update**, then **Confirm and proceed**. Use **Next desk** to jump to the next handoff.
2. In round 2 (A-02), select **Forward report**, then **Confirm and proceed**. This time the decision desk has v4 by the deadline and aircraft B can fly. Select **Next desk**.
3. In round 3, try **Request update**. The instructor has disabled replies for this round. Select **Hold** to finish.
4. Compare all three perspectives in **Three-desk replay**. To repeat a round, open **Full map**, select the round and choose **Retry this round**. Your earlier decisions carry over.

### Choose a language

Use **EN** or **日本語** in the top bar. You can switch during playback or use a different language at each desk. When a window opens, JBMD2 checks these settings in order.

1. A URL choice, such as `?lang=en#team-demo` or `?lang=ja#team-demo`. Put the language before the `#`.
2. The last language you selected with the buttons, if the browser saved it.
3. The browser language. JBMD2 opens in Japanese if your browser language is Japanese. Otherwise, it opens in English.

For the read-only Flight lab viewer, open `/viewer` without a query string and use its language buttons. The switch preserves exercise progress, decisions, scenario packs and JSON records. Names you enter remain in their original language. Some command-line messages and detailed technical guides are in Japanese.

## Reproduce the result in a terminal

With Git and Node.js 24 or newer, run these commands. If you already have the repository open, run only the last line from its root. The example requires no npm packages.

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

Both examples use seed 247. The A-02 row uses round 2 of the [demo](examples/team/query-drill.json). The A-03 row uses round 3 of the [baseline](examples/team/baseline.json). The demo has a different third round with no reply. In the terminal, `query` means **Request update**, `relay` means **Forward report** and `approve` means **Confirm and proceed**.

## What can you investigate?

| Question | Example view | Project |
|---|---|---|
| What flight path did the simulated interceptor follow? | Interactive 3D flight replay | [THAAD-Simulation](https://github.com/YehiaGewily/THAAD-Simulation/blob/c7fa0586c27f78fd57fce6f2aedf05f76a8f2c5d/README.md) |
| What was the status of each installation at the end? | After-action report | [Iron Veil](https://github.com/dsouzajoy/iron-veil/blob/d74711c26a9129e63b82fa172fd11727d0d7e2a0/README.md) |
| Why could one teammate see a track while the next could not? | Three synchronized views showing which report reached each desk and when | [JBMD2](docs/team.md) |

These are selected examples from each project's documentation. In JBMD2, a reply received at 29 seconds cannot appear in the decision desk’s view at 27 seconds. You can rewind to the handoff, change just that choice and see whether it would have changed the outcome.

## Explore the other views

- **Team exercise** · Select **Split desks** to use three windows in the same browser profile on one computer. The instructor can delay or block replies. Participants use the receiving and decision desks.
- **[Flight lab](docs/lab.md)** · Select **Play from start**, choose a track and use **Follow** to move the camera. **Overlay** compares the simulated flight with reported positions. **Next contact →** jumps to a simulated contact. The 3D view requires WebGL 2.
- **[3D replay](docs/replay.md)** · In the S01 preview, select **T-07** and compare **Source A** and **Receiver B** at 13 seconds. The new report reaches the receiver at 18 seconds. Use **Console** to compare both maps in 2D.
- **[Test suite](docs/scenarios.md)** · Compare **Versioned** and **Arrival order** receivers on seven synthetic cases. **History** lists these test runs.
- **[City](docs/city-source.md)** · Explore 1,344 buildings in a section of central Sapporo. The city model is independent of the exercise.

### Save and share

- Share a [scenario pack](examples/team/) to reproduce the conditions and instructor events without including participants’ choices.
- Choose **Save record** to keep a JSON copy of your team session. After the exercise, choose **Debrief** and then **Save report (HTML)** to keep an offline report. Team sessions use browser storage. The standard test suite stores trials separately in `~/.jbmd/runs.sqlite3`.
- Keep the server on loopback. The separate [Flight lab viewer](docs/viewer.md) supports read-only sharing over plaintext HTTP on a second port. Use it only on an isolated, trusted network.

## Explore the code

- The [browser demo](web/demo.tsx) runs the same [two cases](web/demoModel.ts) as the terminal comparison. Build a standalone copy with `cd web && npm ci && npm run build:demo` using Node.js 24+. Open `dist/index.html` from the repository root, even offline. With Playwright and Chrome installed, run `node scripts/check-demo.cjs` from the root to check all four outcomes and screen widths.

- [Decision logic](web/team.ts) and [synchronized replay](web/seatHistory.ts) keep later information out of earlier decisions.
- [Scenario packs](web/packs.ts) store the initial conditions and instructor events. [Reports](web/debrief.ts) summarize the decisions.
- The [Python engine](jbmd/engine.py) tests an independent receiver against [seven synthetic cases](docs/scenarios.md). The standard CLI needs no additional packages. Running `python3.11 -m jbmd suite` returns status 1 by design. The versioned receiver passes all seven cases and the arrival-order receiver fails two.
- For the test suite, run `.venv/bin/python -B -m unittest discover -s tests` from the root. To rebuild the UI, run `cd web && npm ci && npm test && npm run build`. See [validation notes](docs/validation.md) and [the receiver protocol](docs/protocol.md) in Japanese.

## Scope and attribution

The maps provide visual context. Flight lab uses relative units and exaggerates terrain for readability. JBMD2 does not connect to live operational systems or predict real-world performance. **Space weather → Fetch data** requests [NOAA observations](docs/feeds.md) on demand. The observations have no effect on the simulation.

The [MIT License](LICENSE) covers original JBMD2 code. Bundled libraries, maps and datasets retain their own terms. See the [source, license and processing notes](THIRD_PARTY.md) before redistributing them.

- Japan map and replay screenshots use adapted blank map and hillshade tiles from the Geospatial Information Authority of Japan under its [content terms](https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html).
- The globe uses simplified Natural Earth coastlines (public domain) and elevation derived from NOAA NCEI ETOPO 2022 (CC0 1.0).
- The Sapporo model uses simplified [Project PLATEAU](https://www.mlit.go.jp/plateau/open-data/) building outlines and heights. © City of Sapporo, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

When [reporting an issue](https://github.com/ohashishuta-lang/JBMD2/issues), include the version, OS, browser, a minimal synthetic example and the expected and actual results. Keep personal information, credentials, trial databases and real operational data out of public issues.
