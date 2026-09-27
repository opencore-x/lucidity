# A place to start

27 September 2026. I explored a clean opening before Today, with a greeting, a bold invitation and one obvious way to speak. Today stays directly accessible. The proposed morning welcome gives way to the personal plan after planning; reopening later should return to that plan.

Three directions are in index.html: Open space (a plain "Plan your day" welcome), The big question (a dark "What matters today?" screen), and One thing first (a gentler prompt with a small writing surface). No visual direction has been selected yet. These are HTML studies, not native mobile implementation or a new calendar screen.

The shared walkthrough starts simulated speech immediately, allows typing and preserves the draft in this browser. Review separates linked sample tasks from editable new tasks, allows choosing one main focus, and supports adding or removing items. The personal plan supports completion and undo, editing, and a separate view of due tasks. Planning itself keeps the original task's identity, project and deadline. Proposed rollover, ambiguous matches, real speech, model extraction and task writes still need product and implementation work.

All tasks are fixtures, including the sample Jaquar task number. Matching only recognizes the example's Jaquar, #37 and Nitin references; it is not a general natural-language implementation. The page records no audio and sends no requests to Lucidity. Only this prototype's draft and sample state are stored locally, under lucidity-day-planning-wireframe-v1.

Open index.html directly, or from the repository root run:

```sh
python3 -m http.server 8766 --bind 127.0.0.1 --directory .claude/design/day-planning
```

Then open http://localhost:8766. Browser verification covered immediate sample speech, pause/resume, review, priority selection, new-task editing, empty-title validation, removal, completion/undo, Today navigation and draft retention through reload. Layouts were checked at 1440, 393 and 320 pixels with no page overflow or browser script errors. This verifies the wireframe, not the native app or real reminder delivery.
