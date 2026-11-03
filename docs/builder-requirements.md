# AI Builder: Requirements

Source: observing an AI build agent on a personal developer instance (Nov 3, 2026) while it built a "post-deployment failure detection" app, plus Shaheen's own requirements.

> Everything observed is treated as **ideas only**. Nothing is copied: all code, config and UI for this product are designed and built fresh as original work.

---

## 1. Shaheen's requirements

1. The builder handles **all developer and admin work by chat** (typed or voice): tables, fields, forms, role creation and assignment, API endpoint creation, server scripts, client (form) scripts, notifications, reports and dashboards.
2. **Plan, then approve, then build.** Nothing is built before the user approves the plan.
3. **Approve / Reject on everything the builder creates or runs**: background scripts *and* code or config changes.
4. **Builder-created scripts are locked read-only once approved.** No one hand-edits them, admins included. Changes happen only by asking the builder, which creates a new version that again needs Approve or Reject.
5. Every approve and reject is **logged** (who, when, which version) for audit.
6. **Help text and help links** on everything the builder creates.
7. A **cost meter**: each build shows its AI cost, and repeated lookups are cached.

## 2. The experience flow

| # | Stage | What the user sees |
|---|---|---|
| 1 | Describe | One chat box for both "build me X" and "show me Y" |
| 2 | Clarify | Up to 4 questions: where it lives, what kind, which data, what action. Loose answers are fine; the builder fills defaults and shows them to confirm |
| 3 | Plan | Flow diagram, numbered steps, progress counter, **Approve** or **Suggest changes** |
| 4 | Build | Each action as a ticked, expandable step; counter ticks **live**; heavy work in one collapsible "worker" card with an action counter; live status line |
| 5 | Review | Checkpoint after every step with **Review** (see changes) and **Restore** (undo); split view: chat left, change set right, grouped by category with counts, filter, and a plain description |
| 6 | Test and report | Visible test plan run automatically, then a 3-part report: architecture diagram, "What's installed" table, "How it works" steps, plus a "What was validated" checklist |

## 3. Patterns observed (37)

1. Clarify with 4 questions before building.
2. Feature idea: detect failures after a change is deployed.
3. Checkpoints with Restore and Review after each step.
4. Create the app container first, then plan.
5. Turn loose plain-language answers into a spec.
6. Show a flow diagram before building.
7. Numbered plan with a progress counter and an approval gate.
8. Detection logic: new incident, recent change on the same CI, record, notify the owner.
9. Research its own platform docs before writing anything.
10. Friendly live status line.
11. Announce each stage transition; the plan counter updates.
12. Read the existing structure before changing anything.
13. Hand multi-step build work to a worker agent.
14. Worker card shows an action counter.
15. Self-fix loop: build, error, fix, rebuild until clean.
16. End-of-work summary table of every item and its purpose.
17. State openly any deviation from the request and why.
18. Worker states what it couldn't do and hands back.
19. Main agent reviews the worker's output before deploying.
20. Check assumptions against real data (stored codes vs labels).
21. Small targeted edits, not full rewrites.
22. One-step publish of everything built.
23. *(gap)* Plan steps were ticked late, all at once.
24. Final 3-part report.
25. Correlation score 0 to 100 with an alert threshold.
26. Each build saved as a named, versioned change set (New / Changed per item).
27. Split review view with categories, counts, filter and an AI-written description.
28. *(gap)* Finished without testing until asked.
29. The same chat answers data questions after approval.
30. Ends with numbered follow-up options.
31. The test gets its own visible mini-plan.
32. Script code shown inline, with scope and purpose, before Approve.
33. *(gap)* The test edited a real record; logic keyed on "last updated" instead of completion time.
34. Re-testing caught a fix that didn't work.
35. *(gap)* Code edits went through without approval; only scripts asked.
36. "What was validated" checklist plus a versioned install card.
37. *(gap)* Wide results table squeezed into the chat panel, unreadable.

## 4. Lessons: rules our builder must follow

- **Scope guard:** if it wants to go beyond the approved plan, it pauses and asks first.
- **Mandatory test step** before "done"; re-test after every fix.
- **Tests use dedicated test data**, never real records. Every test record is tracked, with **one-click cleanup** at the end.
- **Tests cover different cases** (for scoring: recent, older, outside the window). If every result is identical, the test proves nothing.
- **Never report "all passing" without checks**, including that record numbers are unique.
- **Never hand-assign record numbers**; use the platform counter.
- **No fixed waits in tests**; poll until the result appears, with a timeout.
- **Test queries target the test record**, never "newest first" alone.
- **Use real completion timestamps** (when a change was implemented or closed), not "last updated".
- **Severity follows the score**, and every detection writes a plain-language reason.
- **Wide results open in the side panel**, not the chat column.
- **Pass context to workers** so they don't re-read docs (cost).

## 5. Reference feature: change-failure detection

- On a new incident, find changes **completed** within a window (default 24h, changeable by chat) on the same CI **and on related or dependent CIs**.
- Score 0 to 100 from time proximity plus change risk, type and past failures on that CI. Create a record only above a threshold (changeable by chat).
- Record: number, change, incident, CI, detection time, score, severity (from score), status, reason.
- Notify the change owner.

## 6. Build order

- **Phase A:** clickable mockup of the flow (for approval)
- **Phase B:** builder panel wired to Bhaddru on the VM, streaming steps, test actions only
- **Phase C:** real actions against iTop, plus checkpoints and restore
- Dependency: VM RAM upgrade (about 1GB now) before iTop
