# PDI reference for an ITSM add-on (ideas only)

Read-only snapshot of PDI `dev468497`, taken 2026-11-06 via the Table API. Nothing on the PDI was changed.
**Use as inspiration only. Rebuild equivalents fresh; copy nothing verbatim.**
See also `PDI_INVENTORY.md` (full list of 299 tracked customizations).

## Limits of this snapshot
- `sys_plugins` returned 403 (integration user lacks a role), so the active plugin list is **not captured**. It is inferred from roles and records below. Re-run with an admin-capable user to fill it in.
- `sys_store_app` also returned 403. `sys_app` is empty, so there is no custom scoped app.
- The PDI is essentially out-of-box. Most tracked records come from instance provisioning, not hand-written work.

## 1. Modules / plugins (inferred)
- ITIL core: `itil`, `itil_admin` roles. Incident, change_request and standard change templates (`std_change_proposal`) are present.
- Service Catalog: `catalog_*` roles. Catalog builder/designer roles show Catalog Builder is active.
- Service Fulfillment Steps (scope `894b7538c71320105901a1e603c260ac`), Next Best Action (`sn_nb_action`), Visual Task Boards (`sn_visual_board`), NLU Studio (`sn_nlu_studio`), AI Search, Access Analyzer (`sn_ace`), CI/CD (`sn_cicd`), Usage Insights.
- The only vendor-built custom-looking app is **Failure Detection** (`x_2300950_lioness`), see section 3.

## 2. Catalog items and record producers
Mostly OOB. Structure worth borrowing:

| Kind | Name | Target table |
|---|---|---|
| Record producer | Create Incident, Report Outage, Report Performance Problem, Password Reset | `incident` |
| Record producer | Delegate roles to group member, Grant role delegation rights within a group | `change_request` |
| Record producer | Retire / Modify a Standard Change Template | `std_change_proposal` |
| Record producer | Register a Business Application | `business_app_request` |
| Record producer | Create a Standalone Schema, Create a new Export Set | stream-connect / export tables |
| Record producer | Record Producer Builder | `sc_cat_item_producer` |
| Catalog item | Standard Laptop, Pixel 4a, Cisco jabber softphone, Request email alias, Manage Knowledge Ownership Group | `sc_cat_item` |

Ideas for the add-on:
- One record producer per ITIL intake type (incident, outage, performance, access/role request, standard change), each mapping form variables to fields on a single task table.
- Catalog client script for dynamic variable behaviour (one `Catalog Client Script` exists).
- Fulfillment as steps with a custom approval step, not hard-coded workflows.

## 3. Table / field model of custom apps
Only one custom-prefixed table: **Failure Detection** `x_2300950_lioness_fd`.

| Field | Type | Purpose |
|---|---|---|
| number | string | Record identifier |
| status | choice | Lifecycle state |
| severity | choice | Impact level |
| detection_time | date/time | When the failure was detected |
| correlation_score | integer | Strength of match to a change or incident |
| incident | reference | Related incident |
| change_request | reference | Related change (suspected cause) |
| cmdb_ci | reference | Affected CI |
| notes | multi-line text | Free-text notes |

Pattern: a lightweight record linking a CI to a suspect change and an incident, with a numeric correlation score. A related business rule, "Detect Post-Deploy Failure", creates these. A good ITSM add-on idea is change-induced incident correlation.

## 4. Roles / ACL structure
- 78 tracked ACLs: many table-level (`incident`, `change_request.*`, `asmt_assessment_instance`, `ais_api_transaction_log`) plus wildcard `*` records and hash-named ACLs.
- 17 *contained role* records show role composition: `<scope>.<app>.user_admin`, `*.access_analyzer_admin`, `sn_nb_action.next_best_action_user.sn_request_write` and `...sn_change_write`.
- ITSM-relevant roles: `itil`, `itil_admin`, `change_manager`, `catalog`, `catalog_admin`, `catalog_manager`, `catalog_editor`, `catalog_item_designer`, `catalog_builder_*`.
- Ideas: a base-user, fulfiller and admin tier per app; a contained-role bundle per persona; write roles split by record family (request, change).

## 5. Business rules / client scripts / flows
- 14 tracked business rules. No tracked client scripts, UI policies, UI actions or flows. The one script include is `RemoteUpdateSetsDeploymentUtil`.
- Notable rule patterns:
  - **Detect Post-Deploy Failure**: after-deploy hook that raises a Failure Detection record.
  - **Requestor added to sidebar discussion**: auto-add the requester to a collaboration channel.
  - Several "Disable ... inactive clicks" rules that block activating specific OOB records (guard rails).
  - "Real time conversion for indicators" family: PA indicator housekeeping.
  - Before-display and before-insert validation rules, for example duplicate-source checks and identifier-entry validation.
- Script actions (9) handle event-driven work, for example "Disable Knowledge OOB Workflows" and "Migrate clear value actions".
- Ideas: event-driven script actions for async work, guard-rail rules on protected records, and before-rules for validation. Prefer Flow Designer for orchestration.
